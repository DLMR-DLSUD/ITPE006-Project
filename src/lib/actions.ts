import type { ActionType, Priority, ProposedAction, Ticket, User } from "./types";
import type { ToolDef } from "./llm";
import { audit, newId, now, read, tx } from "./store";
import type { DB } from "./store";
import { redactPII } from "./guardrails";
import { directory, emit, jira, mailer, withRetry } from "./integrations";
import { createTicket, setTicketStatus } from "./tickets";
import { HttpError, isStaff } from "./auth";
import { emitEscalated, escalate, getConversationFor } from "./conversations";
import { loadChunks, type Chunk } from "./kb";

/**
 * LLM function calling.
 * The model (or the local intent router) PROPOSES tool calls. Sensitive tools only run after
 * the user presses Confirm; read-only tools (ticket status, VPN diagnostics) run immediately.
 * Every handler re-checks authorization server-side: the model can never widen permissions.
 */

const str = (description: string, extra: Record<string, unknown> = {}) => ({ type: "string", description, ...extra });
const obj = (properties: Record<string, unknown>, required: string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

export const TOOLS: ToolDef[] = [
  {
    type: "function",
    function: {
      name: "reset_password",
      strict: true,
      description:
        "Propose a network password reset: emails a one-time reset link. Users may only reset their OWN account (use the signed-in user's email). Never ask for the current password.",
      parameters: obj({ user_email: str("Email of the account to reset") }, ["user_email"]),
    },
  },
  {
    type: "function",
    function: {
      name: "unlock_account",
      strict: true,
      description: "Propose unlocking a locked network account (after too many failed sign-ins). Own account only for employees.",
      parameters: obj({ user_email: str("Email of the account to unlock") }, ["user_email"]),
    },
  },
  {
    type: "function",
    function: {
      name: "request_software_access",
      strict: true,
      description: "Propose an access request for licensed/restricted software or a shared resource. Needs manager/admin approval. Not needed for pre-approved software.",
      parameters: obj(
        { software_name: str("Software or resource name"), justification: str("Business justification in the user's words; empty string if not given") },
        ["software_name", "justification"],
      ),
    },
  },
  {
    type: "function",
    function: {
      name: "create_ticket",
      strict: true,
      description: "Propose a support ticket when the guide says to create one or the documented steps did not work.",
      parameters: obj(
        {
          title: str("Short summary"),
          description: str("Details incl. steps already tried, error codes, asset tag"),
          category: str("Category", { enum: ["account", "network", "hardware", "software", "email", "access", "security", "general"] }),
          priority: str("P1 critical/security, P2 blocked from working, P3 normal, P4 request/question", { enum: ["P1", "P2", "P3", "P4"] }),
        },
        ["title", "description", "category", "priority"],
      ),
    },
  },
  {
    type: "function",
    function: {
      name: "get_ticket_status",
      strict: true,
      description: "Look up the live status of the user's tickets. Pass a ticket ID like TCK-1001 or HELP-101, or an empty string for the user's recent tickets.",
      parameters: obj({ ticket_id: str("Ticket ID or empty string") }, ["ticket_id"]),
    },
  },
  {
    type: "function",
    function: {
      name: "escalate_to_human",
      strict: true,
      description: "Propose handing the conversation to a human IT agent: not covered by the sources, user asks for a person, user is frustrated, or a human decision is needed.",
      parameters: obj({ reason: str("Why a human is needed") }, ["reason"]),
    },
  },
  {
    type: "function",
    function: {
      name: "run_vpn_diagnostics",
      strict: true,
      description: "Run guided VPN troubleshooting for the user's OS and error code. Returns a structured checklist from the VPN SOP.",
      parameters: obj(
        { os: str("Operating system", { enum: ["windows", "macos", "unknown"] }), error_code: str("VPN error code, or empty string") },
        ["os", "error_code"],
      ),
    },
  },
];

const TOOL_NAMES = new Set(TOOLS.map((t) => t.function.name));
export const READ_ONLY_TOOLS = new Set<ActionType>(["get_ticket_status", "run_vpn_diagnostics"]);

export const PRE_APPROVED = ["zoom", "slack", "chrome", "firefox", "7-zip", "7zip", "notepad++", "vs code", "vscode", "visual studio code", "acrobat reader", "teams"];

function describe(type: ActionType, a: Record<string, string>): { summary: string; confirm: string } {
  switch (type) {
    case "reset_password":
      return {
        summary: `Send a one-time password reset link for ${a.user_email} to that mailbox. The link expires in 15 minutes.`,
        confirm: `Confirm password reset for ${a.user_email}?`,
      };
    case "unlock_account":
      return { summary: `Unlock the network account ${a.user_email} in the directory.`, confirm: `Confirm unlocking ${a.user_email}?` };
    case "request_software_access":
      return {
        summary: `Request access to ${a.software_name || "software"}. Justification: "${a.justification || "-"}". Needs manager/admin approval before a license is assigned.`,
        confirm: `Submit an access request for ${a.software_name}?`,
      };
    case "create_ticket":
      return {
        summary: `Create a ${a.priority || "P3"} ${a.category || "general"} ticket: "${a.title || "Support request"}".`,
        confirm: "Create this support ticket?",
      };
    case "escalate_to_human":
      return { summary: `Hand this conversation to a human IT agent. Reason: ${a.reason || "needs human review"}.`, confirm: "Connect me with a human agent?" };
    case "get_ticket_status":
      return { summary: `Look up ticket status${a.ticket_id ? ` for ${a.ticket_id}` : ""}.`, confirm: "" };
    case "run_vpn_diagnostics":
      return { summary: `VPN diagnostics (${a.os || "unknown"}${a.error_code ? `, error ${a.error_code}` : ""}).`, confirm: "" };
  }
}

function normalizeArgs(type: ActionType, raw: Record<string, string>, user: User): Record<string, string> {
  const s = (v: unknown) => redactPII(String(v ?? "").slice(0, 1000), { allowEmails: [user.email] }).text.trim();
  switch (type) {
    case "reset_password":
    case "unlock_account": {
      // employees: always their own account, whatever the model filled in
      const email = String(raw.user_email ?? "").toLowerCase().trim();
      return { user_email: isStaff(user) && /^[^@\s]+@[^@\s]+$/.test(email) ? email : user.email };
    }
    case "request_software_access":
      return { software_name: s(raw.software_name ?? raw.software), justification: s(raw.justification) };
    case "create_ticket": {
      const pr = String(raw.priority ?? "P3").toUpperCase();
      return {
        title: s(raw.title) || "Support request",
        description: s(raw.description),
        category: s(raw.category) || "general",
        priority: ["P1", "P2", "P3", "P4"].includes(pr) ? pr : "P3",
      };
    }
    case "escalate_to_human":
      return { reason: s(raw.reason) || "User needs human help" };
    case "get_ticket_status":
      return { ticket_id: s(raw.ticket_id).toUpperCase() };
    case "run_vpn_diagnostics":
      return { os: ["windows", "macos"].includes(String(raw.os).toLowerCase()) ? String(raw.os).toLowerCase() : "unknown", error_code: s(raw.error_code).replace(/\D/g, "") };
  }
}

export function proposeActions(db: DB, user: User, conversationId: string, calls: { name: string; args: Record<string, string> }[]): ProposedAction[] {
  return calls
    .filter((c) => TOOL_NAMES.has(c.name) && !READ_ONLY_TOOLS.has(c.name as ActionType))
    .slice(0, 2)
    .map((c) => {
      const type = c.name as ActionType;
      const args = normalizeArgs(type, c.args, user);
      const d = describe(type, args);
      const action: ProposedAction = {
        id: newId(),
        conversationId,
        userId: user.id,
        type,
        args,
        summary: d.summary,
        confirmPrompt: d.confirm,
        requiresApproval: type === "request_software_access",
        status: "proposed",
        createdAt: now(),
        updatedAt: now(),
      };
      db.actions[action.id] = action;
      return action;
    });
}

// ---------- Read-only tools (run immediately) ----------
export function runReadOnlyTool(
  user: User,
  conversationId: string,
  name: string,
  rawArgs: Record<string, string>,
): { text: string; chunks: Chunk[] } | null {
  if (!READ_ONLY_TOOLS.has(name as ActionType)) return null;
  const type = name as ActionType;
  const args = normalizeArgs(type, rawArgs, user);
  const started = Date.now();
  let out: { text: string; chunks: Chunk[] };
  if (type === "get_ticket_status") out = { text: ticketStatusText(user, args.ticket_id), chunks: [] };
  else out = vpnDiagnostics(args.os, args.error_code);
  tx((db) =>
    db.actionLogs.push({
      id: newId(),
      ts: now(),
      actionId: `inline:${conversationId}`,
      tool: type,
      userId: user.id,
      input: args,
      output: out.text.slice(0, 500),
      success: true,
      attempts: 1,
      latencyMs: Date.now() - started,
    }),
  );
  return out;
}

const STATUS_LABEL: Record<Ticket["status"], string> = {
  open: "Open",
  in_progress: "In progress",
  pending_approval: "Waiting for approval",
  resolved: "Resolved",
  closed: "Closed",
  rejected: "Rejected",
};

function ticketStatusText(user: User, id: string): string {
  return read((db) => {
    if (id) {
      const t = db.tickets.find((x) => x.id === id || x.externalKey === id);
      if (!t || (t.userId !== user.id && !isStaff(user))) return `I couldn't find a ticket ${id} on your account.`;
      const last = t.events.filter((e) => !e.internal).at(-1);
      return `**${t.id}**${t.externalKey ? ` (${t.externalKey})` : ""}: ${t.title}\n- Status: **${STATUS_LABEL[t.status]}**\n- Priority: ${t.priority}\n- Last update: ${new Date(last?.ts ?? t.updatedAt).toLocaleString()}`;
    }
    const mine = db.tickets.filter((t) => t.userId === user.id).slice(0, 5);
    if (!mine.length) return "You don't have any tickets yet.";
    return `Your recent tickets:\n${mine.map((t) => `- **${t.id}** ${t.title}: ${STATUS_LABEL[t.status]} (${t.priority})`).join("\n")}`;
  });
}

function vpnDiagnostics(os: string, code: string): { text: string; chunks: Chunk[] } {
  const vpn = loadChunks().filter((c) => c.docId === "seed-vpn-troubleshooting");
  const find = (s: string) => vpn.find((c) => c.section.toLowerCase().includes(s));
  const used: Chunk[] = [];
  const lines: string[] = ["**VPN diagnostic checklist**"];
  const codes: Record<string, string> = {
    "412": "Error 412: your GlobalConnect client is outdated. Install the latest version from the Company Portal.",
    "809": "Error 809: a firewall is blocking the VPN. Try another network such as a mobile hotspot.",
  };
  if (code) {
    const c = find("error codes");
    if (c) used.push(c);
    lines.push(codes[code] ? `- ${codes[code]}` : `- Error ${code} isn't in the VPN guide. Include it in a ticket if the steps below don't help.`);
  }
  const basic = find("cannot connect");
  if (basic) {
    used.push(basic);
    for (const l of basic.text.split("\n").filter((l) => /^\d+\./.test(l))) lines.push(`- [ ] ${l.replace(/^\d+\.\s*/, "")}`);
  }
  const osChunk = os === "macos" ? find("macos") : os === "windows" ? find("windows") : undefined;
  if (osChunk) {
    used.push(osChunk);
    lines.push(`- [ ] ${os === "macos" ? "macOS" : "Windows"}: ${osChunk.text.split(". ").slice(0, 2).join(". ")}.`);
  }
  lines.push("If it still fails, I can create a network ticket with these results.");
  return { text: lines.join("\n"), chunks: used };
}

// ---------- Confirm / cancel ----------
export async function decideAction(user: User, actionId: string, decision: "confirm" | "cancel", edits: Record<string, string> = {}) {
  // 1. validate + lock
  const action = tx((db) => {
    const a = db.actions[actionId];
    if (!a) throw new HttpError(404, "not_found", "Action not found.");
    if (a.userId !== user.id && !isStaff(user)) throw new HttpError(403, "forbidden", "Not your action.");
    if (a.status !== "proposed") throw new HttpError(409, "conflict", `This request was already ${a.status.replace("_", " ")}.`);
    const merged = { ...a.args };
    for (const [k, v] of Object.entries(edits)) if (k in merged && typeof v === "string") merged[k] = v;
    a.args = normalizeArgs(a.type, merged, user);
    const d = describe(a.type, a.args);
    a.summary = d.summary;
    a.confirmPrompt = d.confirm;
    a.updatedAt = now();
    if (decision === "cancel") {
      a.status = "cancelled";
      a.result = "Cancelled. Nothing was submitted.";
      audit(db, user, "action.cancelled", a.id, a.type);
      return { ...a };
    }
    if (a.type === "request_software_access" && !a.args.justification) {
      throw new HttpError(422, "validation_error", "Please add a business justification for this access request.");
    }
    if (a.type === "create_ticket" && !a.args.description) a.args.description = a.args.title;
    a.status = "executing";
    return { ...a };
  });
  if (decision === "cancel") return action;

  // 2. execute (outside any transaction; tools have their own)
  const started = Date.now();
  let attempts = 1;
  let success = true;
  let resultText = "";
  const events: (() => void)[] = [];
  try {
    const r = await execute(user, action, events);
    attempts = r.attempts;
    resultText = r.text;
  } catch (err) {
    success = false;
    attempts = (err as { attempts?: number }).attempts ?? 1;
    resultText =
      err instanceof HttpError
        ? err.message
        : `Sorry, I couldn't complete this right now (${(err as Error).message}). I tried ${attempts} time(s). You can try again later or ask for a human agent.`;
  }

  // 3. record outcome
  const final = tx((db) => {
    const a = db.actions[actionId];
    if (a.status === "executing") a.status = success ? "completed" : "failed";
    a.result = resultText;
    a.updatedAt = now();
    db.actionLogs.push({
      id: newId(),
      ts: now(),
      actionId,
      tool: a.type,
      userId: user.id,
      input: a.args,
      output: resultText.slice(0, 500),
      success,
      attempts,
      latencyMs: Date.now() - started,
    });
    audit(db, user, success ? "tool.executed" : "tool.failed", a.id, `${a.type} ${JSON.stringify(a.args)}`);
    return { ...a };
  });
  if (success) {
    emit("action.executed", { actionId, tool: final.type, userId: user.id, ticketId: final.ticketId });
    events.forEach((fire) => fire());
  }
  return final;
}

async function execute(user: User, action: ProposedAction, events: (() => void)[]): Promise<{ text: string; attempts: number }> {
  const a = action.args;
  const conv = () => read((db) => getConversationFor(db, user, action.conversationId));
  const owner = read((db) => db.users[action.userId]);
  const priority = (conv().classification?.priority ?? "P3") as Priority;

  switch (action.type) {
    case "reset_password":
    case "unlock_account": {
      // server-side authorization: employees only for their own account
      if (a.user_email !== user.email && !isStaff(user)) throw new HttpError(403, "forbidden", "You can only manage your own account.");
      if (!directory.status(a.user_email)) throw new HttpError(404, "not_found", `No directory account found for ${a.user_email}.`);
      const isReset = action.type === "reset_password";
      const r = await withRetry(() => (isReset ? directory.resetPassword(a.user_email) : directory.unlock(a.user_email)));
      const { ticketId, email } = tx((db) => {
        const t = createTicket(db, {
          userId: owner.id,
          conversationId: action.conversationId,
          kind: isReset ? "password_reset" : "account_unlock",
          title: isReset ? `Password reset for ${a.user_email}` : `Account unlock for ${a.user_email}`,
          description: "Completed automatically by AI-HAS after user confirmation.",
          category: "account",
          priority,
          status: "resolved",
          actor: user.email,
        });
        db.actions[action.id].ticketId = t.id;
        const email = isReset
          ? {
              subject: "Your password reset link",
              body: `Hi,\n\nA password reset was requested for your account through the IT helpdesk assistant (${t.id}).\n\nReset your password here:\n${(r.value as { resetUrl: string }).resetUrl}\n\nThe link works once and expires in 15 minutes.\n\nIf you did not request this, report it as a security incident.\n\nIT Service Desk`,
            }
          : {
              subject: "Your account was unlocked",
              body: `Your network account was unlocked via the IT helpdesk assistant (${t.id}). If this wasn't you, report a security incident.`,
            };
        mailer.send(db, a.user_email, email.subject, email.body);
        markResolvedByAI(db, action.conversationId);
        return { ticketId: t.id, email };
      });
      events.push(() => emit("ticket.created", { ticketId, kind: action.type, status: "resolved" }));

      // real inbox too, when SMTP is configured (the Mailbox copy above always exists)
      let where = "Open **Mailbox** to see it.";
      if (mailer.delivers(a.user_email)) {
        try {
          await mailer.deliver(a.user_email, email.subject, email.body);
          where = "Check your email inbox (and spam folder). A copy is also in **Mailbox**.";
        } catch (err) {
          console.error("[mail] reset/unlock delivery failed:", (err as Error).message);
          where = "The email server didn't accept it, so open **Mailbox** to find the link.";
        }
      }
      return {
        attempts: r.attempts,
        text: isReset
          ? `Done. A one-time reset link was sent to ${a.user_email} (${ticketId}). ${where} It expires in 15 minutes.`
          : `Done. ${a.user_email} is unlocked (${ticketId}).${(r.value as { wasLocked: boolean }).wasLocked ? "" : " (It wasn't locked.)"} Update any saved passwords on other devices to avoid another lockout.`,
      };
    }

    case "request_software_access": {
      const sw = a.software_name.toLowerCase();
      if (PRE_APPROVED.some((p) => sw.includes(p))) {
        tx((db) => markResolvedByAI(db, action.conversationId));
        return { attempts: 1, text: `${a.software_name} is pre-approved, so no request is needed. Install it from the Company Portal (Windows) or Self Service (macOS).` };
      }
      const r = await withRetry(() => jira.createIssue({ title: `Access request: ${a.software_name}`, description: a.justification, priority: "P4", category: "access" }));
      const ticketId = tx((db) => {
        const t = createTicket(db, {
          userId: owner.id,
          conversationId: action.conversationId,
          kind: "access_request",
          title: `Access request: ${a.software_name}`,
          description: `Justification: ${a.justification}`,
          category: "access",
          priority: "P4",
          status: "pending_approval",
          externalKey: r.value,
          actor: user.email,
        });
        db.actions[action.id].ticketId = t.id;
        db.actions[action.id].status = "pending_approval";
        mailer.send(db, owner.email, `Access request ${t.id} received`, `Your request for ${a.software_name} is waiting for approval. We'll email you when it's decided.`);
        return t.id;
      });
      events.push(() => emit("ticket.created", { ticketId, kind: "access_request", status: "pending_approval", externalKey: r.value }));
      return { attempts: r.attempts, text: `Request ${ticketId} (${r.value}) submitted and waiting for approval. You'll get an email and see the decision here.` };
    }

    case "create_ticket": {
      const r = await withRetry(() => jira.createIssue({ title: a.title, description: a.description, priority: a.priority as Priority, category: a.category }));
      const ticketId = tx((db) => {
        const t = createTicket(db, {
          userId: owner.id,
          conversationId: action.conversationId,
          kind: "incident",
          title: a.title,
          description: a.description,
          category: a.category,
          priority: a.priority as Priority,
          externalKey: r.value,
          actor: user.email,
        });
        db.actions[action.id].ticketId = t.id;
        mailer.send(db, owner.email, `Ticket ${t.id} created`, `We received your ticket "${t.title}" (${t.priority}). Track it under My tickets.`);
        return t.id;
      });
      events.push(() => emit("ticket.created", { ticketId, kind: "incident", priority: a.priority, category: a.category, externalKey: r.value }));
      return { attempts: r.attempts, text: `Ticket ${ticketId} created (Jira ${r.value}). The service desk will follow up. Track it under **My tickets**.` };
    }

    case "escalate_to_human": {
      const out = tx((db) => {
        const c = getConversationFor(db, user, action.conversationId);
        const t = escalate(db, c, user, a.reason);
        if (t) db.actions[action.id].ticketId = t.id;
        return { c, t };
      });
      if (out.t) {
        const tid = out.t.id;
        events.push(() => {
          emit("ticket.created", { ticketId: tid, kind: "escalation" });
          emitEscalated(out.c, tid);
        });
      }
      return { attempts: 1, text: out.t ? `You're in the agent queue (${out.t.id}). An agent will join this chat.` : "You're already in the agent queue." };
    }

    default:
      throw new HttpError(400, "bad_request", "This tool runs without confirmation.");
  }
}

function markResolvedByAI(db: DB, conversationId: string) {
  const c = db.conversations[conversationId];
  if (c && c.status === "ai") {
    c.status = "resolved";
    c.resolvedAt = now();
    c.resolvedBy = "ai";
  }
}

// ---------- Approvals (manager / admin) ----------
export function decideApproval(actor: User, ticketId: string, decision: "approve" | "reject", note?: string) {
  const t = tx((db) => {
    const t = db.tickets.find((x) => x.id === ticketId);
    if (!t) throw new HttpError(404, "not_found", "Ticket not found.");
    if (t.status !== "pending_approval") throw new HttpError(409, "conflict", `Ticket is already ${t.status.replace("_", " ")}.`);
    t.events.push({ id: newId(), ts: now(), actor: actor.email, type: "approval", to: decision, text: note });
    setTicketStatus(t, decision === "approve" ? "resolved" : "rejected", actor.email, note, true);
    const action = Object.values(db.actions).find((a) => a.ticketId === t.id);
    const owner = db.users[t.userId];
    if (action) {
      action.status = decision === "approve" ? "approved" : "rejected";
      action.updatedAt = now();
      action.result =
        decision === "approve"
          ? `${t.id} approved by ${actor.name}. License assigned; the app appears in Company Portal within 1 hour.`
          : `${t.id} was rejected by ${actor.name}${note ? `: ${note}` : "."}`;
    }
    if (owner) mailer.send(db, owner.email, `Access request ${t.id} ${decision === "approve" ? "approved" : "rejected"}`, action?.result ?? "");
    audit(db, actor, `access_request.${decision}`, t.id, note);
    return t;
  });
  emit("ticket.resolved", { ticketId: t.id, kind: "access_request", decision });
  return t;
}

import type { DB } from "./store";
import { newId, tx } from "./store";
import type { Classification, Conversation, Intent, Priority, TurnOutcome } from "./types";
import { createTicket, setTicketStatus } from "./tickets";

/**
 * Synthetic data generator: realistic conversations, tickets, traces, feedback,
 * tool logs and guardrail events spread over the past N days, so the dashboard
 * has meaningful numbers for the demo. Deterministic for a given seed.
 */

const SCENARIOS: { q: string; intent: Intent; category: string; priority: Priority; chunk: string; tool?: string; outcome: "ai" | "human" | "open" }[] = [
  { q: "I forgot my password", intent: "password_reset", category: "account", priority: "P3", chunk: "seed-password-reset#reset-through-the-helpdesk-assistant", tool: "reset_password", outcome: "ai" },
  { q: "my account is locked after too many attempts", intent: "account_unlock", category: "account", priority: "P2", chunk: "seed-account-lockout#unlock-immediately", tool: "unlock_account", outcome: "ai" },
  { q: "VPN error 809 when working from home", intent: "vpn_issue", category: "network", priority: "P3", chunk: "seed-vpn-troubleshooting#vpn-error-codes", tool: "run_vpn_diagnostics", outcome: "ai" },
  { q: "VPN connects but intranet won't load", intent: "vpn_issue", category: "network", priority: "P3", chunk: "seed-vpn-troubleshooting#vpn-connects-but-internal-sites-do-not-load", outcome: "ai" },
  { q: "Outlook not syncing new emails", intent: "faq_question", category: "email", priority: "P3", chunk: "seed-email-outlook#outlook-is-not-syncing", outcome: "ai" },
  { q: "need Tableau license for the sales dashboard", intent: "software_access", category: "access", priority: "P4", chunk: "seed-software-access#licensed-or-restricted-software", tool: "request_software_access", outcome: "open" },
  { q: "how do I set up MFA on my new phone", intent: "faq_question", category: "account", priority: "P4", chunk: "seed-mfa-setup#new-phone-or-lost-phone", outcome: "ai" },
  { q: "printer on 3F is offline", intent: "hardware_issue", category: "hardware", priority: "P3", chunk: "seed-printer-hardware#printer-is-offline-or-print-jobs-are-stuck", outcome: "ai" },
  { q: "laptop screen cracked", intent: "hardware_issue", category: "hardware", priority: "P2", chunk: "seed-printer-hardware#laptop-hardware-problems", tool: "create_ticket", outcome: "human" },
  { q: "I clicked a link in a suspicious email", intent: "faq_question", category: "security", priority: "P1", chunk: "seed-phishing-reporting#if-you-clicked-a-link-or-entered-your-password", tool: "create_ticket", outcome: "human" },
  { q: "no audio in Teams meetings", intent: "faq_question", category: "software", priority: "P3", chunk: "seed-teams-zoom#no-audio-or-microphone-in-a-meeting", outcome: "ai" },
  { q: "blue screen MEMORY_MANAGEMENT twice today", intent: "hardware_issue", category: "hardware", priority: "P2", chunk: "seed-bsod#repeated-blue-screens", tool: "create_ticket", outcome: "human" },
  { q: "restore a deleted file from OneDrive", intent: "faq_question", category: "software", priority: "P4", chunk: "seed-backup-recovery#restoring-a-deleted-file", outcome: "ai" },
  { q: "can't connect to CORP-SECURE wifi", intent: "faq_question", category: "network", priority: "P3", chunk: "seed-wifi#cannot-connect-to-corp-secure", outcome: "ai" },
  { q: "need access to the finance shared drive", intent: "software_access", category: "access", priority: "P4", chunk: "seed-shared-drive-access#requesting-access-to-a-shared-drive", tool: "request_software_access", outcome: "open" },
  { q: "talk to a human please, nothing works", intent: "escalate_to_human", category: "general", priority: "P2", chunk: "", tool: "escalate_to_human", outcome: "human" },
  { q: "what is the parking policy for visitors", intent: "out_of_scope", category: "general", priority: "P4", chunk: "", outcome: "open" },
  { q: "how do I get a docking station", intent: "faq_question", category: "hardware", priority: "P4", chunk: "seed-printer-hardware#peripheral-requests", outcome: "ai" },
];

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

export function generateSynthetic(count = 80, days = 14, seed = 42) {
  const rand = rng(seed);
  const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  return tx((db: DB) => {
    const employees = Object.values(db.users).filter((u) => u.role === "employee");
    const agents = Object.values(db.users).filter((u) => u.role === "agent");
    if (!employees.length) return 0;
    const nowMs = Date.now();
    for (let i = 0; i < count; i++) {
      const s = pick(SCENARIOS);
      const user = pick(employees);
      const created = new Date(nowMs - rand() * days * 86400000 + 0);
      // business-hours bias
      created.setUTCHours(1 + Math.floor(rand() * 9), Math.floor(rand() * 60));
      while (created.getTime() > nowMs - 5 * 60000) created.setUTCDate(created.getUTCDate() - 1); // never in the future
      const at = (min: number) => new Date(created.getTime() + min * 60000).toISOString();
      const cls: Classification = { intent: s.intent, priority: s.priority, category: s.category, sentiment: s.outcome === "human" && rand() < 0.5 ? "negative" : "neutral", confidence: 0.9 };
      const conf = s.chunk ? 0.55 + rand() * 0.4 : 0.1 + rand() * 0.25;
      const outcome: TurnOutcome = !s.chunk ? (s.intent === "escalate_to_human" ? "handoff" : "answered") : s.tool && s.tool !== "run_vpn_diagnostics" ? "action_proposed" : "answered";
      const c: Conversation = {
        id: newId(),
        userId: user.id,
        title: s.q,
        status: "ai",
        classification: cls,
        createdAt: at(0),
        updatedAt: at(1),
        messages: [
          { id: newId(), role: "user", content: s.q, createdAt: at(0) },
          {
            id: newId(),
            role: "assistant",
            content: s.chunk ? "Here are the steps from the IT guide [1]." : "I don't have verified information on that.",
            createdAt: at(0.05),
            citations: [],
            meta: { outcome, confidence: conf, mode: "local", latencyMs: 0, intent: cls, guardrails: { piiRedacted: [], injectionBlocked: false, outputFlags: [] } },
          },
        ],
      };
      const latency = Math.round(250 + rand() * 900 + (rand() < 0.08 ? 2500 : 0));
      const retrievalMs = Math.round(30 + rand() * 120);
      const llmMs = latency - retrievalMs;
      const pt = Math.round(1200 + rand() * 1500);
      const ct = Math.round(80 + rand() * 250);
      db.traces.push({
        id: newId(),
        ts: at(0.05),
        conversationId: c.id,
        userId: user.id,
        query: s.q,
        intent: s.intent,
        outcome,
        confidence: Math.round(conf * 100) / 100,
        mode: "llm",
        model: "synthetic",
        latencyMs: latency,
        retrievalMs,
        llmMs,
        promptTokens: pt,
        completionTokens: ct,
        costUsd: (pt * 0.15 + ct * 0.6) / 1e6,
        retrieved: s.chunk ? [{ chunkId: s.chunk, score: 1 }] : [],
        cited: s.chunk ? [s.chunk] : [],
      });

      if (s.tool && s.tool !== "run_vpn_diagnostics" && s.tool !== "escalate_to_human") {
        const ok = rand() > 0.04;
        db.actionLogs.push({ id: newId(), ts: at(1), actionId: newId(), tool: s.tool as never, userId: user.id, input: {}, output: ok ? "ok" : "Directory service unavailable", success: ok, attempts: ok ? 1 : 3, latencyMs: Math.round(80 + rand() * 400) });
      }

      if (s.outcome === "ai") {
        const mins = s.tool ? 1 + rand() * 4 : 2 + rand() * 8;
        c.status = "resolved";
        c.resolvedBy = "ai";
        c.resolvedAt = at(mins);
        if (rand() < 0.75) c.messages[1].feedback = { rating: rand() < 0.9 ? "up" : "down", at: at(mins) };
        if (s.tool === "reset_password" || s.tool === "unlock_account") {
          createTicket(db, { userId: user.id, conversationId: c.id, kind: s.tool === "reset_password" ? "password_reset" : "account_unlock", title: `${s.tool.replace("_", " ")} for ${user.email}`, description: "Automated", category: "account", priority: s.priority, status: "resolved", actor: "ai-has" }).createdAt = at(1);
        }
      } else if (s.outcome === "human") {
        c.escalatedAt = at(1);
        const agent = pick(agents.length ? agents : employees);
        const t = createTicket(db, { userId: user.id, conversationId: c.id, kind: s.tool === "create_ticket" ? "incident" : "escalation", title: s.q, description: s.q, category: s.category, priority: s.priority, actor: "ai-has" });
        t.createdAt = at(1);
        const mttr = 20 + rand() * 240;
        if (created.getTime() + mttr * 60000 < nowMs) {
          c.status = "resolved";
          c.resolvedBy = "human";
          c.resolvedAt = at(mttr);
          c.assignedAgentId = agent.id;
          c.firstAgentResponseAt = at(5 + rand() * 30);
          t.assigneeId = agent.id;
          setTicketStatus(t, "resolved", agent.email, undefined, true);
          t.resolvedAt = at(mttr);
        } else {
          c.status = "waiting_agent";
        }
        if (rand() < 0.4) c.messages[1].feedback = { rating: rand() < 0.4 ? "up" : "down", at: at(2) };
      } else if (s.tool === "request_software_access") {
        const t = createTicket(db, { userId: user.id, conversationId: c.id, kind: "access_request", title: `Access request: ${s.q.replace(/^need /, "")}`, description: "Justification: synthetic demo data", category: "access", priority: "P4", status: "pending_approval", actor: "ai-has" });
        t.createdAt = at(1);
      }
      db.conversations[c.id] = c;

      if (rand() < 0.12) db.guardrailEvents.push({ id: newId(), ts: at(0), userId: user.id, type: "pii_redacted", detail: pick(["email", "phone", "email, phone", "credit_card"]) });
      if (rand() < 0.05) db.guardrailEvents.push({ id: newId(), ts: at(0), userId: user.id, type: "injection_blocked", detail: "override_instructions: ignore previous instructions…" });
    }
    db.tickets.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return count;
  });
}

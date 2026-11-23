import { handler, HttpError, isStaff, jsonBody, requireRole } from "@/lib/auth";
import { oneOf } from "@/lib/http";
import { audit, newId, now, read, tx } from "@/lib/store";
import { canSeeTicket, setTicketStatus, TRANSITIONS } from "@/lib/tickets";
import { emit } from "@/lib/integrations";
import { redactPII } from "@/lib/guardrails";
import type { TicketStatus } from "@/lib/types";

const STATUSES = ["open", "in_progress", "pending_approval", "resolved", "closed", "rejected"] as const;

export const GET = handler(async (req, ctx: RouteContext<"/api/v1/tickets/[id]">) => {
  const user = requireRole(req);
  const { id } = await ctx.params;
  const data = read((db) => {
    const t = db.tickets.find((x) => x.id === id);
    if (!t || !canSeeTicket(user, t)) throw new HttpError(404, "not_found", "Ticket not found.");
    const conv = t.conversationId ? db.conversations[t.conversationId] : undefined;
    const actions = Object.values(db.actions).filter((a) => a.conversationId === t.conversationId && a.status !== "proposed");
    return {
      ticket: { ...t, events: isStaff(user) ? t.events : t.events.filter((e) => !e.internal) },
      requester: db.users[t.userId] ? { name: db.users[t.userId].name, email: db.users[t.userId].email, department: db.users[t.userId].department } : null,
      assignee: t.assigneeId ? db.users[t.assigneeId]?.name : undefined,
      classification: conv?.classification ?? null,
      transcript: conv ? conv.messages.map((m) => ({ role: m.role, content: m.content, createdAt: m.createdAt, authorName: m.authorName })) : [],
      actions: actions.map((a) => ({ type: a.type, status: a.status, result: a.result, updatedAt: a.updatedAt })),
      agents: isStaff(user) ? Object.values(db.users).filter((u) => u.role !== "employee").map((u) => ({ id: u.id, name: u.name })) : [],
    };
  });
  return Response.json(data);
});

/** PATCH /api/v1/tickets/:id  { status?, note?, internal?, assigneeId? } – agents & admins */
export const PATCH = handler(async (req, ctx: RouteContext<"/api/v1/tickets/[id]">) => {
  const user = requireRole(req, "agent", "admin");
  const { id } = await ctx.params;
  const body = await jsonBody(req);
  let resolved = false;
  const t = tx((db) => {
    const t = db.tickets.find((x) => x.id === id);
    if (!t) throw new HttpError(404, "not_found", "Ticket not found.");
    // validate everything before mutating (transactions are applied in memory)
    const to = body.status !== undefined ? (oneOf(body.status, STATUSES, "status") as TicketStatus) : undefined;
    if (to && (to === "pending_approval" || (t.status === "pending_approval" && to !== "rejected" && to !== "in_progress"))) {
      throw new HttpError(409, "conflict", "Use the approval queue for access requests.");
    }
    if (to && to !== t.status && !TRANSITIONS[t.status].includes(to)) {
      throw new HttpError(409, "invalid_transition", `Cannot move a ${t.status.replace("_", " ")} ticket to ${to.replace("_", " ")}.`);
    }
    const assignee = typeof body.assigneeId === "string" ? db.users[body.assigneeId] : undefined;
    if (typeof body.assigneeId === "string" && (!assignee || assignee.role === "employee")) {
      throw new HttpError(422, "validation_error", "Assignee must be an agent or admin.");
    }
    if (assignee) {
      const a = assignee;
      t.assigneeId = a.id;
      t.events.push({ id: newId(), ts: now(), actor: user.email, type: "assigned", to: a.name });
    }
    if (typeof body.note === "string" && body.note.trim()) {
      t.events.push({ id: newId(), ts: now(), actor: user.email, type: "note", text: redactPII(body.note.slice(0, 2000)).text, internal: body.internal !== false });
    }
    if (to) {
      setTicketStatus(t, to, user.email, undefined, t.status === "pending_approval");
      resolved = to === "resolved";
    }
    t.updatedAt = now();
    audit(db, user, "ticket.updated", t.id, JSON.stringify({ status: body.status, assigneeId: body.assigneeId, note: Boolean(body.note) }));
    return t;
  });
  if (resolved) emit("ticket.resolved", { ticketId: t.id, kind: t.kind, resolvedBy: user.email });
  return Response.json({ ticket: t });
});

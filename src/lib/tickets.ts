import type { DB } from "./store";
import { newId, nextTicketId, now } from "./store";
import type { Priority, Ticket, TicketKind, TicketStatus, User } from "./types";

/** Allowed status transitions (agents/admins move tickets through this lifecycle). */
export const TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  open: ["in_progress", "resolved", "closed"],
  in_progress: ["open", "resolved", "closed"],
  pending_approval: ["in_progress", "rejected"],
  resolved: ["closed", "in_progress"],
  closed: ["in_progress"],
  rejected: ["closed"],
};

export function createTicket(
  db: DB,
  input: {
    userId: string;
    conversationId?: string;
    kind: TicketKind;
    title: string;
    description: string;
    category: string;
    priority: Priority;
    status?: TicketStatus;
    externalKey?: string;
    actor: string;
  },
): Ticket {
  const t: Ticket = {
    id: nextTicketId(db),
    externalKey: input.externalKey,
    conversationId: input.conversationId,
    userId: input.userId,
    kind: input.kind,
    title: input.title.slice(0, 200),
    description: input.description.slice(0, 5000),
    category: input.category,
    priority: input.priority,
    status: input.status ?? "open",
    createdAt: now(),
    updatedAt: now(),
    events: [{ id: newId(), ts: now(), actor: input.actor, type: "created", to: input.status ?? "open" }],
  };
  if (t.status === "resolved") t.resolvedAt = now();
  db.tickets.unshift(t);
  return t;
}

export function setTicketStatus(t: Ticket, to: TicketStatus, actor: string, text?: string, force = false) {
  if (t.status === to) return;
  if (!force && !TRANSITIONS[t.status].includes(to)) {
    throw new Error(`Cannot move a ${t.status.replace("_", " ")} ticket to ${to.replace("_", " ")}`);
  }
  t.events.push({ id: newId(), ts: now(), actor, type: "status", from: t.status, to, text });
  t.status = to;
  t.updatedAt = now();
  if (to === "resolved" || to === "closed" || to === "rejected") t.resolvedAt ??= now();
  if (to === "in_progress" || to === "open") t.resolvedAt = undefined;
}

export function canSeeTicket(user: User, t: Ticket) {
  return user.role !== "employee" || t.userId === user.id;
}

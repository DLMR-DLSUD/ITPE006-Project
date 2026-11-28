import type { DB } from "./store";
import { audit, newId, now, read, tx } from "./store";
import type { Classification, Conversation, Message, Priority, User } from "./types";
import { createTicket, setTicketStatus } from "./tickets";
import { emit } from "./integrations";
import { HttpError, isStaff } from "./auth";
import { redactPII } from "./guardrails";

import { SLA_MINUTES } from "./sla";

export { SLA_MINUTES };

export function getConversationFor(db: DB, user: User, id: string): Conversation {
  const c = db.conversations[id];
  if (!c) throw new HttpError(404, "not_found", "Conversation not found.");
  if (c.userId !== user.id && !isStaff(user)) throw new HttpError(403, "forbidden", "Not your conversation.");
  // deleted from the requester's history: gone for them, still visible to IT staff
  if (c.deletedByUserAt && c.userId === user.id) throw new HttpError(404, "not_found", "Conversation not found.");
  return c;
}

const withAgent = (c: Conversation) => c.status === "waiting_agent" || c.status === "agent";

/**
 * Remove conversations from the user's own history. Chats currently with an IT agent are
 * skipped (single delete: refused) so the agent is not left talking to a hidden chat.
 */
export function deleteFromHistory(user: User, target: string | "all"): { deleted: number; skipped: number } {
  return tx((db) => {
    if (target !== "all") {
      const c = getConversationFor(db, user, target);
      if (c.userId !== user.id) throw new HttpError(403, "forbidden", "You can only delete your own chats.");
      if (withAgent(c)) throw new HttpError(409, "with_agent", "This chat is with an IT agent. Mark it solved first, then delete it.");
      c.deletedByUserAt = now();
      audit(db, user, "conversation.deleted", c.id);
      return { deleted: 1, skipped: 0 };
    }
    let deleted = 0;
    let skipped = 0;
    for (const c of Object.values(db.conversations)) {
      if (c.userId !== user.id || c.deletedByUserAt) continue;
      if (withAgent(c)) {
        skipped++;
        continue;
      }
      c.deletedByUserAt = now();
      deleted++;
    }
    if (deleted) audit(db, user, "conversation.history_cleared", undefined, `${deleted} chats`);
    return { deleted, skipped };
  });
}

export function createConversation(db: DB, user: User, firstMessage: string): Conversation {
  const id = newId();
  const c: Conversation = {
    id,
    userId: user.id,
    title: redactPII(firstMessage).text.slice(0, 60),
    status: "ai",
    createdAt: now(),
    updatedAt: now(),
    messages: [],
  };
  db.conversations[id] = c;
  return c;
}

export function pushMessage(c: Conversation, m: Omit<Message, "id" | "createdAt">): Message {
  const msg: Message = { id: newId(), createdAt: now(), ...m };
  c.messages.push(msg);
  c.updatedAt = msg.createdAt;
  return msg;
}

/** Move a conversation into the human agent queue and open an escalation ticket. */
export function escalate(db: DB, c: Conversation, user: User, reason: string, cls?: Classification) {
  if (c.status === "waiting_agent" || c.status === "agent") return null;
  c.status = "waiting_agent";
  c.escalatedAt = now();
  c.escalationReason = reason;
  if (cls) c.classification = cls;
  const priority = cls?.priority ?? c.classification?.priority ?? "P3";
  const ticket = createTicket(db, {
    userId: c.userId,
    conversationId: c.id,
    kind: "escalation",
    title: `Escalation: ${c.title}`,
    description: reason,
    category: cls?.category ?? c.classification?.category ?? "general",
    priority,
    actor: user.email,
  });
  pushMessage(c, {
    role: "system",
    content: `You've been placed in the IT agent queue (${ticket.id}, ${priority}). A human agent will join this chat shortly. Target first response: ${SLA_MINUTES[priority]} minutes.`,
  });
  audit(db, user, "conversation.escalated", c.id, reason);
  return ticket;
}

export function emitEscalated(c: Conversation, ticketId: string) {
  emit("ticket.escalated", {
    ticketId,
    conversationId: c.id,
    priority: c.classification?.priority ?? "P3",
    category: c.classification?.category ?? "general",
    reason: c.escalationReason,
    link: `${process.env.APP_URL ?? "http://localhost:3000"}/agent?c=${c.id}`,
  });
}

export function takeOver(agent: User, conversationId: string) {
  return tx((db) => {
    const c = getConversationFor(db, agent, conversationId);
    if (c.status === "resolved") throw new HttpError(409, "conflict", "Conversation is already resolved.");
    if (c.status === "agent" && c.assignedAgentId && c.assignedAgentId !== agent.id) {
      throw new HttpError(409, "conflict", "Another agent has already taken this conversation.");
    }
    c.status = "agent";
    c.assignedAgentId = agent.id;
    c.firstAgentResponseAt ??= now();
    pushMessage(c, { role: "system", content: `You are now chatting with ${agent.name} (IT Service Desk). The assistant is paused.` });
    for (const t of db.tickets.filter((t) => t.conversationId === c.id && t.kind === "escalation")) {
      t.assigneeId = agent.id;
      t.events.push({ id: newId(), ts: now(), actor: agent.email, type: "assigned", to: agent.name });
      if (t.status === "open") setTicketStatus(t, "in_progress", agent.email);
    }
    audit(db, agent, "conversation.takeover", c.id);
    return c;
  });
}

export function agentReply(agent: User, conversationId: string, content: string) {
  return tx((db) => {
    const c = getConversationFor(db, agent, conversationId);
    if (c.status !== "agent" || c.assignedAgentId !== agent.id) {
      throw new HttpError(409, "conflict", "Take over the conversation before replying.");
    }
    return pushMessage(c, { role: "agent", content: content.slice(0, 4000), authorName: agent.name });
  });
}

export function handBack(agent: User, conversationId: string) {
  return tx((db) => {
    const c = getConversationFor(db, agent, conversationId);
    if (c.status !== "agent" && c.status !== "waiting_agent") throw new HttpError(409, "conflict", "Conversation is not with an agent.");
    c.status = "ai";
    c.assignedAgentId = undefined;
    pushMessage(c, { role: "system", content: `${agent.name} handed this conversation back to the AI assistant.` });
    audit(db, agent, "conversation.handback", c.id);
    return c;
  });
}

/** Resolve a conversation; closes linked escalation tickets. */
export function resolveConversation(actor: User, conversationId: string, by: "ai" | "human") {
  const resolvedTickets: string[] = [];
  const c = tx((db) => {
    const c = getConversationFor(db, actor, conversationId);
    if (c.status === "resolved") return c;
    c.status = "resolved";
    c.resolvedAt = now();
    c.resolvedBy = by;
    if (by === "human") pushMessage(c, { role: "system", content: `${actor.name} marked this conversation as resolved.` });
    for (const t of db.tickets.filter((t) => t.conversationId === c.id && (t.status === "open" || t.status === "in_progress"))) {
      setTicketStatus(t, "resolved", actor.email, "Resolved with conversation");
      resolvedTickets.push(t.id);
    }
    audit(db, actor, "conversation.resolved", c.id, by);
    return c;
  });
  for (const id of resolvedTickets) emit("ticket.resolved", { ticketId: id, conversationId: c.id, resolvedBy: by });
  return c;
}

/** Agent queue: escalated + my active conversations, priority then age. */
export function agentQueue(agent: User) {
  return read((db) => {
    const order: Record<Priority, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };
    return Object.values(db.conversations)
      .filter((c) => c.status === "waiting_agent" || (c.status === "agent" && (c.assignedAgentId === agent.id || agent.role === "admin")))
      .map((c) => {
        const u = db.users[c.userId];
        const priority = c.classification?.priority ?? "P3";
        const dueAt = new Date(new Date(c.escalatedAt ?? c.createdAt).getTime() + SLA_MINUTES[priority] * 60_000).toISOString();
        const assigned = c.assignedAgentId ? db.users[c.assignedAgentId] : undefined;
        return {
          id: c.id,
          title: c.title,
          status: c.status,
          priority,
          category: c.classification?.category ?? "general",
          sentiment: c.classification?.sentiment ?? "neutral",
          reason: c.escalationReason,
          escalatedAt: c.escalatedAt,
          dueAt,
          responded: Boolean(c.firstAgentResponseAt),
          user: u ? { name: u.name, email: u.email, department: u.department } : null,
          assignedTo: assigned?.name,
          lastMessage: c.messages.at(-1)?.content.slice(0, 120) ?? "",
          updatedAt: c.updatedAt,
        };
      })
      .sort((a, b) => order[a.priority] - order[b.priority] || (a.escalatedAt ?? "").localeCompare(b.escalatedAt ?? ""));
  });
}

import { handler, requireRole } from "@/lib/auth";
import { deleteFromHistory, getConversationFor } from "@/lib/conversations";
import { read } from "@/lib/store";

/** GET /api/v1/conversations/:id – messages + referenced actions (polled by chat & agent UIs) */
export const GET = handler(async (req, ctx: RouteContext<"/api/v1/conversations/[id]">) => {
  const user = requireRole(req);
  const { id } = await ctx.params;
  const data = read((db) => {
    const c = getConversationFor(db, user, id);
    const ids = new Set(c.messages.flatMap((m) => m.actionIds ?? []));
    const actions = Object.fromEntries([...ids].map((a) => [a, db.actions[a]]).filter(([, v]) => v));
    const agent = c.assignedAgentId ? db.users[c.assignedAgentId] : undefined;
    const requester = db.users[c.userId];
    const tickets = db.tickets.filter((t) => t.conversationId === c.id).map((t) => ({ id: t.id, title: t.title, status: t.status, kind: t.kind }));
    return {
      conversation: { ...c, agentName: agent?.name, requester: requester ? { name: requester.name, email: requester.email, department: requester.department } : null },
      actions,
      tickets,
    };
  });
  return Response.json(data);
});

/** DELETE /api/v1/conversations/:id – remove one chat from the user's own history */
export const DELETE = handler(async (req, ctx: RouteContext<"/api/v1/conversations/[id]">) => {
  const user = requireRole(req);
  const { id } = await ctx.params;
  return Response.json(deleteFromHistory(user, id));
});

import { handler, requireRole } from "@/lib/auth";
import { resolveConversation } from "@/lib/conversations";
import { read } from "@/lib/store";

/** Requester marks their issue as solved. Counts as AI-resolved unless a human was involved. */
export const POST = handler(async (req, ctx: RouteContext<"/api/v1/conversations/[id]/resolve">) => {
  const user = requireRole(req);
  const { id } = await ctx.params;
  const humanInvolved = read((db) => Boolean(db.conversations[id]?.escalatedAt));
  const c = resolveConversation(user, id, humanInvolved ? "human" : "ai");
  return Response.json({ status: c.status, resolvedBy: c.resolvedBy });
});

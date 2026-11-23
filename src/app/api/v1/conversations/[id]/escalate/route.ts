import { handler, HttpError, requireRole } from "@/lib/auth";
import { emitEscalated, escalate, getConversationFor } from "@/lib/conversations";
import { emit } from "@/lib/integrations";
import { tx } from "@/lib/store";

/** "Talk to a human" button: the click is the user's confirmation, so escalate directly. */
export const POST = handler(async (req, ctx: RouteContext<"/api/v1/conversations/[id]/escalate">) => {
  const user = requireRole(req);
  const { id } = await ctx.params;
  const out = tx((db) => {
    const c = getConversationFor(db, user, id);
    if (c.userId !== user.id) throw new HttpError(403, "forbidden", "Only the requester can escalate.");
    if (c.status === "resolved") c.status = "ai";
    const t = escalate(db, c, user, "User pressed “Talk to a human”");
    return { c: structuredClone(c), t };
  });
  if (out.t) {
    emit("ticket.created", { ticketId: out.t.id, kind: "escalation" });
    emitEscalated(out.c, out.t.id);
  }
  return Response.json({ status: out.c.status, ticketId: out.t?.id ?? null });
});

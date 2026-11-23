import { handler, HttpError, jsonBody, requireRole } from "@/lib/auth";
import { getConversationFor } from "@/lib/conversations";
import { redactPII } from "@/lib/guardrails";
import { emit } from "@/lib/integrations";
import { oneOf, str } from "@/lib/http";
import { now, tx } from "@/lib/store";

/** Thumbs up/down (+ optional comment) on an assistant answer. Up = issue resolved by AI. */
export const POST = handler(async (req) => {
  const user = requireRole(req);
  const body = await jsonBody(req);
  const conversationId = str(body.conversationId, "conversationId", { max: 64 });
  const messageId = str(body.messageId, "messageId", { max: 64 });
  const rating = oneOf(body.rating, ["up", "down"] as const, "rating");
  const comment = typeof body.comment === "string" ? redactPII(body.comment.slice(0, 500)).text : undefined;

  const res = tx((db) => {
    const c = getConversationFor(db, user, conversationId);
    if (c.userId !== user.id) throw new HttpError(403, "forbidden", "Only the requester can rate answers.");
    const m = c.messages.find((x) => x.id === messageId && x.role === "assistant");
    if (!m) throw new HttpError(404, "not_found", "Message not found.");
    m.feedback = { rating, comment: comment || undefined, at: now() };
    if (rating === "up" && c.status === "ai") {
      c.status = "resolved";
      c.resolvedAt = now();
      c.resolvedBy = "ai";
    }
    return { status: c.status, query: c.messages[c.messages.indexOf(m) - 1]?.content ?? "" };
  });
  if (rating === "down") emit("feedback.negative", { conversationId, messageId, comment, question: res.query.slice(0, 200) });
  return Response.json({ status: res.status });
});

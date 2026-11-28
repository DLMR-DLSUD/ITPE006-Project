import { errorResponse, handler, HttpError, jsonBody, requireRole } from "@/lib/auth";
import { runTurn, type StreamEvent } from "@/lib/assistant";
import { persistStore } from "@/lib/store";

/**
 * POST /api/v1/chat  { conversationId?: string, message: string }
 * Streams Server-Sent Events: conversation, user_message, token*, done | error
 */
export const POST = handler(async (req) => {
  const user = requireRole(req, "employee", "agent", "admin");
  const body = await jsonBody(req);
  const message = typeof body.message === "string" ? body.message : "";
  if (!message.trim()) throw new HttpError(422, "validation_error", "message is required.", { field: "message" });
  if (message.length > 2000) throw new HttpError(422, "validation_error", "Message is too long (max 2000 characters).");
  const conversationId = typeof body.conversationId === "string" && body.conversationId ? body.conversationId : null;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: StreamEvent) => controller.enqueue(encoder.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
      try {
        await runTurn(user, conversationId, message, send);
      } catch (err) {
        const res = errorResponse(err);
        const payload = (await res.json()) as { error: { code: string; message: string } };
        send({ type: "error", error: payload.error });
      } finally {
        // the turn's changes are made while streaming, after handler() returned: save them now
        await persistStore().catch((err) => console.error("[chat] save failed:", (err as Error).message));
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
});

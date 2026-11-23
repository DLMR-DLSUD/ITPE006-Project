import { handler, HttpError, jsonBody, requireRole } from "@/lib/auth";
import { agentReply, handBack, resolveConversation, takeOver } from "@/lib/conversations";
import { copilot } from "@/lib/copilot";
import { redactPII } from "@/lib/guardrails";
import { str } from "@/lib/http";

/**
 * Human-in-the-loop operations on a conversation:
 *   POST /api/v1/agents/:conversationId/takeover | reply | handback | resolve
 *   GET  /api/v1/agents/:conversationId/copilot
 */
export const POST = handler(async (req, ctx: RouteContext<"/api/v1/agents/[id]/[op]">) => {
  const agent = requireRole(req, "agent", "admin");
  const { id, op } = await ctx.params;
  switch (op) {
    case "takeover":
      return Response.json({ status: takeOver(agent, id).status });
    case "reply": {
      const body = await jsonBody(req);
      const content = redactPII(str(body.content, "content", { max: 4000 })).text;
      return Response.json({ message: agentReply(agent, id, content) });
    }
    case "handback":
      return Response.json({ status: handBack(agent, id).status });
    case "resolve":
      return Response.json({ status: resolveConversation(agent, id, "human").status });
    default:
      throw new HttpError(404, "not_found", `Unknown operation: ${op}`);
  }
});

export const GET = handler(async (req, ctx: RouteContext<"/api/v1/agents/[id]/[op]">) => {
  const agent = requireRole(req, "agent", "admin");
  const { id, op } = await ctx.params;
  if (op !== "copilot") throw new HttpError(404, "not_found", `Unknown operation: ${op}`);
  return Response.json(await copilot(agent, id));
});

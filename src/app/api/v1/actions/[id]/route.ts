import { handler, jsonBody, requireRole } from "@/lib/auth";
import { decideAction } from "@/lib/actions";
import { oneOf } from "@/lib/http";

/** POST /api/v1/actions/:id  { decision: "confirm" | "cancel", edits?: {field: value} } */
export const POST = handler(async (req, ctx: RouteContext<"/api/v1/actions/[id]">) => {
  const user = requireRole(req);
  const { id } = await ctx.params;
  const body = await jsonBody(req);
  const decision = oneOf(body.decision, ["confirm", "cancel"] as const, "decision");
  const edits =
    body.edits && typeof body.edits === "object"
      ? Object.fromEntries(Object.entries(body.edits as Record<string, unknown>).filter(([, v]) => typeof v === "string")) as Record<string, string>
      : {};
  return Response.json({ action: await decideAction(user, id, decision, edits) });
});

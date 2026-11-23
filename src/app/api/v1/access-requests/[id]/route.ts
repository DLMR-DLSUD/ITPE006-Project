import { handler, jsonBody, requireRole } from "@/lib/auth";
import { decideApproval } from "@/lib/actions";
import { oneOf } from "@/lib/http";

/** POST /api/v1/access-requests/:id  { decision: "approve" | "reject", note? } – agent (as manager delegate) or admin */
export const POST = handler(async (req, ctx: RouteContext<"/api/v1/access-requests/[id]">) => {
  const user = requireRole(req, "agent", "admin");
  const { id } = await ctx.params;
  const body = await jsonBody(req);
  const decision = oneOf(body.decision, ["approve", "reject"] as const, "decision");
  const note = typeof body.note === "string" ? body.note.slice(0, 500) : undefined;
  return Response.json({ ticket: decideApproval(user, id, decision, note) });
});

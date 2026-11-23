import { handler, requireRole } from "@/lib/auth";
import { paginate, q } from "@/lib/http";
import { read } from "@/lib/store";

/** Audit log of logins, admin actions, tool executions and guardrail triggers. */
export const GET = handler(async (req) => {
  requireRole(req, "admin");
  const filter = q(req, "action");
  const items = read((db) => [...db.audit].reverse().filter((a) => !filter || a.action.startsWith(filter)));
  return Response.json(paginate(items, req));
});

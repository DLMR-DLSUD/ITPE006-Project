import { handler, requireRole } from "@/lib/auth";
import { paginate } from "@/lib/http";
import { read } from "@/lib/store";

/** Tool-call log (input, output, latency, success, user) – admin only. */
export const GET = handler(async (req) => {
  requireRole(req, "admin");
  const items = read((db) =>
    [...db.actionLogs].reverse().map((l) => ({ ...l, userEmail: db.users[l.userId]?.email ?? l.userId })),
  );
  return Response.json(paginate(items, req));
});

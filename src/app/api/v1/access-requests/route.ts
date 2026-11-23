import { handler, requireRole } from "@/lib/auth";
import { paginate, q } from "@/lib/http";
import { read } from "@/lib/store";

/** Access requests (pending by default; ?status=all for history) – approvers only. */
export const GET = handler(async (req) => {
  requireRole(req, "agent", "admin");
  const all = q(req, "status") === "all";
  const items = read((db) =>
    db.tickets
      .filter((t) => t.kind === "access_request" && (all || t.status === "pending_approval"))
      .map((t) => ({
        id: t.id,
        externalKey: t.externalKey,
        title: t.title,
        description: t.description,
        status: t.status,
        createdAt: t.createdAt,
        requester: db.users[t.userId] ? { name: db.users[t.userId].name, email: db.users[t.userId].email, department: db.users[t.userId].department } : null,
      })),
  );
  return Response.json(paginate(items, req));
});

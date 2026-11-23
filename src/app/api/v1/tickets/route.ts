import { handler, isStaff, jsonBody, requireRole } from "@/lib/auth";
import { oneOf, paginate, q, str } from "@/lib/http";
import { audit, read, tx } from "@/lib/store";
import { createTicket } from "@/lib/tickets";
import { emit, jira } from "@/lib/integrations";
import { redactPII } from "@/lib/guardrails";
import type { Priority } from "@/lib/types";

/** GET /api/v1/tickets?status=&kind=&q=&page=  (employees see their own) */
export const GET = handler(async (req) => {
  const user = requireRole(req);
  const status = q(req, "status");
  const kind = q(req, "kind");
  const search = q(req, "q").toLowerCase();
  const items = read((db) =>
    db.tickets
      .filter((t) => (isStaff(user) && q(req, "scope") !== "mine") || t.userId === user.id)
      .filter((t) => !status || t.status === status)
      .filter((t) => !kind || t.kind === kind)
      .filter((t) => !search || `${t.id} ${t.externalKey ?? ""} ${t.title}`.toLowerCase().includes(search))
      .map(({ events: _e, ...t }) => {
        void _e;
        return { ...t, requester: db.users[t.userId]?.name ?? "Unknown", assignee: t.assigneeId ? db.users[t.assigneeId]?.name : undefined };
      }),
  );
  return Response.json(paginate(items, req));
});

/** POST /api/v1/tickets – create a ticket manually (also synced to Jira). */
export const POST = handler(async (req) => {
  const user = requireRole(req);
  const body = await jsonBody(req);
  const title = redactPII(str(body.title, "title", { max: 200 }), { allowEmails: [user.email] }).text;
  const description = redactPII(str(body.description, "description", { max: 5000 }), { allowEmails: [user.email] }).text;
  const category = oneOf(body.category ?? "general", ["account", "network", "hardware", "software", "email", "access", "security", "general"] as const, "category");
  const priority = oneOf(body.priority ?? "P3", ["P1", "P2", "P3", "P4"] as const, "priority") as Priority;
  const key = await jira.createIssue({ title, description, priority, category });
  const t = tx((db) => {
    const t = createTicket(db, { userId: user.id, kind: "incident", title, description, category, priority, externalKey: key, actor: user.email });
    audit(db, user, "ticket.created", t.id);
    return t;
  });
  emit("ticket.created", { ticketId: t.id, kind: t.kind, priority, category, externalKey: key });
  return Response.json({ ticket: t }, { status: 201 });
});

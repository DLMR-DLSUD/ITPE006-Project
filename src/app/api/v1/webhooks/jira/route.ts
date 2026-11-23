import { timingSafeEqual } from "node:crypto";
import { handler, HttpError } from "@/lib/auth";
import { emit } from "@/lib/integrations";
import { newId, now, tx } from "@/lib/store";
import { setTicketStatus } from "@/lib/tickets";
import type { TicketStatus } from "@/lib/types";

/**
 * Incoming Jira webhook (issue_updated). Configure Jira to call
 *   POST /api/v1/webhooks/jira?secret=<JIRA_WEBHOOK_SECRET>
 * Maps the Jira status category to our ticket status.
 */
const MAP: Record<string, TicketStatus> = {
  "to do": "open",
  open: "open",
  "in progress": "in_progress",
  done: "resolved",
  resolved: "resolved",
  closed: "closed",
};

export const POST = handler(async (req) => {
  const expected = process.env.JIRA_WEBHOOK_SECRET;
  if (!expected) throw new HttpError(503, "not_configured", "JIRA_WEBHOOK_SECRET is not set.");
  const given = new URL(req.url).searchParams.get("secret") ?? req.headers.get("x-jira-secret") ?? "";
  if (given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
    throw new HttpError(401, "unauthenticated", "Invalid webhook secret.");
  }
  const body = (await req.json().catch(() => null)) as { issue?: { key?: string; fields?: { status?: { name?: string } } } } | null;
  const key = body?.issue?.key;
  const statusName = body?.issue?.fields?.status?.name?.toLowerCase() ?? "";
  const to = MAP[statusName];
  if (!key || !to) throw new HttpError(422, "validation_error", "Expected issue.key and a known issue.fields.status.name.");

  const result = tx((db) => {
    const t = db.tickets.find((x) => x.externalKey === key);
    if (!t) throw new HttpError(404, "not_found", `No ticket linked to ${key}.`);
    const from = t.status;
    if (from !== to) {
      setTicketStatus(t, to, "jira", `Synced from Jira (${statusName})`, true);
      t.events.push({ id: newId(), ts: now(), actor: "jira", type: "sync", text: `${key} → ${statusName}` });
    }
    return { id: t.id, from, to };
  });
  if (result.to === "resolved" && result.from !== "resolved") emit("ticket.resolved", { ticketId: result.id, source: "jira" });
  return Response.json({ ok: true, ticket: result });
});

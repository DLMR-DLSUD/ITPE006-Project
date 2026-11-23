import { randomBytes } from "node:crypto";
import { handler, HttpError, jsonBody, requireRole } from "@/lib/auth";
import { str } from "@/lib/http";
import { audit, newId, now, read, tx } from "@/lib/store";
import type { WebhookEvent } from "@/lib/types";

const WEBHOOK_EVENTS: WebhookEvent[] = ["ticket.created", "ticket.escalated", "ticket.resolved", "action.executed", "feedback.negative"];

function validUrl(u: string) {
  try {
    const p = new URL(u);
    return p.protocol === "http:" || p.protocol === "https:";
  } catch {
    return false;
  }
}

/** Outgoing webhook endpoints + delivery log. Admin only. Secrets are shown masked. */
export const GET = handler(async (req) => {
  requireRole(req, "admin");
  const data = read((db) => ({
    endpoints: db.webhooks.map((w) => ({ ...w, secret: `${w.secret.slice(0, 6)}…` })),
    deliveries: [...db.webhookDeliveries].reverse().slice(0, 50),
    envEndpoint: Boolean(process.env.AUTOMATION_WEBHOOK_URL),
    events: WEBHOOK_EVENTS,
  }));
  return Response.json(data);
});

export const POST = handler(async (req) => {
  const admin = requireRole(req, "admin");
  const body = await jsonBody(req);
  const url = str(body.url, "url", { max: 500 });
  if (!validUrl(url)) throw new HttpError(422, "validation_error", "Enter a valid http(s) URL.", { field: "url" });
  const events = Array.isArray(body.events) ? (body.events.filter((e) => WEBHOOK_EVENTS.includes(e as WebhookEvent)) as WebhookEvent[]) : WEBHOOK_EVENTS;
  if (!events.length) throw new HttpError(422, "validation_error", "Select at least one event.", { field: "events" });
  const secret = typeof body.secret === "string" && body.secret.length >= 8 ? body.secret : `whsec_${randomBytes(18).toString("hex")}`;
  const ep = tx((db) => {
    const ep = { id: newId(), url, secret, events, active: true, createdAt: now() };
    db.webhooks.push(ep);
    audit(db, admin, "webhook.created", url, events.join(","));
    return ep;
  });
  // the full secret is returned once so it can be configured in n8n
  return Response.json({ endpoint: ep }, { status: 201 });
});

import { handler, HttpError, jsonBody, requireRole } from "@/lib/auth";
import { testWebhook } from "@/lib/integrations";
import { audit, read, tx } from "@/lib/store";
import type { WebhookEvent } from "@/lib/types";

const EVENTS: WebhookEvent[] = ["ticket.created", "ticket.escalated", "ticket.resolved", "action.executed", "feedback.negative"];

/** PATCH { url?, events?, active? } · DELETE · POST = send a signed test event */
export const PATCH = handler(async (req, ctx: RouteContext<"/api/v1/webhooks/[id]">) => {
  const admin = requireRole(req, "admin");
  const { id } = await ctx.params;
  const body = await jsonBody(req);
  const ep = tx((db) => {
    const ep = db.webhooks.find((w) => w.id === id);
    if (!ep) throw new HttpError(404, "not_found", "Webhook not found.");
    if (typeof body.url === "string") {
      try {
        new URL(body.url);
      } catch {
        throw new HttpError(422, "validation_error", "Enter a valid URL.", { field: "url" });
      }
      ep.url = body.url;
    }
    if (Array.isArray(body.events)) ep.events = body.events.filter((e) => EVENTS.includes(e as WebhookEvent)) as WebhookEvent[];
    if (typeof body.active === "boolean") ep.active = body.active;
    audit(db, admin, "webhook.updated", ep.url);
    return { ...ep, secret: `${ep.secret.slice(0, 6)}…` };
  });
  return Response.json({ endpoint: ep });
});

export const DELETE = handler(async (req, ctx: RouteContext<"/api/v1/webhooks/[id]">) => {
  const admin = requireRole(req, "admin");
  const { id } = await ctx.params;
  tx((db) => {
    const i = db.webhooks.findIndex((w) => w.id === id);
    if (i < 0) throw new HttpError(404, "not_found", "Webhook not found.");
    audit(db, admin, "webhook.deleted", db.webhooks[i].url);
    db.webhooks.splice(i, 1);
  });
  return Response.json({ ok: true });
});

export const POST = handler(async (req, ctx: RouteContext<"/api/v1/webhooks/[id]">) => {
  requireRole(req, "admin");
  const { id } = await ctx.params;
  const ep = read((db) => db.webhooks.find((w) => w.id === id));
  if (!ep) throw new HttpError(404, "not_found", "Webhook not found.");
  const delivered = await testWebhook(ep);
  return Response.json({ delivered });
});

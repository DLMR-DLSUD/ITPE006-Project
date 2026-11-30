import { createHmac, randomBytes } from "node:crypto";
import { createTransport, type Transporter } from "nodemailer";
import type { DB } from "./store";
import { newId, now, read, tx } from "./store";
import type { Ticket, WebhookEvent } from "./types";

/**
 * External systems behind small interfaces. Each has a realistic mock that is the
 * default; real implementations are switched on with environment variables.
 */

export class TransientError extends Error {}

// ---------- Directory (mock Active Directory / LDAP) ----------
export const directory = {
  /** Generates a one-time reset link; marks the account to change password at next sign-in. */
  resetPassword(email: string): { resetUrl: string; expiresAt: string } {
    return tx((db) => {
      if (db.settings.simulateDirectoryOutage) throw new TransientError("Directory service unavailable (simulated outage)");
      const acct = db.directory[email.toLowerCase()];
      if (!acct) throw new Error(`No directory account for ${email}`);
      acct.mustChangePassword = true;
      acct.locked = false;
      acct.failedAttempts = 0;
      acct.passwordChangedAt = now();
      const token = randomBytes(18).toString("base64url");
      return {
        resetUrl: `https://passwordreset.example.internal/r/${token}`,
        expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      };
    });
  },
  unlock(email: string): { wasLocked: boolean } {
    return tx((db) => {
      if (db.settings.simulateDirectoryOutage) throw new TransientError("Directory service unavailable (simulated outage)");
      const acct = db.directory[email.toLowerCase()];
      if (!acct) throw new Error(`No directory account for ${email}`);
      const wasLocked = acct.locked;
      acct.locked = false;
      acct.failedAttempts = 0;
      return { wasLocked };
    });
  },
  status(email: string) {
    return read((db) => db.directory[email.toLowerCase()] ?? null);
  },
};

// ---------- Email: built-in mock mailbox (default) or real SMTP ----------
let smtpTransport: Transporter | null = null;

export const mailer = {
  /** "smtp" when SMTP_HOST is set; otherwise mail only lands in the in-app Mailbox. */
  mode(): "smtp" | "mock" {
    return process.env.SMTP_HOST ? "smtp" : "mock";
  },
  /** Records the email in the in-app Mailbox (always). Call inside a transaction. */
  send(db: DB, to: string, subject: string, body: string) {
    db.mail.push({ id: newId(), ts: now(), to: to.toLowerCase(), subject, body });
  },
  /** Also sends the email to the real inbox when SMTP is configured. No-op in mock mode. */
  async deliver(to: string, subject: string, body: string): Promise<void> {
    if (mailer.mode() === "mock") return;
    smtpTransport ??= createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT ?? 587),
      secure: process.env.SMTP_SECURE === "true", // true for port 465
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? "" } : undefined,
    });
    await smtpTransport.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject, text: body });
  },
};

// ---------- Ticketing: Jira Cloud REST v3 (real) or built-in mock ----------
const JIRA_PRIORITY: Record<Ticket["priority"], string> = { P1: "Highest", P2: "High", P3: "Medium", P4: "Low" };

export const jira = {
  mode(): "real" | "mock" {
    return process.env.JIRA_MODE === "real" && process.env.JIRA_BASE_URL && process.env.JIRA_API_TOKEN ? "real" : "mock";
  },
  /** Returns the external issue key (e.g. HELP-123). */
  async createIssue(t: Pick<Ticket, "title" | "description" | "priority" | "category">, db?: DB): Promise<string> {
    if (jira.mode() === "mock") {
      const key = (d: DB) => {
        d.seq.jira += 1;
        return `HELP-${d.seq.jira}`;
      };
      return db ? key(db) : tx(key);
    }
    const auth = Buffer.from(`${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`).toString("base64");
    const res = await fetch(`${process.env.JIRA_BASE_URL}/rest/api/3/issue`, {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        fields: {
          project: { key: process.env.JIRA_PROJECT_KEY ?? "HELP" },
          issuetype: { name: process.env.JIRA_ISSUE_TYPE ?? "Task" },
          summary: t.title.slice(0, 250),
          priority: { name: JIRA_PRIORITY[t.priority] },
          labels: ["ai-has", t.category],
          description: {
            type: "doc",
            version: 1,
            content: [{ type: "paragraph", content: [{ type: "text", text: t.description.slice(0, 30000) || "-" }] }],
          },
        },
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (res.status >= 500 || res.status === 429) throw new TransientError(`Jira ${res.status}`);
    if (!res.ok) throw new Error(`Jira ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return ((await res.json()) as { key: string }).key;
  },
};

// ---------- Retry with exponential backoff ----------
export async function withRetry<T>(fn: () => Promise<T> | T, attempts = 3, baseMs = 200): Promise<{ value: T; attempts: number }> {
  let lastErr: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      return { value: await fn(), attempts: i };
    } catch (err) {
      lastErr = err;
      if (!(err instanceof TransientError) || i === attempts) break;
      await new Promise((r) => setTimeout(r, baseMs * 2 ** (i - 1)));
    }
  }
  throw Object.assign(lastErr instanceof Error ? lastErr : new Error(String(lastErr)), { attempts });
}

// ---------- Outgoing webhooks (HMAC-signed, retried, logged) ----------
export function signPayload(secret: string, body: string) {
  return createHmac("sha256", secret).update(body).digest("hex");
}

async function deliver(endpoint: { id: string; url: string; secret: string }, event: string, body: string) {
  let attempts = 0;
  let lastCode: number | undefined;
  let lastErr: string | undefined;
  for (attempts = 1; attempts <= 3; attempts++) {
    try {
      const res = await fetch(endpoint.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-AIHAS-Event": event,
          "X-AIHAS-Signature": `sha256=${signPayload(endpoint.secret, body)}`,
        },
        body,
        signal: AbortSignal.timeout(5000),
      });
      lastCode = res.status;
      if (res.ok) break;
      lastErr = `HTTP ${res.status}`;
    } catch (err) {
      lastErr = (err as Error).message;
    }
    if (attempts < 3) await new Promise((r) => setTimeout(r, 300 * 2 ** (attempts - 1)));
  }
  const ok = lastCode !== undefined && lastCode >= 200 && lastCode < 300;
  tx((db) =>
    db.webhookDeliveries.push({
      id: newId(),
      ts: now(),
      endpointId: endpoint.id,
      event,
      status: ok ? "delivered" : "failed",
      attempts: Math.min(attempts, 3),
      responseCode: lastCode,
      error: ok ? undefined : lastErr,
    }),
  );
  return ok;
}

/** Fire an event to every subscribed endpoint (+ AUTOMATION_WEBHOOK_URL). Never blocks the caller. */
export function emit(event: WebhookEvent, payload: unknown) {
  const endpoints = read((db) => db.webhooks.filter((w) => w.active && w.events.includes(event)));
  if (process.env.AUTOMATION_WEBHOOK_URL) {
    endpoints.push({
      id: "env",
      url: process.env.AUTOMATION_WEBHOOK_URL,
      secret: process.env.WEBHOOK_SECRET ?? "",
      events: [event],
      active: true,
      createdAt: now(),
    });
  }
  if (!endpoints.length) return;
  const body = JSON.stringify({ id: newId(), event, occurredAt: now(), data: payload });
  for (const ep of endpoints) void deliver(ep, event, body);
}

export async function testWebhook(endpoint: { id: string; url: string; secret: string }) {
  const body = JSON.stringify({ id: newId(), event: "webhook.test", occurredAt: now(), data: { message: "Hello from AI-HAS" } });
  return deliver(endpoint, "webhook.test", body);
}

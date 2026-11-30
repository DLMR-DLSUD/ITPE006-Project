import { handler, HttpError, jsonBody, rateLimit } from "@/lib/auth";
import { hashResetToken } from "@/lib/integrations";
import { hashPassword, passwordPolicyError } from "@/lib/password";
import { audit, now, read, tx } from "@/lib/store";
import { q, str } from "@/lib/http";
import type { DB } from "@/lib/store";

/** Finds the account a reset link belongs to, or explains why the link can't be used. */
function findByToken(db: DB, token: string) {
  const hash = hashResetToken(token);
  const acct = Object.values(db.directory).find((d) => d.resetTokenHash === hash);
  if (!acct) throw new HttpError(400, "invalid_token", "This reset link is invalid or has already been used. Ask the assistant for a new one.");
  if (!acct.resetExpiresAt || Date.parse(acct.resetExpiresAt) < Date.now()) {
    throw new HttpError(400, "token_expired", "This reset link has expired. Ask the assistant for a new one.");
  }
  const user = Object.values(db.users).find((u) => u.email === acct.email && !u.disabled);
  if (!user) throw new HttpError(400, "invalid_token", "This reset link is invalid or has already been used.");
  return { acct, user };
}

/** GET ?token= : checks a reset link before showing the form. */
export const GET = handler(async (req) => {
  rateLimit(`reset-check:${req.headers.get("x-forwarded-for") ?? "local"}`, 20);
  const { acct } = read((db) => findByToken(db, q(req, "token")));
  return Response.json({ email: acct.email, expiresAt: acct.resetExpiresAt });
});

/** POST {token, password}: sets the new password from a one-time reset link (sent by the assistant). */
export const POST = handler(async (req) => {
  rateLimit(`reset:${req.headers.get("x-forwarded-for") ?? "local"}`, 10);
  const body = await jsonBody(req);
  const token = str(body.token, "token", { max: 200 });
  const password = str(body.password, "password", { max: 200 });
  const policy = passwordPolicyError(password);
  if (policy) throw new HttpError(422, "validation_error", policy, { field: "password" });

  const email = tx((db) => {
    const { acct, user } = findByToken(db, token);
    user.passwordHash = hashPassword(password);
    user.updatedAt = now();
    delete acct.resetTokenHash; // one-time
    delete acct.resetExpiresAt;
    acct.mustChangePassword = false;
    acct.locked = false;
    acct.failedAttempts = 0;
    acct.passwordChangedAt = now();
    audit(db, { id: user.id, email: user.email }, "auth.password_reset", user.id);
    return user.email;
  });
  return Response.json({ ok: true, email });
});

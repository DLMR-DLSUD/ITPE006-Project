import { handler, HttpError, jsonBody, rateLimit, sessionCookies } from "@/lib/auth";
import { checkOtp } from "@/lib/otp";
import { hashPassword, passwordPolicyError } from "@/lib/password";
import { audit, newId, now, publicUser, tx } from "@/lib/store";
import { str } from "@/lib/http";

/**
 * Step 2 of self-registration: needs the emailed code from POST /auth/register/otp.
 * Creates EMPLOYEE accounts only; roles are changed by admins.
 */
export const POST = handler(async (req) => {
  if (process.env.ALLOW_REGISTRATION === "false") throw new HttpError(403, "forbidden", "Registration is disabled.");
  rateLimit(`register:${req.headers.get("x-forwarded-for") ?? "local"}`, 5);
  const body = await jsonBody(req);
  const email = str(body.email, "email", { max: 200 }).toLowerCase();
  const name = str(body.name, "name", { max: 100 });
  const password = str(body.password, "password", { max: 200 });
  const code = str(body.code, "code", { max: 20 }).replace(/\s/g, "");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(422, "validation_error", "Enter a valid email.", { field: "email" });
  const policy = passwordPolicyError(password);
  if (policy) throw new HttpError(422, "validation_error", policy, { field: "password" });
  const department = str(body.department ?? "General", "department", { max: 60 });

  const result = tx((db) => {
    if (Object.values(db.users).some((u) => u.email === email)) throw new HttpError(409, "conflict", "An account with this email already exists.");
    const check = checkOtp(db, email, code);
    if (!check.ok) return check; // returned, not thrown, so the failed attempt is saved
    const id = newId();
    db.users[id] = { id, email, name, role: "employee", department, passwordHash: hashPassword(password), createdAt: now(), updatedAt: now() };
    db.directory[email] = { email, locked: false, failedAttempts: 0, passwordChangedAt: now(), mustChangePassword: false };
    audit(db, { id, email }, "auth.registered", undefined, "email verified");
    return { ok: true as const, user: db.users[id] };
  });
  if (!result.ok) throw result.error;

  const headers = new Headers({ "Content-Type": "application/json" });
  for (const c of sessionCookies(result.user)) headers.append("Set-Cookie", c);
  return new Response(JSON.stringify({ user: publicUser(result.user) }), { status: 201, headers });
});

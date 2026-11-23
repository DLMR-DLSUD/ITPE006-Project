import { handler, HttpError, jsonBody, rateLimit, sessionCookies } from "@/lib/auth";
import { hashPassword, passwordPolicyError } from "@/lib/password";
import { audit, newId, now, publicUser, tx } from "@/lib/store";
import { str } from "@/lib/http";

/** Self-registration creates EMPLOYEE accounts only; roles are changed by admins. */
export const POST = handler(async (req) => {
  if (process.env.ALLOW_REGISTRATION === "false") throw new HttpError(403, "forbidden", "Registration is disabled.");
  rateLimit(`register:${req.headers.get("x-forwarded-for") ?? "local"}`, 5);
  const body = await jsonBody(req);
  const email = str(body.email, "email", { max: 200 }).toLowerCase();
  const name = str(body.name, "name", { max: 100 });
  const password = str(body.password, "password", { max: 200 });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(422, "validation_error", "Enter a valid email.", { field: "email" });
  const policy = passwordPolicyError(password);
  if (policy) throw new HttpError(422, "validation_error", policy, { field: "password" });

  const user = tx((db) => {
    if (Object.values(db.users).some((u) => u.email === email)) throw new HttpError(409, "conflict", "An account with this email already exists.");
    const id = newId();
    db.users[id] = { id, email, name, role: "employee", department: str(body.department ?? "General", "department", { max: 60 }), passwordHash: hashPassword(password), createdAt: now(), updatedAt: now() };
    db.directory[email] = { email, locked: false, failedAttempts: 0, passwordChangedAt: now(), mustChangePassword: false };
    audit(db, { id, email }, "auth.registered");
    return db.users[id];
  });
  const headers = new Headers({ "Content-Type": "application/json" });
  for (const c of sessionCookies(user)) headers.append("Set-Cookie", c);
  return new Response(JSON.stringify({ user: publicUser(user) }), { status: 201, headers });
});

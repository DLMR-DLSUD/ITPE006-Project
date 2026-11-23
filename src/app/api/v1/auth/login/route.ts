import { handler, HttpError, jsonBody, rateLimit, sessionCookies } from "@/lib/auth";
import { verifyPassword } from "@/lib/password";
import { audit, publicUser, read, tx } from "@/lib/store";
import { str } from "@/lib/http";

export const POST = handler(async (req) => {
  const body = await jsonBody(req);
  const email = str(body.email, "email", { max: 200 }).toLowerCase();
  const password = str(body.password, "password", { max: 200 });
  rateLimit(`login:${email}`, 10);

  const user = read((db) => Object.values(db.users).find((u) => u.email === email));
  const ok = user && !user.disabled && verifyPassword(password, user.passwordHash);
  tx((db) => audit(db, user ? { id: user.id, email } : { id: "unknown", email }, ok ? "auth.login" : "auth.login_failed"));
  if (!ok) throw new HttpError(401, "invalid_credentials", "Incorrect email or password.");

  const headers = new Headers({ "Content-Type": "application/json" });
  for (const c of sessionCookies(user)) headers.append("Set-Cookie", c);
  return new Response(JSON.stringify({ user: publicUser(user) }), { headers });
});

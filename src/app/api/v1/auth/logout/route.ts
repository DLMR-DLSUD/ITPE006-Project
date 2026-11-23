import { clearCookies, getUser, handler } from "@/lib/auth";
import { audit, tx } from "@/lib/store";

export const POST = handler(async (req) => {
  const user = getUser(req);
  if (user) tx((db) => audit(db, user, "auth.logout"));
  const headers = new Headers({ "Content-Type": "application/json" });
  for (const c of clearCookies()) headers.append("Set-Cookie", c);
  return new Response(JSON.stringify({ ok: true }), { headers });
});

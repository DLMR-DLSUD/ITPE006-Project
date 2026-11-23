import { getUserFromRefresh, handler, HttpError, sessionCookies } from "@/lib/auth";
import { publicUser } from "@/lib/store";

/** Exchange the refresh token cookie for a new access + refresh token pair (rotation). */
export const POST = handler(async (req) => {
  const user = getUserFromRefresh(req);
  if (!user) throw new HttpError(401, "unauthenticated", "Session expired. Please sign in again.");
  const headers = new Headers({ "Content-Type": "application/json" });
  for (const c of sessionCookies(user)) headers.append("Set-Cookie", c);
  return new Response(JSON.stringify({ user: publicUser(user) }), { headers });
});

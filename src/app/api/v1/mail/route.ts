import { handler, requireRole } from "@/lib/auth";
import { paginate, q } from "@/lib/http";
import { read } from "@/lib/store";

/** Mock mailbox (MailHog stand-in): your own emails; admins can view all with ?scope=all. */
export const GET = handler(async (req) => {
  const user = requireRole(req);
  const all = user.role === "admin" && q(req, "scope") === "all";
  const items = read((db) => [...db.mail].reverse().filter((m) => all || m.to === user.email));
  return Response.json(paginate(items, req));
});

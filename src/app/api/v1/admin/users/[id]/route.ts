import { handler, HttpError, jsonBody, requireRole } from "@/lib/auth";
import { oneOf } from "@/lib/http";
import { audit, now, publicUser, tx } from "@/lib/store";

/** PATCH { role?, disabled? } – admins cannot demote or disable themselves (lock-out protection). */
export const PATCH = handler(async (req, ctx: RouteContext<"/api/v1/admin/users/[id]">) => {
  const admin = requireRole(req, "admin");
  const { id } = await ctx.params;
  const body = await jsonBody(req);
  const user = tx((db) => {
    const u = db.users[id];
    if (!u) throw new HttpError(404, "not_found", "User not found.");
    if (body.role !== undefined) {
      const role = oneOf(body.role, ["employee", "agent", "admin"] as const, "role");
      if (u.id === admin.id && role !== "admin") throw new HttpError(409, "conflict", "You can't remove your own admin role.");
      if (role !== u.role) audit(db, admin, "user.role_changed", u.email, `${u.role} → ${role}`);
      u.role = role;
    }
    if (typeof body.disabled === "boolean") {
      if (u.id === admin.id) throw new HttpError(409, "conflict", "You can't disable your own account.");
      u.disabled = body.disabled;
      audit(db, admin, body.disabled ? "user.disabled" : "user.enabled", u.email);
    }
    if (body.unlock === true && db.directory[u.email]) {
      db.directory[u.email].locked = false;
      db.directory[u.email].failedAttempts = 0;
      audit(db, admin, "user.unlocked", u.email);
    }
    u.updatedAt = now();
    return u;
  });
  return Response.json({ user: publicUser(user) });
});

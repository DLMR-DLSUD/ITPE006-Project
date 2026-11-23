import { handler, HttpError, jsonBody, requireRole } from "@/lib/auth";
import { oneOf, paginate, str } from "@/lib/http";
import { hashPassword, passwordPolicyError } from "@/lib/password";
import { audit, newId, now, publicUser, read, tx } from "@/lib/store";

export const GET = handler(async (req) => {
  requireRole(req, "admin");
  const items = read((db) =>
    Object.values(db.users)
      .sort((a, b) => a.email.localeCompare(b.email))
      .map((u) => ({ ...publicUser(u), locked: db.directory[u.email]?.locked ?? false })),
  );
  return Response.json(paginate(items, req));
});

export const POST = handler(async (req) => {
  const admin = requireRole(req, "admin");
  const body = await jsonBody(req);
  const email = str(body.email, "email", { max: 200 }).toLowerCase();
  const name = str(body.name, "name", { max: 100 });
  const role = oneOf(body.role ?? "employee", ["employee", "agent", "admin"] as const, "role");
  const password = str(body.password, "password", { max: 200 });
  const policy = passwordPolicyError(password);
  if (policy) throw new HttpError(422, "validation_error", policy, { field: "password" });
  const user = tx((db) => {
    if (Object.values(db.users).some((u) => u.email === email)) throw new HttpError(409, "conflict", "Email already exists.");
    const id = newId();
    db.users[id] = {
      id,
      email,
      name,
      role,
      department: typeof body.department === "string" ? body.department.slice(0, 60) : "General",
      passwordHash: hashPassword(password),
      createdAt: now(),
      updatedAt: now(),
    };
    db.directory[email] = { email, locked: false, failedAttempts: 0, passwordChangedAt: now(), mustChangePassword: true };
    audit(db, admin, "user.created", email, role);
    return db.users[id];
  });
  return Response.json({ user: publicUser(user) }, { status: 201 });
});

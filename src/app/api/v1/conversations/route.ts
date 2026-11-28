import { handler, isStaff, requireRole } from "@/lib/auth";
import { deleteFromHistory } from "@/lib/conversations";
import { paginate, q } from "@/lib/http";
import { read } from "@/lib/store";

/** GET /api/v1/conversations  – own conversations (staff: ?scope=all) */
export const GET = handler(async (req) => {
  const user = requireRole(req);
  const all = q(req, "scope") === "all" && isStaff(user);
  const items = read((db) =>
    Object.values(db.conversations)
      .filter((c) => all || (c.userId === user.id && !c.deletedByUserAt))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((c) => ({
        id: c.id,
        title: c.title,
        status: c.status,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        priority: c.classification?.priority,
        lastMessage: c.messages.at(-1)?.content.slice(0, 100) ?? "",
      })),
  );
  return Response.json(paginate(items, req));
});

/** DELETE /api/v1/conversations – clear the user's own chat history (chats with an agent are kept) */
export const DELETE = handler(async (req) => {
  const user = requireRole(req);
  return Response.json(deleteFromHistory(user, "all"));
});

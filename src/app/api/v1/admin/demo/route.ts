import { handler, jsonBody, requireRole } from "@/lib/auth";
import { oneOf } from "@/lib/http";
import { audit, resetStore, tx } from "@/lib/store";
import { generateSynthetic } from "@/lib/synthetic";
import { invalidateIndex } from "@/lib/kb";

/** POST { op: "reset" | "synthetic", count? } – demo data management (admin only). */
export const POST = handler(async (req) => {
  const admin = requireRole(req, "admin");
  const body = await jsonBody(req);
  const op = oneOf(body.op, ["reset", "synthetic"] as const, "op");
  if (op === "reset") {
    resetStore();
    invalidateIndex();
    tx((db) => audit(db, admin, "demo.reset"));
    return Response.json({ ok: true });
  }
  const count = typeof body.count === "number" ? Math.min(500, Math.max(1, Math.round(body.count))) : 80;
  const n = generateSynthetic(count, 14, Date.now() % 100000);
  tx((db) => audit(db, admin, "demo.synthetic_generated", undefined, String(n)));
  return Response.json({ generated: n });
});

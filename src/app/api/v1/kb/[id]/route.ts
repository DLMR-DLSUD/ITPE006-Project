import { handler, HttpError, requireRole } from "@/lib/auth";
import { deleteDocument, reindexDocument } from "@/lib/ingest";
import { loadChunks } from "@/lib/kb";

/** GET – chunks of a document. POST – re-index. DELETE – remove document and its vectors. Admin only. */
export const GET = handler(async (req, ctx: RouteContext<"/api/v1/kb/[id]">) => {
  requireRole(req, "admin");
  const { id } = await ctx.params;
  const chunks = loadChunks().filter((c) => c.docId === id);
  if (!chunks.length) throw new HttpError(404, "not_found", "No indexed chunks for this document.");
  return Response.json({ items: chunks.map(({ tokens: _t, ...c }) => (void _t, c)) });
});

export const POST = handler(async (req, ctx: RouteContext<"/api/v1/kb/[id]">) => {
  const user = requireRole(req, "admin");
  const { id } = await ctx.params;
  reindexDocument(user, id);
  return Response.json({ ok: true }, { status: 202 });
});

export const DELETE = handler(async (req, ctx: RouteContext<"/api/v1/kb/[id]">) => {
  const user = requireRole(req, "admin");
  const { id } = await ctx.params;
  deleteDocument(user, id);
  return Response.json({ ok: true });
});

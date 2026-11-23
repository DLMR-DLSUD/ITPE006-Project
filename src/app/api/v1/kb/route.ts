import { handler, HttpError, requireRole } from "@/lib/auth";
import { listDocuments, restoreSeeds, uploadDocument } from "@/lib/ingest";

/** GET – list KB documents with ingestion status. POST (multipart) – upload a document. Admin only. */
export const GET = handler(async (req) => {
  requireRole(req, "admin");
  return Response.json({ items: listDocuments() });
});

export const POST = handler(async (req) => {
  const user = requireRole(req, "admin");
  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    // { op: "restore_seeds" }
    const body = await req.json().catch(() => ({}));
    if (body?.op === "restore_seeds") {
      restoreSeeds(user);
      return Response.json({ ok: true });
    }
    throw new HttpError(400, "bad_request", "Unknown operation.");
  }
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) throw new HttpError(422, "validation_error", "Attach a file in the 'file' field.", { field: "file" });
  const doc = await uploadDocument(user, file, {
    title: typeof form?.get("title") === "string" ? (form.get("title") as string) : undefined,
    category: typeof form?.get("category") === "string" ? (form.get("category") as string) : undefined,
  });
  return Response.json({ document: doc }, { status: 202 });
});

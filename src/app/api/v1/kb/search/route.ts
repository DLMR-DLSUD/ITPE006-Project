import { handler, HttpError, requireRole } from "@/lib/auth";
import { q } from "@/lib/http";
import { retrievalConfidence, retrieve } from "@/lib/kb";
import { read } from "@/lib/store";

/** Search test for admins: shows ranked chunks, scores and the confidence decision. */
export const GET = handler(async (req) => {
  requireRole(req, "admin");
  const query = q(req, "q").trim();
  if (!query) throw new HttpError(422, "validation_error", "q is required.");
  const settings = read((db) => db.settings);
  const started = Date.now();
  const hits = await retrieve(query, { k: settings.topK, rerank: settings.llmRerank });
  const confidence = retrievalConfidence(hits[0]);
  return Response.json({
    query,
    latencyMs: Date.now() - started,
    confidence,
    threshold: settings.confidenceThreshold,
    decision: confidence >= settings.confidenceThreshold ? "answer" : "no verified answer → offer ticket",
    hits: hits.map((h) => ({
      chunkId: h.chunk.id,
      title: h.chunk.title,
      section: h.chunk.section,
      score: Math.round(h.score * 1000) / 1000,
      bm25: Math.round(h.bm25 * 100) / 100,
      cosine: h.cosine === null ? null : Math.round(h.cosine * 1000) / 1000,
      coverage: Math.round(h.coverage * 100) / 100,
      text: h.chunk.text,
    })),
  });
});

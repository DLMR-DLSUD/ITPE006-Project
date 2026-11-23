import { handler, HttpError, jsonBody, requireRole } from "@/lib/auth";
import { audit, read, tx } from "@/lib/store";
import type { Settings } from "@/lib/types";
import { hasLLM, llmLabel, provider } from "@/lib/llm";

export const GET = handler(async (req) => {
  requireRole(req, "admin");
  return Response.json({ settings: read((db) => db.settings), llm: { enabled: hasLLM(), provider: provider(), model: llmLabel() } });
});

/** Guardrail & retrieval settings. */
export const PATCH = handler(async (req) => {
  const admin = requireRole(req, "admin");
  const body = await jsonBody<Partial<Settings>>(req);
  const settings = tx((db) => {
    const s = db.settings;
    const num = (v: unknown, min: number, max: number, field: string) => {
      if (typeof v !== "number" || Number.isNaN(v) || v < min || v > max) throw new HttpError(422, "validation_error", `${field} must be between ${min} and ${max}.`, { field });
      return v;
    };
    if (body.confidenceThreshold !== undefined) s.confidenceThreshold = num(body.confidenceThreshold, 0.05, 0.95, "confidenceThreshold");
    if (body.topK !== undefined) s.topK = Math.round(num(body.topK, 1, 10, "topK"));
    if (body.rateLimitPerMinute !== undefined) s.rateLimitPerMinute = Math.round(num(body.rateLimitPerMinute, 1, 1000, "rateLimitPerMinute"));
    for (const k of ["llmRerank", "llmInjectionCheck", "simulateDirectoryOutage"] as const) {
      if (typeof body[k] === "boolean") s[k] = body[k];
    }
    audit(db, admin, "settings.updated", undefined, JSON.stringify(body));
    return s;
  });
  return Response.json({ settings });
});

import { handler, requireRole } from "@/lib/auth";
import { diagnose } from "@/lib/llm";

/** GET /api/v1/admin/llm – provider connection check: available models + latency of the configured model(s). */
export const GET = handler(async (req) => {
  requireRole(req, "admin");
  const extra = (new URL(req.url).searchParams.get("models") ?? "").split(",").map((m) => m.trim()).filter((m) => /^[\w.-]{1,60}$/.test(m));
  return Response.json(await diagnose(extra));
});

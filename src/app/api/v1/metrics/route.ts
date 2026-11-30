import { timingSafeEqual } from "node:crypto";
import { handler, requireRole } from "@/lib/auth";
import { read } from "@/lib/store";
import { percentile } from "@/lib/metrics";

/** True when the request carries `Authorization: Bearer <METRICS_TOKEN>` (constant-time compare). */
function hasScrapeToken(req: Request): boolean {
  const expected = process.env.METRICS_TOKEN;
  if (!expected) return false;
  const given = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
  return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

/**
 * Prometheus text exposition of core counters.
 * Access: an admin session, or a scraper sending `Authorization: Bearer $METRICS_TOKEN`.
 */
export const GET = handler(async (req) => {
  if (!hasScrapeToken(req)) requireRole(req, "admin");
  const m = read((db) => {
    const convs = Object.values(db.conversations);
    const lat = db.traces.slice(-1000).map((t) => t.latencyMs / 1000);
    return {
      conversations: convs.length,
      aiResolved: convs.filter((c) => c.resolvedBy === "ai").length,
      escalated: convs.filter((c) => c.escalatedAt).length,
      turns: db.traces.length,
      tokens: db.traces.reduce((s, t) => s + t.promptTokens + t.completionTokens, 0),
      toolOk: db.actionLogs.filter((l) => l.success).length,
      toolFail: db.actionLogs.filter((l) => !l.success).length,
      injections: db.guardrailEvents.filter((g) => g.type === "injection_blocked").length,
      pii: db.guardrailEvents.filter((g) => g.type === "pii_redacted").length,
      p50: percentile(lat, 50),
      p95: percentile(lat, 95),
    };
  });
  const lines = [
    "# TYPE aihas_conversations_total counter",
    `aihas_conversations_total ${m.conversations}`,
    "# TYPE aihas_conversations_resolved_by_ai_total counter",
    `aihas_conversations_resolved_by_ai_total ${m.aiResolved}`,
    "# TYPE aihas_conversations_escalated_total counter",
    `aihas_conversations_escalated_total ${m.escalated}`,
    "# TYPE aihas_turns_total counter",
    `aihas_turns_total ${m.turns}`,
    "# TYPE aihas_llm_tokens_total counter",
    `aihas_llm_tokens_total ${m.tokens}`,
    "# TYPE aihas_tool_calls_total counter",
    `aihas_tool_calls_total{result="success"} ${m.toolOk}`,
    `aihas_tool_calls_total{result="failure"} ${m.toolFail}`,
    "# TYPE aihas_guardrail_events_total counter",
    `aihas_guardrail_events_total{type="injection_blocked"} ${m.injections}`,
    `aihas_guardrail_events_total{type="pii_redacted"} ${m.pii}`,
    "# TYPE aihas_response_latency_seconds summary",
    `aihas_response_latency_seconds{quantile="0.5"} ${m.p50}`,
    `aihas_response_latency_seconds{quantile="0.95"} ${m.p95}`,
  ];
  return new Response(lines.join("\n") + "\n", { headers: { "Content-Type": "text/plain; version=0.0.4" } });
});

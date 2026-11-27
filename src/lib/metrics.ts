import { read } from "./store";
import { loadChunks } from "./kb";
import { hasLLM, llmLabel } from "./llm";

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const minutes = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 60000;

export function percentile(values: number[], p: number) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}

const day = (iso: string) => iso.slice(0, 10);

export function getAnalytics(fromIso: string, toIso: string) {
  return read((db) => {
    const inRange = (ts: string) => ts >= fromIso && ts <= toIso;
    const convs = Object.values(db.conversations).filter((c) => inRange(c.createdAt));
    const traces = db.traces.filter((t) => inRange(t.ts));
    const tickets = db.tickets.filter((t) => inRange(t.createdAt));
    const logs = db.actionLogs.filter((l) => inRange(l.ts));
    const guards = db.guardrailEvents.filter((g) => inRange(g.ts));

    const total = convs.length;
    const aiResolved = convs.filter((c) => c.resolvedBy === "ai");
    const humanResolved = convs.filter((c) => c.resolvedBy === "human");
    const escalated = convs.filter((c) => c.escalatedAt);

    // feedback
    let up = 0;
    let down = 0;
    for (const c of convs) for (const m of c.messages) {
        if (m.feedback?.rating === "up") up++;
        else if (m.feedback?.rating === "down") down++;
      }

    // days axis
    const days: string[] = [];
    for (let d = new Date(fromIso); d <= new Date(toIso); d.setUTCDate(d.getUTCDate() + 1)) days.push(day(d.toISOString()));
    const byDay = days.map((d) => {
      const tr = traces.filter((t) => day(t.ts) === d);
      return {
        day: d,
        conversations: convs.filter((c) => day(c.createdAt) === d).length,
        aiResolved: aiResolved.filter((c) => day(c.createdAt) === d).length,
        humanResolved: humanResolved.filter((c) => day(c.createdAt) === d).length,
        tickets: tickets.filter((t) => day(t.createdAt) === d).length,
        tokens: tr.reduce((s, t) => s + t.promptTokens + t.completionTokens, 0),
        costUsd: Math.round(tr.reduce((s, t) => s + t.costUsd, 0) * 10000) / 10000,
      };
    });

    const count = <T>(xs: T[], key: (x: T) => string) => {
      const m = new Map<string, number>();
      for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
      return [...m.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
    };

    const lat = traces.map((t) => t.latencyMs);
    const cites = new Map<string, number>();
    for (const t of traces) for (const id of t.cited) cites.set(id, (cites.get(id) ?? 0) + 1);
    const chunkById = new Map(loadChunks().map((c) => [c.id, c]));

    const threshold = db.settings.confidenceThreshold;
    const gapMap = new Map<string, { query: string; count: number; confidence: number; lastAt: string }>();
    for (const t of traces) {
      if (t.outcome === "blocked" || t.intent === "small_talk") continue;
      if (t.confidence >= threshold && t.outcome !== "clarify") continue;
      const key = t.query.toLowerCase().slice(0, 80);
      const g = gapMap.get(key) ?? { query: t.query, count: 0, confidence: t.confidence, lastAt: t.ts };
      g.count++;
      g.lastAt = t.ts > g.lastAt ? t.ts : g.lastAt;
      gapMap.set(key, g);
    }

    const toolStats = count(logs, (l) => l.tool).map((x) => {
      const ls = logs.filter((l) => l.tool === x.label);
      return { tool: x.label, calls: x.value, successRate: pct(ls.filter((l) => l.success).length, ls.length), avgMs: Math.round(avg(ls.map((l) => l.latencyMs))) };
    });

    // RAG quality proxies: share of answers grounded in cited KB chunks, and mean retrieval confidence of those answers
    const answers = traces.filter((t) => t.outcome === "answered");
    const ragQuality = {
      answers: answers.length,
      groundedRate: pct(answers.filter((t) => t.cited.length > 0).length, answers.length),
      relevance: Math.round(avg(answers.map((t) => t.confidence)) * 1000) / 10,
    };

    const resolvedTickets = tickets.filter((t) => t.resolvedAt && (t.status === "resolved" || t.status === "closed"));

    return {
      range: { from: fromIso, to: toIso },
      mode: hasLLM() ? "llm" : "local",
      model: llmLabel(),
      kpis: {
        conversations: total,
        deflectionRate: pct(aiResolved.length, total),
        aiResolved: aiResolved.length,
        escalationRate: pct(escalated.length, total),
        escalated: escalated.length,
        humanResolved: humanResolved.length,
        mttrAiMin: Math.round(avg(aiResolved.map((c) => minutes(c.createdAt, c.resolvedAt!))) * 10) / 10,
        mttrHumanMin: Math.round(avg(humanResolved.map((c) => minutes(c.createdAt, c.resolvedAt!))) * 10) / 10,
        mttrTicketsMin: Math.round(avg(resolvedTickets.map((t) => minutes(t.createdAt, t.resolvedAt!))) * 10) / 10,
        p50LatencyMs: percentile(lat, 50),
        p95LatencyMs: percentile(lat, 95),
        avgRetrievalMs: Math.round(avg(traces.map((t) => t.retrievalMs))),
        avgLlmMs: Math.round(avg(traces.filter((t) => t.mode === "llm").map((t) => t.llmMs))),
        tokens: traces.reduce((s, t) => s + t.promptTokens + t.completionTokens, 0),
        costUsd: Math.round(traces.reduce((s, t) => s + t.costUsd, 0) * 10000) / 10000,
        satisfaction: pct(up, up + down),
        feedbackCount: up + down,
        toolSuccessRate: pct(logs.filter((l) => l.success).length, logs.length),
        toolCalls: logs.length,
        injectionBlocked: guards.filter((g) => g.type === "injection_blocked").length,
        piiRedacted: guards.filter((g) => g.type === "pii_redacted").length,
        avgConfidence: Math.round(avg(traces.map((t) => t.confidence)) * 100) / 100,
        turns: traces.length,
      },
      byDay,
      ragQuality,
      ticketsByCategory: count(tickets, (t) => t.category),
      ticketsByPriority: ["P1", "P2", "P3", "P4"].map((p) => ({ label: p, value: tickets.filter((t) => t.priority === p).length })),
      outcomes: count(traces, (t) => t.outcome),
      intents: count(traces, (t) => t.intent),
      guardrails: count(guards, (g) => g.type),
      toolStats,
      topSources: [...cites.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([id, n]) => {
          const c = chunkById.get(id);
          return { label: c ? `${c.title.replace(/ SOP$/, "")} › ${c.section}` : id, value: n };
        }),
      knowledgeGaps: [...gapMap.values()].sort((a, b) => b.count - a.count || b.lastAt.localeCompare(a.lastAt)).slice(0, 10),
      recentGuardrailEvents: guards.slice(-15).reverse(),
    };
  });
}

"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Badge, cx, ErrorNote, Icon, inputCls, PageHeader, Spinner, timeAgo } from "../ui";
import { BarChart, BarList, ChartCard, Gauge, Kpi, Legend, LineChart, StackedBars, Tile } from "./charts";

interface Analytics {
  mode: "llm" | "local";
  model: string;
  kpis: Record<string, number>;
  byDay: { day: string; conversations: number; tickets: number; aiResolved: number; humanResolved: number; tokens: number; costUsd: number }[];
  ragQuality: { answers: number; groundedRate: number; relevance: number };
  ticketsByCategory: { label: string; value: number }[];
  ticketsByPriority: { label: string; value: number }[];
  outcomes: { label: string; value: number }[];
  intents: { label: string; value: number }[];
  guardrails: { label: string; value: number }[];
  toolStats: { tool: string; calls: number; successRate: number; avgMs: number }[];
  topSources: { label: string; value: number }[];
  knowledgeGaps: { query: string; count: number; confidence: number; lastAt: string }[];
  recentGuardrailEvents: { id: string; ts: string; type: string; detail: string }[];
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const daysAgo = (n: number) => iso(new Date(Date.now() - n * 86400000));
const mins = (m: number) => (m >= 60 ? `${(m / 60).toFixed(1)} h` : `${m} min`);
const PRESETS = [7, 14, 30, 90];

const S1 = "var(--series-1)";
const S2 = "var(--series-2)";

const GUARD_LABEL: Record<string, string> = {
  injection_blocked: "Prompt injection blocked",
  pii_redacted: "PII redacted",
  doc_quarantined: "Document quarantined",
  output_flag: "Output flagged",
  rate_limited: "Rate limited",
};

export function AnalyticsTab() {
  const [to, setTo] = useState(() => iso(new Date()));
  const [from, setFrom] = useState(() => daysAgo(13));
  const [preset, setPreset] = useState<number | "custom">(14);
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(
    () =>
      api<Analytics>(`/api/v1/analytics?from=${from}&to=${to}`).then(
        (r) => {
          setData(r);
          setError("");
        },
        (e) => setError(e.message),
      ),
    [from, to],
  );
  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, 10000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);

  const choose = (days: number) => {
    setPreset(days);
    setTo(iso(new Date()));
    setFrom(daysAgo(days - 1));
  };

  const days = data?.byDay.map((d) => d.day) ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="Dashboard" subtitle="Helpdesk performance, AI quality and guardrails.">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-full border border-border bg-panel p-1" role="group" aria-label="Date range">
            {PRESETS.map((d) => (
              <button
                key={d}
                onClick={() => choose(d)}
                aria-pressed={preset === d}
                className={cx("h-8 rounded-full px-3.5 text-sm transition-colors", preset === d ? "bg-surface font-medium text-salmon-ink shadow-soft" : "text-muted hover:text-foreground")}
              >
                {d}d
              </button>
            ))}
            <button
              onClick={() => setPreset("custom")}
              aria-pressed={preset === "custom"}
              className={cx("inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-sm transition-colors", preset === "custom" ? "bg-surface font-medium text-salmon-ink shadow-soft" : "text-muted hover:text-foreground")}
            >
              <Icon name="calendar" size={15} /> Custom
            </button>
          </div>
          {preset === "custom" && (
            <div className="flex items-center gap-1.5">
              <input aria-label="From date" type="date" className={cx(inputCls, "h-9 w-auto rounded-full py-1")} value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
              <span className="text-muted">–</span>
              <input aria-label="To date" type="date" className={cx(inputCls, "h-9 w-auto rounded-full py-1")} value={to} min={from} onChange={(e) => setTo(e.target.value)} />
            </div>
          )}
        </div>
      </PageHeader>

      {error && <ErrorNote error={error} onRetry={load} />}
      {!data ? (
        <Spinner />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <Kpi icon="trending" label="Tickets deflected by AI" value={`${data.kpis.deflectionRate}%`} sub={`${data.kpis.aiResolved} of ${data.kpis.conversations} conversations`} />
            <Kpi icon="clock" label="Mean time to resolution" value={mins(data.kpis.mttrAiMin)} sub={`AI · human ${mins(data.kpis.mttrHumanMin)} · tickets ${mins(data.kpis.mttrTicketsMin)}`} />
            <Kpi icon="zap" label="Avg response latency" value={`${data.kpis.p50LatencyMs} ms`} sub={`p95 ${data.kpis.p95LatencyMs} ms · retrieval ${data.kpis.avgRetrievalMs} ms`} />
            <Kpi icon="headset" label="Escalation rate" value={`${data.kpis.escalationRate}%`} sub={`${data.kpis.escalated} handed to agents`} />
            <Kpi icon="smile" label="CSAT" value={data.kpis.feedbackCount ? `${data.kpis.satisfaction}%` : "—"} sub={`${data.kpis.feedbackCount} ratings`} />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Badge tone={data.mode === "llm" ? "good" : "accent"} dot>
              {data.mode === "llm" ? `${data.model} + embeddings` : "Local mode (no API key)"}
            </Badge>
            <span className="text-xs text-muted">Refreshes every 10 s</span>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <ChartCard title="Ticket volume over time" subtitle="Conversations started and tickets created per day" action={<Legend series={[{ name: "Conversations", color: S1 }, { name: "Tickets", color: S2 }]} />}>
              <LineChart
                label="Ticket volume over time"
                x={days}
                series={[
                  { name: "Conversations", color: S1, values: data.byDay.map((d) => d.conversations) },
                  { name: "Tickets", color: S2, values: data.byDay.map((d) => d.tickets) },
                ]}
              />
            </ChartCard>
            <ChartCard title="Resolved by AI vs human" subtitle="Resolved conversations by start day" action={<Legend series={[{ name: "AI", color: S1 }, { name: "Human", color: S2 }]} />}>
              <StackedBars
                label="Resolved by AI vs human"
                x={days}
                series={[
                  { name: "AI", color: S1, values: data.byDay.map((d) => d.aiResolved) },
                  { name: "Human", color: S2, values: data.byDay.map((d) => d.humanResolved) },
                ]}
              />
            </ChartCard>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <ChartCard title="Top intents" subtitle="Classified intent per assistant turn" className="lg:col-span-2">
              <BarList rows={data.intents} limit={8} empty="No turns in this range." />
            </ChartCard>
            <ChartCard title="RAG quality" subtitle={`Across ${data.ragQuality.answers} grounded-answer turns`}>
              <div className="grid grid-cols-2 gap-2 pt-2">
                <Gauge value={data.ragQuality.answers ? data.ragQuality.groundedRate : null} label="Faithfulness" sub="Answers citing KB sources" />
                <Gauge value={data.ragQuality.answers ? data.ragQuality.relevance : null} label="Relevance" sub="Mean retrieval confidence" />
              </div>
              <p className="mt-4 text-xs text-muted">Live proxies. LLM-judged scores are in the evaluation report.</p>
            </ChartCard>
          </div>

          <ChartCard title="Guardrail log" subtitle={`${data.kpis.injectionBlocked} prompt-injection attempts blocked · ${data.kpis.piiRedacted} PII redactions in range`}>
            {data.recentGuardrailEvents.length === 0 ? (
              <p className="py-4 text-sm text-muted">No guardrail events in this range.</p>
            ) : (
              <div className="scrollbar-thin -mx-2 overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead className="text-xs text-muted">
                    <tr className="border-b border-border">
                      <th className="px-2 py-2 font-medium">Event</th>
                      <th className="px-2 py-2 font-medium">Detail</th>
                      <th className="px-2 py-2 text-right font-medium">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentGuardrailEvents.map((g) => (
                      <tr key={g.id} className="border-b border-border/70 last:border-0">
                        <td className="whitespace-nowrap px-2 py-2.5">
                          <Badge tone={g.type === "injection_blocked" || g.type === "doc_quarantined" ? "bad" : g.type === "pii_redacted" ? "warn" : "muted"} dot>
                            {GUARD_LABEL[g.type] ?? g.type.replace(/_/g, " ")}
                          </Badge>
                        </td>
                        <td className="max-w-md truncate px-2 py-2.5 text-muted" title={g.detail}>
                          {g.detail}
                        </td>
                        <td className="tabular whitespace-nowrap px-2 py-2.5 text-right text-xs text-muted" title={g.ts}>
                          {new Date(g.ts).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })} · {timeAgo(g.ts)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </ChartCard>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Tool-call success" value={`${data.kpis.toolSuccessRate}%`} sub={`${data.kpis.toolCalls} calls`} />
            <Tile label="Tokens" value={data.kpis.tokens.toLocaleString()} sub={`est. $${data.kpis.costUsd.toFixed(4)}`} />
            <Tile label="Assistant turns" value={String(data.kpis.turns)} sub={`avg confidence ${Math.round(data.kpis.avgConfidence * 100)}%`} />
            <Tile label="Human-resolved" value={String(data.kpis.humanResolved)} sub="conversations" />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <ChartCard title="Tickets by category">
              <BarList rows={data.ticketsByCategory} />
            </ChartCard>
            <ChartCard title="Tickets by priority">
              <BarList rows={data.ticketsByPriority} />
            </ChartCard>
            <ChartCard title="Most-cited KB sections">
              <BarList rows={data.topSources} empty="No citations yet." />
            </ChartCard>
            <ChartCard title="Estimated LLM cost per day">
              <BarChart label="Cost per day" data={data.byDay.map((d) => ({ x: d.day, y: d.costUsd }))} format={(v) => `$${v.toFixed(4)}`} />
            </ChartCard>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <ChartCard title="Knowledge gaps" subtitle="Low-confidence or unanswered questions. Consider writing an SOP.">
              {data.knowledgeGaps.length === 0 ? (
                <p className="text-sm text-muted">No gaps detected.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted">
                    <tr className="border-b border-border text-left">
                      <th className="py-2 font-medium">Question</th>
                      <th className="py-2 text-right font-medium">Times</th>
                      <th className="py-2 text-right font-medium">Conf.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.knowledgeGaps.map((g) => (
                      <tr key={g.query} className="border-b border-border/70 last:border-0">
                        <td className="py-2 pr-2">{g.query}</td>
                        <td className="tabular py-2 text-right">{g.count}</td>
                        <td className="tabular py-2 text-right">{Math.round(g.confidence * 100)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </ChartCard>
            <ChartCard title="Tool calls">
              {data.toolStats.length === 0 ? (
                <p className="text-sm text-muted">No tool calls yet.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted">
                    <tr className="border-b border-border text-left">
                      <th className="py-2 font-medium">Tool</th>
                      <th className="py-2 text-right font-medium">Calls</th>
                      <th className="py-2 text-right font-medium">Success</th>
                      <th className="py-2 text-right font-medium">Avg</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.toolStats.map((t) => (
                      <tr key={t.tool} className="border-b border-border/70 last:border-0">
                        <td className="py-2 capitalize">{t.tool.replace(/_/g, " ")}</td>
                        <td className="tabular py-2 text-right">{t.calls}</td>
                        <td className="tabular py-2 text-right">{t.successRate}%</td>
                        <td className="tabular py-2 text-right">{t.avgMs} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </ChartCard>
          </div>
        </>
      )}
    </div>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Badge, Button, Card, ErrorNote, inputCls, Spinner, timeAgo } from "../ui";
import { BarChart, BarList, Tile } from "./charts";

interface Analytics {
  mode: "llm" | "local";
  model: string;
  kpis: Record<string, number>;
  byDay: { day: string; conversations: number; tickets: number; tokens: number; costUsd: number }[];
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

export function AnalyticsTab() {
  const [to, setTo] = useState(() => iso(new Date()));
  const [from, setFrom] = useState(() => daysAgo(13));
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

  const preset = (days: number) => {
    setTo(iso(new Date()));
    setFrom(daysAgo(days - 1));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {[7, 14, 30].map((d) => (
          <Button key={d} size="sm" onClick={() => preset(d)}>
            Last {d} days
          </Button>
        ))}
        <input aria-label="From date" type="date" className={`${inputCls} w-auto py-1`} value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        <span className="text-muted">→</span>
        <input aria-label="To date" type="date" className={`${inputCls} w-auto py-1`} value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        {data && <Badge tone={data.mode === "llm" ? "mint" : "peach"}>{data.mode === "llm" ? `${data.model} + embeddings` : "local mode (no API key)"}</Badge>}
      </div>
      {error && <ErrorNote error={error} onRetry={load} />}
      {!data ? (
        <Spinner />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Ticket deflection (AI-resolved)" value={`${data.kpis.deflectionRate}%`} sub={`${data.kpis.aiResolved} of ${data.kpis.conversations} conversations`} />
            <Tile label="MTTR · AI vs human" value={`${mins(data.kpis.mttrAiMin)} / ${mins(data.kpis.mttrHumanMin)}`} sub={`tickets ${mins(data.kpis.mttrTicketsMin)}`} />
            <Tile label="Response latency p50 / p95" value={`${data.kpis.p50LatencyMs} / ${data.kpis.p95LatencyMs} ms`} sub={`retrieval ${data.kpis.avgRetrievalMs} ms · LLM ${data.kpis.avgLlmMs} ms`} />
            <Tile label="Escalation rate" value={`${data.kpis.escalationRate}%`} sub={`${data.kpis.escalated} handed to agents`} />
            <Tile label="Answer satisfaction" value={`${data.kpis.satisfaction}%`} sub={`${data.kpis.feedbackCount} ratings`} />
            <Tile label="Tool-call success" value={`${data.kpis.toolSuccessRate}%`} sub={`${data.kpis.toolCalls} calls`} />
            <Tile label="Tokens · est. cost" value={data.kpis.tokens.toLocaleString()} sub={`$${data.kpis.costUsd.toFixed(4)}`} />
            <Tile label="Guardrails" value={`${data.kpis.injectionBlocked} blocked`} sub={`${data.kpis.piiRedacted} PII redactions`} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <h3 className="mb-3 font-bold">Conversations per day</h3>
              <BarChart label="Conversations per day" data={data.byDay.map((d) => ({ x: d.day, y: d.conversations }))} />
            </Card>
            <Card>
              <h3 className="mb-3 font-bold">Estimated LLM cost per day</h3>
              <BarChart label="Cost per day" data={data.byDay.map((d) => ({ x: d.day, y: d.costUsd }))} format={(v) => `$${v.toFixed(4)}`} />
            </Card>
            <Card>
              <h3 className="mb-3 font-bold">Tickets by category</h3>
              <BarList rows={data.ticketsByCategory} />
            </Card>
            <Card>
              <h3 className="mb-3 font-bold">Tickets by priority</h3>
              <BarList rows={data.ticketsByPriority} />
            </Card>
            <Card>
              <h3 className="mb-3 font-bold">Turn outcomes</h3>
              <BarList rows={data.outcomes} />
            </Card>
            <Card>
              <h3 className="mb-3 font-bold">Most-cited guide sections</h3>
              <BarList rows={data.topSources} empty="No citations yet." />
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <h3 className="mb-1 font-bold">🔍 Knowledge gaps</h3>
              <p className="mb-3 text-xs text-muted">Low-confidence or unanswered questions. Write an SOP for these.</p>
              {data.knowledgeGaps.length === 0 ? (
                <p className="text-sm text-muted">No gaps detected. 🎉</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted">
                    <tr className="border-b-2 border-border text-left">
                      <th className="py-1 font-semibold">Question</th>
                      <th className="py-1 text-right font-semibold">Times</th>
                      <th className="py-1 text-right font-semibold">Conf.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.knowledgeGaps.map((g) => (
                      <tr key={g.query} className="border-b border-border last:border-0">
                        <td className="py-1.5 pr-2">{g.query}</td>
                        <td className="tabular py-1.5 text-right">{g.count}</td>
                        <td className="tabular py-1.5 text-right">{Math.round(g.confidence * 100)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card>
              <h3 className="mb-3 font-bold">🛠 Tool calls</h3>
              {data.toolStats.length === 0 ? (
                <p className="text-sm text-muted">No tool calls yet.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted">
                    <tr className="border-b-2 border-border text-left">
                      <th className="py-1 font-semibold">Tool</th>
                      <th className="py-1 text-right font-semibold">Calls</th>
                      <th className="py-1 text-right font-semibold">Success</th>
                      <th className="py-1 text-right font-semibold">Avg</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.toolStats.map((t) => (
                      <tr key={t.tool} className="border-b border-border last:border-0">
                        <td className="py-1.5">{t.tool.replace(/_/g, " ")}</td>
                        <td className="tabular py-1.5 text-right">{t.calls}</td>
                        <td className="tabular py-1.5 text-right">{t.successRate}%</td>
                        <td className="tabular py-1.5 text-right">{t.avgMs} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <h3 className="mb-2 mt-4 font-bold">🛡 Recent guardrail events</h3>
              {data.recentGuardrailEvents.length === 0 ? (
                <p className="text-sm text-muted">None in this range.</p>
              ) : (
                <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
                  {data.recentGuardrailEvents.map((g) => (
                    <li key={g.id} className="flex gap-2">
                      <Badge tone={g.type === "injection_blocked" || g.type === "doc_quarantined" ? "bad" : g.type === "pii_redacted" ? "warn" : "muted"}>{g.type.replace(/_/g, " ")}</Badge>
                      <span className="min-w-0 flex-1 truncate text-muted" title={g.detail}>
                        {g.detail}
                      </span>
                      <span className="shrink-0 text-xs text-faint">{timeAgo(g.ts)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

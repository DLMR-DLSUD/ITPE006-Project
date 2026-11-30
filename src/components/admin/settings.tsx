"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Badge, Button, Card, ErrorNote, Field, inputCls, Spinner } from "../ui";
import type { Settings } from "@/lib/types";

interface LlmInfo {
  enabled: boolean;
  provider: string | null;
  model: string;
}

export function SettingsTab() {
  const [s, setS] = useState<Settings | null>(null);
  const [llm, setLlm] = useState<LlmInfo>({ enabled: false, provider: null, model: "local mode" });
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      api<{ settings: Settings; llm: LlmInfo }>("/api/v1/admin/settings").then(
        (r) => {
          setS(r.settings);
          setLlm(r.llm);
        },
        (e) => setError(e.message),
      ),
    [],
  );
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function save(patch: Partial<Settings>) {
    setError("");
    setSaved("");
    try {
      const r = await api<{ settings: Settings }>("/api/v1/admin/settings", { method: "PATCH", json: patch });
      setS(r.settings);
      setSaved("Saved ✓");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function demo(op: "reset" | "synthetic") {
    if (op === "reset" && !confirm("Delete ALL conversations, tickets, logs and uploads, and re-seed demo users?")) return;
    setBusy(true);
    setError("");
    try {
      const r = await api<{ generated?: number }>("/api/v1/admin/demo", { method: "POST", json: { op, count: 80 } });
      setSaved(op === "reset" ? "Demo data reset ✓" : `Generated ${r.generated} synthetic conversations ✓`);
      // full reload on purpose: the reset deleted this session, so drop all client state
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      if (op === "reset") window.location.href = "/login";
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!s) return error ? <ErrorNote error={error} onRetry={load} /> : <Spinner />;

  const toggle = ({ k, label, hint, needsKey }: { k: "llmRerank" | "llmInjectionCheck" | "simulateDirectoryOutage"; label: string; hint: string; needsKey?: boolean }) => (
    <label className="flex items-start justify-between gap-3 rounded-2xl bg-surface-2 p-3">
      <span>
        <span className="block font-semibold">
          {label} {needsKey && !llm.enabled && <Badge tone="warn">needs an OpenAI or Gemini key</Badge>}
        </span>
        <span className="text-xs text-muted">{hint}</span>
      </span>
      <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-[var(--coral)]" checked={s[k]} onChange={(e) => save({ [k]: e.target.checked })} />
    </label>
  );

  return (
    <div className="space-y-4">
      {error && <ErrorNote error={error} />}
      {saved && <p className="text-sm font-semibold text-good">{saved}</p>}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <h3 className="font-medium">Retrieval &amp; grounding</h3>
          <div className="text-sm">
            AI provider:{" "}
            <Badge tone={llm.enabled ? "mint" : "peach"}>{llm.enabled ? `${llm.provider} · ${llm.model}` : "local mode (no API key)"}</Badge>
            <p className="mt-1 text-xs text-muted">Set LLM_PROVIDER and OPENAI_API_KEY or GEMINI_API_KEY in .env.local, then restart the server.</p>
          </div>
          <Field label={`Confidence threshold: ${Math.round(s.confidenceThreshold * 100)}%`} hint="Below this, the assistant says it has no verified answer and offers a ticket.">
            <input
              type="range"
              min={0.1}
              max={0.9}
              step={0.05}
              value={s.confidenceThreshold}
              onChange={(e) => setS({ ...s, confidenceThreshold: Number(e.target.value) })}
              onMouseUp={() => save({ confidenceThreshold: s.confidenceThreshold })}
              onKeyUp={() => save({ confidenceThreshold: s.confidenceThreshold })}
              onTouchEnd={() => save({ confidenceThreshold: s.confidenceThreshold })}
              className="h-8 w-full accent-[var(--coral)]"
            />
          </Field>
          <Field label="Top-k chunks">
            <select className={inputCls} value={s.topK} onChange={(e) => save({ topK: Number(e.target.value) })}>
              {[3, 4, 5, 6, 8, 10].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </Field>
          {toggle({ k: "llmRerank", label: "LLM re-ranking", hint: "Re-rank the fused BM25 + vector results with the LLM.", needsKey: true })}
        </Card>
        <Card className="space-y-3">
          <h3 className="font-medium">Guardrails &amp; resilience</h3>
          {toggle({ k: "llmInjectionCheck", label: "LLM injection classifier", hint: "Second layer after heuristics; catches paraphrased jailbreaks.", needsKey: true })}
          <Field label="Rate limit (messages / user / minute)">
            <input
              type="number"
              min={1}
              max={1000}
              className={inputCls}
              value={s.rateLimitPerMinute}
              onChange={(e) => setS({ ...s, rateLimitPerMinute: Number(e.target.value) })}
              onBlur={() => save({ rateLimitPerMinute: s.rateLimitPerMinute })}
            />
          </Field>
          {toggle({ k: "simulateDirectoryOutage", label: "Simulate directory outage", hint: "Demo a failed tool call: password reset/unlock fail after 3 retries with a friendly error." })}
        </Card>
      </div>
      <Card>
        <h3 className="mb-1 font-medium">Demo data</h3>
        <p className="mb-3 text-sm text-muted">Fill the dashboard with realistic synthetic conversations, or wipe everything back to the seeded demo users.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="mint" disabled={busy} onClick={() => demo("synthetic")}>
            Generate 80 synthetic conversations
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => demo("reset")}>
            Reset all demo data
          </Button>
        </div>
      </Card>
    </div>
  );
}

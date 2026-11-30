"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Badge, Button, Card, Empty, ErrorNote, Field, inputCls, Spinner, timeAgo } from "../ui";
import type { WebhookDelivery, WebhookEndpoint } from "@/lib/types";

interface Data {
  endpoints: WebhookEndpoint[];
  deliveries: WebhookDelivery[];
  envEndpoint: boolean;
  events: string[];
}

export function WebhooksTab() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<string[]>(["ticket.created", "ticket.escalated", "ticket.resolved"]);
  const [created, setCreated] = useState<WebhookEndpoint | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<Record<string, boolean>>({});

  const load = useCallback(() => api<Data>("/api/v1/webhooks").then(setData, (e) => setError(e.message)), []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    const i = setInterval(load, 5000);
    return () => {
      clearTimeout(t);
      clearInterval(i);
    };
  }, [load]);

  async function call(path: string, method: string, json?: unknown) {
    setError("");
    try {
      const r = await api<{ delivered?: boolean; endpoint?: WebhookEndpoint }>(path, { method, json });
      await load();
      return r;
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  }

  return (
    <div className="space-y-4">
      {error && <ErrorNote error={error} />}
      <Card>
        <h3 className="mb-1 font-medium">Outgoing webhooks</h3>
        <p className="mb-3 text-sm text-muted">
          Signed with HMAC-SHA256 in <code className="font-mono">X-AIHAS-Signature: sha256=…</code>, retried 3× with backoff. Import <code className="font-mono">automation/n8n/escalation_workflow.json</code>{" "}
          into n8n and paste its webhook URL here.
        </p>
        <form
          className="grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await call("/api/v1/webhooks", "POST", { url, events });
            if (r?.endpoint) {
              setCreated(r.endpoint);
              setUrl("");
            }
          }}
        >
          <Field label="Endpoint URL">
            <input className={inputCls} type="url" placeholder="http://localhost:5678/webhook/aihas" value={url} onChange={(e) => setUrl(e.target.value)} required />
          </Field>
          <div className="flex flex-wrap gap-3 text-sm">
            {(data?.events ?? []).map((ev) => (
              <label key={ev} className="flex min-h-10 items-center gap-2">
                <input type="checkbox" className="h-5 w-5 shrink-0 accent-[var(--salmon-deep)]" checked={events.includes(ev)} onChange={(e) => setEvents(e.target.checked ? [...events, ev] : events.filter((x) => x !== ev))} />
                <code className="font-mono text-xs">{ev}</code>
              </label>
            ))}
          </div>
          <Button variant="primary" type="submit" className="w-fit">
            Add endpoint
          </Button>
        </form>
        {created && (
          <p className="mt-3 rounded-2xl bg-butter p-3 text-sm text-user-ink">
            Signing secret (shown once): <code className="break-all font-mono">{created.secret}</code>
          </p>
        )}
      </Card>

      <Card className="p-0">
        {!data ? (
          <div className="p-4">
            <Spinner />
          </div>
        ) : data.endpoints.length === 0 ? (
          <Empty icon="🔗" title="No endpoints yet">
            {data.envEndpoint ? "AUTOMATION_WEBHOOK_URL from .env is also active." : "Add one above."}
          </Empty>
        ) : (
          <ul className="divide-y divide-border p-2">
            {data.endpoints.map((w) => (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 p-2">
                <div className="min-w-0">
                  <p className="truncate font-mono text-sm">{w.url}</p>
                  <p className="text-xs text-muted">
                    {w.events.join(", ")} · secret {w.secret}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {testResult[w.id] !== undefined && <Badge tone={testResult[w.id] ? "good" : "bad"}>{testResult[w.id] ? "delivered" : "failed"}</Badge>}
                  <Button
                    size="sm"
                    disabled={testing === w.id}
                    onClick={async () => {
                      setTesting(w.id);
                      const r = await call(`/api/v1/webhooks/${w.id}`, "POST");
                      if (r) setTestResult((p) => ({ ...p, [w.id]: Boolean(r.delivered) }));
                      setTesting(null);
                    }}
                  >
                    {testing === w.id ? "Sending…" : "Send test"}
                  </Button>
                  <Button size="sm" variant={w.active ? "mint" : "secondary"} onClick={() => call(`/api/v1/webhooks/${w.id}`, "PATCH", { active: !w.active })}>
                    {w.active ? "Active" : "Paused"}
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => confirm("Delete this endpoint?") && call(`/api/v1/webhooks/${w.id}`, "DELETE")}>
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <h3 className="mb-2 font-medium">Delivery log</h3>
        {!data?.deliveries.length ? (
          <p className="text-sm text-muted">No deliveries yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-muted">
                <tr className="border-b border-border">
                  <th className="py-1.5 pr-2 font-semibold">Event</th>
                  <th className="py-1.5 pr-2 font-semibold">Endpoint</th>
                  <th className="py-1.5 pr-2 font-semibold">Result</th>
                  <th className="py-1.5 pr-2 text-right font-semibold">Attempts</th>
                  <th className="py-1.5 font-semibold">When</th>
                </tr>
              </thead>
              <tbody>
                {data.deliveries.map((d) => (
                  <tr key={d.id} className="border-b border-border last:border-0">
                    <td className="py-1.5 pr-2 font-mono text-xs">{d.event}</td>
                    <td className="max-w-48 truncate py-1.5 pr-2 text-xs text-muted">{d.endpointId === "env" ? ".env URL" : (data.endpoints.find((e) => e.id === d.endpointId)?.url ?? d.endpointId)}</td>
                    <td className="py-1.5 pr-2">
                      <Badge tone={d.status === "delivered" ? "good" : "bad"}>
                        {d.status}
                        {d.responseCode ? ` ${d.responseCode}` : ""}
                      </Badge>
                      {d.error && <span className="ml-1 text-xs text-bad">{d.error}</span>}
                    </td>
                    <td className="tabular py-1.5 pr-2 text-right">{d.attempts}</td>
                    <td className="py-1.5 text-xs text-muted">{timeAgo(d.ts)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

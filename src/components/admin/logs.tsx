"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Badge, Button, Card, ErrorNote, Spinner, Tabs, timeAgo } from "../ui";
import type { ActionLog, AuditEntry } from "@/lib/types";

type Page<T> = { items: T[]; total: number; page: number; pageSize: number };

export function LogsTab() {
  const [tab, setTab] = useState<"audit" | "tools">("audit");
  const [page, setPage] = useState(1);
  const [audit, setAudit] = useState<Page<AuditEntry> | null>(null);
  const [tools, setTools] = useState<Page<ActionLog & { userEmail: string }> | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    const url = tab === "audit" ? `/api/v1/admin/audit?page=${page}&pageSize=25` : `/api/v1/actions/logs?page=${page}&pageSize=25`;
    return api<Page<never>>(url).then((r) => (tab === "audit" ? setAudit(r) : setTools(r)), (e) => setError(e.message));
  }, [tab, page]);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  const data = tab === "audit" ? audit : tools;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs
          tabs={[
            { id: "audit", label: "Audit log" },
            { id: "tools", label: "Tool calls" },
          ]}
          value={tab}
          onChange={(t) => {
            setTab(t);
            setPage(1);
          }}
        />
        <Button size="sm" onClick={load}>
          ↻ Refresh
        </Button>
      </div>
      {error && <ErrorNote error={error} />}
      <Card className="p-0">
        {!data ? (
          <div className="p-4">
            <Spinner />
          </div>
        ) : data.items.length === 0 ? (
          <p className="p-4 text-sm text-muted">Nothing logged yet.</p>
        ) : (
          <div className="overflow-x-auto p-2">
            {tab === "audit" ? (
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted">
                  <tr className="border-b-2 border-border">
                    <th className="px-2 py-1.5 font-semibold">When</th>
                    <th className="py-1.5 pr-2 font-semibold">Actor</th>
                    <th className="py-1.5 pr-2 font-semibold">Action</th>
                    <th className="py-1.5 pr-2 font-semibold">Target / detail</th>
                  </tr>
                </thead>
                <tbody>
                  {audit!.items.map((a) => (
                    <tr key={a.id} className="border-b border-border last:border-0">
                      <td className="whitespace-nowrap px-2 py-1.5 text-xs text-muted" title={a.ts}>
                        {timeAgo(a.ts)}
                      </td>
                      <td className="py-1.5 pr-2 text-xs">{a.actorEmail}</td>
                      <td className="py-1.5 pr-2">
                        <Badge tone={a.action.includes("fail") || a.action.includes("guardrail") ? "bad" : a.action.startsWith("tool") ? "mint" : "muted"}>{a.action}</Badge>
                      </td>
                      <td className="max-w-md truncate py-1.5 pr-2 text-xs text-muted" title={`${a.target ?? ""} ${a.detail ?? ""}`}>
                        {a.target} {a.detail}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted">
                  <tr className="border-b-2 border-border">
                    <th className="px-2 py-1.5 font-semibold">When</th>
                    <th className="py-1.5 pr-2 font-semibold">Tool</th>
                    <th className="py-1.5 pr-2 font-semibold">User</th>
                    <th className="py-1.5 pr-2 font-semibold">Input → output</th>
                    <th className="py-1.5 pr-2 text-right font-semibold">Tries</th>
                    <th className="py-1.5 pr-2 text-right font-semibold">ms</th>
                  </tr>
                </thead>
                <tbody>
                  {tools!.items.map((l) => (
                    <tr key={l.id} className="border-b border-border last:border-0">
                      <td className="whitespace-nowrap px-2 py-1.5 text-xs text-muted">{timeAgo(l.ts)}</td>
                      <td className="py-1.5 pr-2">
                        <Badge tone={l.success ? "good" : "bad"}>{l.tool.replace(/_/g, " ")}</Badge>
                      </td>
                      <td className="py-1.5 pr-2 text-xs">{l.userEmail}</td>
                      <td className="max-w-md py-1.5 pr-2 text-xs text-muted">
                        <code className="block truncate font-mono" title={JSON.stringify(l.input)}>
                          {JSON.stringify(l.input)}
                        </code>
                        <span className="block truncate" title={l.output}>
                          {l.output}
                        </span>
                      </td>
                      <td className="tabular py-1.5 pr-2 text-right">{l.attempts}</td>
                      <td className="tabular py-1.5 pr-2 text-right">{l.latencyMs}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </Card>
      {data && data.total > data.pageSize && (
        <div className="flex items-center justify-center gap-3 text-sm">
          <Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            ← Prev
          </Button>
          <span className="tabular text-muted">
            Page {page} of {pages}
          </span>
          <Button size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Next →
          </Button>
        </div>
      )}
    </div>
  );
}

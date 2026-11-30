"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/components/api";
import { RequireRole } from "@/components/session";
import { RichText } from "@/components/rich-text";
import { Badge, Button, Card, Empty, ErrorNote, Field, inputCls, PRIORITY_TONE, Spinner, StatusBadge, Tabs, TICKET_STATUS, timeAgo } from "@/components/ui";
import type { PublicUser, Ticket, TicketEvent } from "@/lib/types";

type Row = Omit<Ticket, "events"> & { requester: string; assignee?: string };
interface Detail {
  ticket: Ticket;
  requester: { name: string; email: string; department: string } | null;
  assignee?: string;
  classification: { intent: string; priority: string; category: string; sentiment: string; confidence: number } | null;
  transcript: { role: string; content: string; createdAt: string; authorName?: string }[];
  actions: { type: string; status: string; result?: string; updatedAt: string }[];
  agents: { id: string; name: string }[];
}

const NEXT: Record<string, string[]> = {
  open: ["in_progress", "resolved", "closed"],
  in_progress: ["open", "resolved", "closed"],
  pending_approval: [],
  resolved: ["closed", "in_progress"],
  closed: ["in_progress"],
  rejected: ["closed"],
};

function EventLine({ e }: { e: TicketEvent }) {
  const text =
    e.type === "created"
      ? "created the ticket"
      : e.type === "status"
        ? `changed status ${e.from?.replace("_", " ")} → ${e.to?.replace("_", " ")}`
        : e.type === "assigned"
          ? `assigned to ${e.to}`
          : e.type === "approval"
            ? `${e.to === "approve" ? "approved" : "rejected"} the request`
            : e.type === "sync"
              ? `Jira sync: ${e.text}`
              : "added a note";
  return (
    <li className="relative pl-5">
      <span className="absolute left-0 top-1.5 h-2.5 w-2.5 rounded-full bg-coral" aria-hidden />
      <p className="text-sm">
        <span className="font-semibold">{e.actor}</span> {text} {e.internal && <Badge tone="warn">internal</Badge>}
      </p>
      {e.type === "note" || (e.text && e.type !== "sync") ? <p className="whitespace-pre-wrap rounded-2xl bg-surface-2 px-3 py-1.5 text-sm">{e.text}</p> : null}
      <p className="text-xs text-faint">{new Date(e.ts).toLocaleString()}</p>
    </li>
  );
}

function TicketDrawer({ id, user, onClose, onChanged }: { id: string; user: PublicUser; onClose: () => void; onChanged: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [internal, setInternal] = useState(true);
  const [busy, setBusy] = useState(false);
  const staff = user.role !== "employee";

  const load = useCallback(() => api<Detail>(`/api/v1/tickets/${id}`).then(setD, (e) => setError(e.message)), [id]);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/tickets/${id}`, { method: "PATCH", json: body });
      await load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-scrim/30" onClick={onClose}>
      <div
        className="slide-in-right h-full w-full max-w-xl overflow-y-auto overscroll-contain bg-background p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:p-5"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Ticket details"
      >
        <div className="mb-3 flex items-center justify-between">
          <span className="font-mono text-sm text-muted">{id}</span>
          <Button size="sm" variant="ghost" onClick={onClose} aria-label="Close">
            ✕ Close
          </Button>
        </div>
        {error && <ErrorNote error={error} onRetry={load} />}
        {!d ? (
          <Spinner />
        ) : (
          <div className="space-y-4">
            <Card>
              <h2 className="text-lg font-medium">{d.ticket.title}</h2>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <StatusBadge map={TICKET_STATUS} value={d.ticket.status} />
                <Badge tone={PRIORITY_TONE[d.ticket.priority]}>{d.ticket.priority}</Badge>
                <Badge>{d.ticket.kind.replace("_", " ")}</Badge>
                <Badge>{d.ticket.category}</Badge>
                {d.ticket.externalKey && <Badge tone="mint">Jira {d.ticket.externalKey}</Badge>}
              </div>
              <p className="mt-3 whitespace-pre-wrap text-sm">{d.ticket.description}</p>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <dt className="text-faint">Requester</dt>
                  <dd className="font-semibold">{d.requester ? `${d.requester.name} · ${d.requester.department}` : "-"}</dd>
                </div>
                <div>
                  <dt className="text-faint">Assignee</dt>
                  <dd className="font-semibold">{d.assignee ?? "Unassigned"}</dd>
                </div>
                {d.classification && (
                  <div className="col-span-2">
                    <dt className="text-faint">AI triage</dt>
                    <dd className="font-semibold">
                      {d.classification.intent.replace(/_/g, " ")} · {d.classification.category} · {d.classification.sentiment} sentiment · {Math.round(d.classification.confidence * 100)}%
                    </dd>
                  </div>
                )}
              </dl>
            </Card>

            {staff && d.ticket.status !== "pending_approval" && (
              <Card>
                <h3 className="mb-2 font-medium">Update</h3>
                <div className="flex flex-wrap gap-2">
                  {NEXT[d.ticket.status].map((s) => (
                    <Button key={s} size="sm" variant={s === "resolved" ? "mint" : "secondary"} disabled={busy} onClick={() => patch({ status: s })}>
                      → {TICKET_STATUS[s][0]}
                    </Button>
                  ))}
                  <select
                    aria-label="Assign to"
                    className={`${inputCls} w-auto py-1`}
                    value=""
                    onChange={(e) => e.target.value && patch({ assigneeId: e.target.value })}
                  >
                    <option value="">Assign to…</option>
                    {d.agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="mt-3 grid gap-2">
                  <textarea className={inputCls} rows={2} placeholder="Add a note…" value={note} onChange={(e) => setNote(e.target.value)} />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex min-h-10 items-center gap-2 text-sm">
                      <input type="checkbox" className="h-5 w-5 accent-[var(--salmon-deep)]" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal (hidden from requester)
                    </label>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busy || !note.trim()}
                      onClick={() => patch({ note, internal }).then(() => setNote(""))}
                    >
                      Add note
                    </Button>
                  </div>
                </div>
              </Card>
            )}

            <Card>
              <h3 className="mb-2 font-medium">Timeline</h3>
              <ul className="space-y-3">
                {d.ticket.events.map((e) => (
                  <EventLine key={e.id} e={e} />
                ))}
              </ul>
            </Card>

            {d.actions.length > 0 && (
              <Card>
                <h3 className="mb-2 font-medium">Actions taken</h3>
                <ul className="space-y-1 text-sm">
                  {d.actions.map((a, i) => (
                    <li key={i}>
                      <span className="font-semibold">{a.type.replace(/_/g, " ")}</span> · {a.status} <span className="text-muted">{a.result}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}

            {d.transcript.length > 0 && (
              <Card>
                <h3 className="mb-2 font-medium">Conversation transcript</h3>
                <div className="scrollbar-thin max-h-96 space-y-3 overflow-y-auto overscroll-contain text-sm">
                  {d.transcript.map((m, i) => (
                    <div key={i} className="break-words">
                      <p className="text-xs font-bold text-muted">{m.role === "user" ? "User" : m.role === "agent" ? (m.authorName ?? "Agent") : m.role === "system" ? "System" : "AI"}</p>
                      {/* same markdown renderer as the chat, with citation markers removed (no source panel here) */}
                      <RichText text={(m.content.length > 600 ? `${m.content.slice(0, 600)}…` : m.content).replace(/\s?\[\d+\]/g, "")} />
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function NewTicket({ onCreated }: { onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ title: "", description: "", category: "general", priority: "P3" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!open)
    return (
      <Button variant="primary" onClick={() => setOpen(true)}>
        ＋ New ticket
      </Button>
    );
  return (
    <Card className="w-full">
      <form
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await api("/api/v1/tickets", { method: "POST", json: f });
            setOpen(false);
            setF({ title: "", description: "", category: "general", priority: "P3" });
            onCreated();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Title">
          <input className={inputCls} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required maxLength={200} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Category">
            <select className={inputCls} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
              {["general", "account", "network", "hardware", "software", "email", "access", "security"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label="Priority">
            <select className={inputCls} value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
              {["P1", "P2", "P3", "P4"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Description">
            <textarea className={inputCls} rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required />
          </Field>
        </div>
        {error && (
          <div className="sm:col-span-2">
            <ErrorNote error={error} />
          </div>
        )}
        <div className="flex gap-2 sm:col-span-2">
          <Button variant="primary" disabled={busy} type="submit">
            Create ticket
          </Button>
          <Button type="button" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Tickets({ user }: { user: PublicUser }) {
  const staff = user.role !== "employee";
  const [scope, setScope] = useState<"all" | "mine">(staff ? "all" : "mine");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: Row[]; total: number; pageSize: number } | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: "15", scope, ...(status && { status }), ...(search && { q: search }) });
    return api<{ items: Row[]; total: number; pageSize: number }>(`/api/v1/tickets?${p}`).then(
      (r) => {
        setData(r);
        setError("");
      },
      (e) => setError(e.message),
    );
  }, [page, scope, status, search]);

  useEffect(() => {
    const t = setTimeout(load, 150);
    return () => clearTimeout(t);
  }, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 space-y-5 px-4 pb-10 pt-2 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-normal leading-tight tracking-tight sm:text-[32px]">{staff ? "Ticket queue" : "My tickets"}</h1>
          <p className="text-sm text-muted">{staff ? "All helpdesk tickets. Click one to update it." : "Everything you've asked IT for, with live status."}</p>
        </div>
        <NewTicket onCreated={load} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {staff && (
          <Tabs
            tabs={[
              { id: "all", label: "All" },
              { id: "mine", label: "Mine" },
            ]}
            value={scope}
            onChange={(v) => {
              setScope(v);
              setPage(1);
            }}
          />
        )}
        <select
          aria-label="Filter by status"
          className={`${inputCls} h-10 w-full min-[420px]:w-auto`}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All statuses</option>
          {Object.entries(TICKET_STATUS).map(([k, [label]]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <input
          aria-label="Search tickets"
          className={`${inputCls} h-10 w-full min-[420px]:w-auto min-[420px]:flex-1 sm:w-64 sm:flex-none`}
          placeholder="Search ID or title…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </div>

      {error && <ErrorNote error={error} onRetry={load} />}
      <Card className="overflow-hidden p-0">
        {!data ? (
          <div className="p-4">
            <Spinner />
          </div>
        ) : data.items.length === 0 ? (
          <Empty icon="🎫" title="No tickets here">
            {status || search ? "Try clearing the filters." : "Tickets you create from chat will show up here."}
          </Empty>
        ) : (
          <>
          {/* phones: stacked cards (no sideways scrolling) */}
          <ul className="divide-y divide-border sm:hidden">
            {data.items.map((t) => (
              <li key={t.id}>
                <button onClick={() => setOpen(t.id)} className="flex w-full flex-col gap-1.5 px-4 py-3.5 text-left transition-colors hover:bg-surface-2 active:bg-surface-2">
                  <span className="flex items-center justify-between gap-2 text-xs text-muted">
                    <span className="truncate font-mono">
                      {t.id}
                      {t.externalKey && ` · ${t.externalKey}`}
                    </span>
                    <span className="shrink-0">{timeAgo(t.updatedAt)}</span>
                  </span>
                  <span className="line-clamp-2 text-sm font-semibold">{t.title}</span>
                  <span className="truncate text-xs text-muted">
                    {t.kind.replace("_", " ")} · {t.category}
                    {staff && ` · ${t.requester}`}
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    <Badge tone={PRIORITY_TONE[t.priority]}>{t.priority}</Badge>
                    <StatusBadge map={TICKET_STATUS} value={t.status} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-muted">
                <tr className="border-b border-border">
                  <th className="px-4 py-2 font-semibold">ID</th>
                  <th className="py-2 pr-3 font-semibold">Title</th>
                  {staff && <th className="py-2 pr-3 font-semibold">Requester</th>}
                  <th className="py-2 pr-3 font-semibold">Priority</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-4 font-semibold">Updated</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((t) => (
                  <tr
                    key={t.id}
                    tabIndex={0}
                    aria-label={`Open ticket ${t.id}: ${t.title}`}
                    onClick={() => setOpen(t.id)}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setOpen(t.id))}
                    className="cursor-pointer border-b border-border outline-none last:border-0 hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-salmon"
                  >
                    <td className="px-4 py-2.5 font-mono text-xs">
                      {t.id}
                      {t.externalKey && <span className="block text-faint">{t.externalKey}</span>}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="line-clamp-1 font-semibold">{t.title}</span>
                      <span className="text-xs text-muted">
                        {t.kind.replace("_", " ")} · {t.category}
                      </span>
                    </td>
                    {staff && <td className="py-2.5 pr-3 text-muted">{t.requester}</td>}
                    <td className="py-2.5 pr-3">
                      <Badge tone={PRIORITY_TONE[t.priority]}>{t.priority}</Badge>
                    </td>
                    <td className="py-2.5 pr-3">
                      <StatusBadge map={TICKET_STATUS} value={t.status} />
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-muted">{timeAgo(t.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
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
      {open && <TicketDrawer id={open} user={user} onClose={() => setOpen(null)} onChanged={load} />}
    </main>
  );
}

export default function TicketsPage() {
  return <RequireRole>{(user) => <Tickets user={user} />}</RequireRole>;
}

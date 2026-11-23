"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/components/api";
import { RequireRole } from "@/components/session";
import { RichText } from "@/components/rich-text";
import { Badge, Button, Card, CONV_STATUS, cx, Empty, ErrorNote, inputCls, PRIORITY_TONE, Spinner, StatusBadge, Tabs, timeAgo } from "@/components/ui";
import type { Conversation, PublicUser } from "@/lib/types";

interface QueueItem {
  id: string;
  title: string;
  status: Conversation["status"];
  priority: string;
  category: string;
  sentiment: string;
  reason?: string;
  escalatedAt?: string;
  dueAt: string;
  responded: boolean;
  user: { name: string; email: string; department: string } | null;
  assignedTo?: string;
  lastMessage: string;
}
type ConvDetail = Conversation & { agentName?: string; requester: { name: string; email: string; department: string } | null };
interface Copilot {
  draft: string;
  articles: { n: number; title: string; section: string; text: string; score: number }[];
  mode: "llm" | "local";
  model: string;
}
interface AccessReq {
  id: string;
  externalKey?: string;
  title: string;
  description: string;
  status: string;
  createdAt: string;
  requester: { name: string; email: string; department: string } | null;
}

function Sla({ dueAt, responded, now }: { dueAt: string; responded: boolean; now: number }) {
  if (responded) return <Badge tone="good">responded</Badge>;
  const ms = new Date(dueAt).getTime() - now;
  const m = Math.floor(Math.abs(ms) / 60000);
  const s = Math.floor((Math.abs(ms) % 60000) / 1000);
  const txt = `${m}:${String(s).padStart(2, "0")}`;
  return ms < 0 ? <Badge tone="bad">SLA breached +{txt}</Badge> : <Badge tone={ms < 5 * 60000 ? "warn" : "mint"}>⏱ {txt} left</Badge>;
}

function Desk({ user }: { user: PublicUser }) {
  const [tab, setTab] = useState<"queue" | "approvals">("queue");
  const [queue, setQueue] = useState<QueueItem[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [conv, setConv] = useState<ConvDetail | null>(null);
  const [copilot, setCopilot] = useState<Copilot | null>(null);
  const [copilotLoading, setCopilotLoading] = useState(false);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [approvals, setApprovals] = useState<AccessReq[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const endRef = useRef<HTMLDivElement>(null);

  const loadQueue = useCallback(() => api<{ items: QueueItem[] }>("/api/v1/agents/queue").then((r) => setQueue(r.items), (e) => setError(e.message)), []);
  const loadApprovals = useCallback(() => api<{ items: AccessReq[] }>("/api/v1/access-requests?pageSize=50").then((r) => setApprovals(r.items), (e) => setError(e.message)), []);
  const loadConv = useCallback(async (id: string) => {
    const r = await api<{ conversation: ConvDetail }>(`/api/v1/conversations/${id}`);
    setConv(r.conversation);
  }, []);
  const loadCopilot = useCallback(async (id: string) => {
    setCopilotLoading(true);
    try {
      setCopilot(await api<Copilot>(`/api/v1/agents/${id}/copilot`));
    } catch {
      setCopilot(null);
    } finally {
      setCopilotLoading(false);
    }
  }, []);

  // real-time-ish: poll queue + approvals, tick SLA clocks every second
  useEffect(() => {
    const first = setTimeout(() => {
      loadQueue();
      loadApprovals();
      const c = new URLSearchParams(window.location.search).get("c");
      if (c) setSelected(c);
    }, 0);
    const q = setInterval(() => {
      loadQueue();
      loadApprovals();
    }, 4000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearTimeout(first);
      clearInterval(q);
      clearInterval(tick);
    };
  }, [loadQueue, loadApprovals]);

  useEffect(() => {
    if (!selected) return;
    const first = setTimeout(() => {
      loadConv(selected).catch((e) => setError(e.message));
      loadCopilot(selected);
    }, 0);
    const t = setInterval(() => loadConv(selected).catch(() => undefined), 2500);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [selected, loadConv, loadCopilot]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [conv?.messages.length]);

  async function op(name: "takeover" | "handback" | "resolve") {
    if (!selected) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/agents/${selected}/${name}`, { method: "POST" });
      await Promise.all([loadConv(selected), loadQueue()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !reply.trim()) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/agents/${selected}/reply`, { method: "POST", json: { content: reply } });
      setReply("");
      await loadConv(selected);
      loadCopilot(selected);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function decide(id: string, decision: "approve" | "reject") {
    setBusy(true);
    try {
      await api(`/api/v1/access-requests/${id}`, { method: "POST", json: { decision, note: notes[id] } });
      await loadApprovals();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const mine = conv?.status === "agent" && conv.agentName === user.name;
  const waiting = queue?.filter((q) => q.status === "waiting_agent").length ?? 0;

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 space-y-4 px-4 py-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="section-label mb-1 text-[10px] text-faint">Human operations / live queue</p>
          <h1 className="text-2xl font-black tracking-tight">Agent desk</h1>
          <p className="text-sm text-muted">Escalations land here live. Take over a chat, use copilot drafts, then resolve or hand back to the AI.</p>
        </div>
        <Tabs
          tabs={[
            { id: "queue", label: "Escalation queue", count: waiting },
            { id: "approvals", label: "Approvals", count: approvals?.length ?? 0 },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>
      {error && <ErrorNote error={error} />}

      {tab === "approvals" ? (
        <Card>
          <h2 className="mb-1 font-extrabold">Access requests waiting for approval</h2>
          <p className="mb-3 text-sm text-muted">You approve as the requester&apos;s manager delegate. Requesters are emailed and see the decision in chat.</p>
          {!approvals ? (
            <Spinner />
          ) : approvals.length === 0 ? (
            <Empty icon="✅" title="All caught up" />
          ) : (
            <ul className="divide-y-2 divide-border">
              {approvals.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="font-bold">
                      <span className="font-mono text-xs text-muted">{a.id}</span> {a.title}
                    </p>
                    <p className="text-sm text-muted">
                      {a.requester?.name} · {a.requester?.department} · {timeAgo(a.createdAt, now)}
                    </p>
                    <p className="text-sm">{a.description}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      className={cx(inputCls, "w-44 py-1")}
                      placeholder="Note (optional)"
                      value={notes[a.id] ?? ""}
                      onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })}
                    />
                    <Button size="sm" variant="mint" disabled={busy} onClick={() => decide(a.id, "approve")}>
                      Approve
                    </Button>
                    <Button size="sm" variant="danger" disabled={busy} onClick={() => decide(a.id, "reject")}>
                      Reject
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)_20rem]">
          <Card className="p-2">
            <p className="px-2 pb-1 pt-1 text-xs font-bold uppercase tracking-wide text-faint">Queue (priority → age)</p>
            {!queue ? (
              <div className="p-2">
                <Spinner />
              </div>
            ) : queue.length === 0 ? (
              <Empty icon="🌼" title="Queue is empty">
                No one is waiting for an agent.
              </Empty>
            ) : (
              <ul className="space-y-1">
                {queue.map((q) => (
                  <li key={q.id}>
                    <button
                      onClick={() => setSelected(q.id)}
                      className={cx("w-full rounded-2xl px-2.5 py-2 text-left transition hover:bg-surface-2", selected === q.id && "bg-butter text-user-ink")}
                    >
                      <span className="flex items-center gap-1.5">
                        <Badge tone={PRIORITY_TONE[q.priority]}>{q.priority}</Badge>
                        <span className="line-clamp-1 text-sm font-bold">{q.title}</span>
                      </span>
                      <span className="mt-1 block text-xs text-muted">
                        {q.user?.name} · {q.category}
                        {q.sentiment === "negative" && " · 😟 frustrated"}
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-1">
                        <StatusBadge map={CONV_STATUS} value={q.status} />
                        <Sla dueAt={q.dueAt} responded={q.responded} now={now} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="flex min-h-[65vh] flex-col p-0">
            {!selected || !conv ? (
              <div className="grid flex-1 place-items-center">{selected ? <Spinner /> : <Empty icon="👈" title="Pick a conversation from the queue" />}</div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-border px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate font-extrabold">{conv.title}</p>
                    <p className="text-xs text-muted">
                      {conv.requester?.name} &lt;{conv.requester?.email}&gt; · {conv.requester?.department}
                      {conv.escalationReason && ` · reason: ${conv.escalationReason}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <StatusBadge map={CONV_STATUS} value={conv.status} />
                    {conv.status === "waiting_agent" && (
                      <Button size="sm" variant="primary" disabled={busy} onClick={() => op("takeover")}>
                        Take over
                      </Button>
                    )}
                    {(conv.status === "agent" || conv.status === "waiting_agent") && (
                      <Button size="sm" disabled={busy} onClick={() => op("handback")}>
                        Hand back to AI
                      </Button>
                    )}
                    {conv.status !== "resolved" && (
                      <Button size="sm" variant="mint" disabled={busy} onClick={() => op("resolve")}>
                        ✓ Resolve
                      </Button>
                    )}
                  </div>
                </div>
                <div className="max-h-[55vh] flex-1 space-y-3 overflow-y-auto px-4 py-3">
                  {conv.messages.map((m) =>
                    m.role === "system" ? (
                      <p key={m.id} className="mx-auto max-w-[90%] rounded-full bg-surface-2 px-3 py-1 text-center text-xs text-muted">
                        {m.content}
                      </p>
                    ) : (
                      <div key={m.id} className={cx("flex", m.role === "user" ? "justify-start" : "justify-end")}>
                        <div
                          className={cx(
                            "max-w-[85%] rounded-3xl px-4 py-2 text-sm",
                            m.role === "user" ? "rounded-bl-md bg-user-bubble text-user-ink" : m.role === "agent" ? "rounded-br-md border-2 border-mint bg-surface" : "rounded-br-md border-2 border-border bg-surface-2",
                          )}
                        >
                          <p className="mb-0.5 text-[11px] font-bold opacity-70">
                            {m.role === "user" ? conv.requester?.name : m.role === "agent" ? m.authorName : "AI assistant"} · {timeAgo(m.createdAt, now)}
                          </p>
                          <RichText text={m.content} />
                          {m.feedback && <p className="mt-1 text-xs">{m.feedback.rating === "up" ? "👍" : "👎"} {m.feedback.comment}</p>}
                        </div>
                      </div>
                    ),
                  )}
                  <div ref={endRef} />
                </div>
                <form onSubmit={sendReply} className="flex gap-2 border-t-2 border-border p-3">
                  <textarea
                    rows={2}
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    disabled={!mine}
                    aria-label="Reply"
                    placeholder={mine ? "Reply to the employee…" : "Take over the conversation to reply"}
                    className={cx(inputCls, "flex-1")}
                  />
                  <Button variant="primary" disabled={!mine || busy || !reply.trim()} type="submit">
                    Send
                  </Button>
                </form>
              </>
            )}
          </Card>

          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-extrabold">✨ Copilot</h2>
              {selected && (
                <Button size="sm" variant="ghost" onClick={() => loadCopilot(selected)} disabled={copilotLoading}>
                  ↻
                </Button>
              )}
            </div>
            {!selected ? (
              <p className="text-sm text-muted">Suggestions appear for the selected conversation.</p>
            ) : copilotLoading && !copilot ? (
              <Spinner label="Drafting…" />
            ) : copilot ? (
              <>
                <div>
                  <p className="mb-1 text-xs font-bold text-muted">Suggested reply ({copilot.model})</p>
                  <div className="max-h-60 overflow-y-auto whitespace-pre-wrap rounded-2xl bg-butter p-3 text-sm text-user-ink">{copilot.draft}</div>
                  <Button size="sm" variant="primary" className="mt-2" disabled={!mine} onClick={() => setReply(copilot.draft)}>
                    Use draft
                  </Button>
                  {!mine && <p className="mt-1 text-xs text-faint">Take over to use drafts.</p>}
                </div>
                <div>
                  <p className="mb-1 text-xs font-bold text-muted">Relevant KB articles</p>
                  <ul className="space-y-2">
                    {copilot.articles.map((a) => (
                      <li key={a.n}>
                        <details className="rounded-2xl bg-surface-2 p-2 text-sm">
                          <summary className="cursor-pointer font-semibold">
                            {a.title.replace(/ SOP$/, "")} › {a.section}
                          </summary>
                          <p className="mt-1 whitespace-pre-wrap text-xs">{a.text}</p>
                        </details>
                      </li>
                    ))}
                  </ul>
                </div>
              </>
            ) : (
              <p className="text-sm text-muted">No suggestions available.</p>
            )}
          </Card>
        </div>
      )}
    </main>
  );
}

export default function AgentPage() {
  return <RequireRole roles={["agent", "admin"]}>{(user) => <Desk user={user} />}</RequireRole>;
}

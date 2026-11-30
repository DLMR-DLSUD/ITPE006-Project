"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/components/api";
import { RequireRole } from "@/components/session";
import { RichText } from "@/components/rich-text";
import { Badge, Button, Card, CONV_STATUS, cx, Empty, ErrorNote, Icon, IconButton, inputCls, PageHeader, PRIORITY_TONE, LogoMark, Spinner, StatusBadge, Tabs, timeAgo } from "@/components/ui";
import { Avatar } from "@/components/app-shell";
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
  if (responded) return <Badge tone="good" dot>Responded</Badge>;
  const ms = new Date(dueAt).getTime() - now;
  const m = Math.floor(Math.abs(ms) / 60000);
  const s = Math.floor((Math.abs(ms) % 60000) / 1000);
  const txt = `${m}:${String(s).padStart(2, "0")}`;
  return ms < 0 ? <Badge tone="bad" dot>SLA breached +{txt}</Badge> : <Badge tone={ms < 5 * 60000 ? "warn" : "muted"}><Icon name="clock" size={13} /> <span className="tabular">{txt}</span> left</Badge>;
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
  const listRef = useRef<HTMLDivElement>(null);
  const convRef = useRef<HTMLElement>(null);

  /** Open a conversation; on phones/tablets the queue hides and the conversation fills the view. */
  const open = useCallback((id: string | null) => {
    setSelected(id);
    if (!id) {
      setConv(null);
      setCopilot(null);
    }
    if (id && window.matchMedia("(max-width: 1023px)").matches) {
      setTimeout(() => convRef.current?.scrollIntoView({ block: "start" }), 0);
    }
  }, []);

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
      if (c) open(c);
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
  }, [loadQueue, loadApprovals, open]);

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

  // keep the newest message in view by scrolling the transcript only (not the whole page)
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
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
  const selectedItem = queue?.find((q) => q.id === selected);
  const lastMeta = conv?.messages.filter((m) => m.role === "assistant" && m.meta).at(-1)?.meta;
  const intent = conv?.classification ?? lastMeta?.intent;
  const confidence = lastMeta?.confidence;

  return (
    <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-5 px-4 pb-6 pt-2 sm:px-6">
      <PageHeader title="Agent workspace" subtitle="Escalations land here live. Take over, use Copilot suggestions, then resolve or hand back to the AI.">
        <Tabs
          tabs={[
            { id: "queue", label: "Escalations", count: waiting, icon: "headset" },
            { id: "approvals", label: "Approvals", count: approvals?.length ?? 0, icon: "check" },
          ]}
          value={tab}
          onChange={setTab}
        />
      </PageHeader>
      {error && <ErrorNote error={error} />}

      {tab === "approvals" ? (
        <Card>
          <h2 className="text-lg font-medium">Access requests waiting for approval</h2>
          <p className="mb-4 text-sm text-muted">You approve as the requester&apos;s manager delegate. Requesters are emailed and see the decision in chat.</p>
          {!approvals ? (
            <Spinner />
          ) : approvals.length === 0 ? (
            <Empty title="All caught up">No access requests are waiting.</Empty>
          ) : (
            <ul className="space-y-3">
              {approvals.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-panel/60 p-4">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-salmon-tint text-salmon-ink">
                      <Icon name="package" size={20} />
                    </span>
                    <div className="min-w-0">
                      <p className="font-medium">
                        {a.title} <span className="font-mono text-xs font-normal text-muted">{a.externalKey ?? a.id}</span>
                      </p>
                      <p className="text-sm text-muted">
                        {a.requester?.name} · {a.requester?.department} · {timeAgo(a.createdAt, now)}
                      </p>
                      <p className="mt-1 text-sm">{a.description}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input className={cx(inputCls, "w-full rounded-full sm:w-48")} placeholder="Note (optional)" value={notes[a.id] ?? ""} onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })} />
                    <Button size="sm" variant="mint" disabled={busy} onClick={() => decide(a.id, "approve")}>
                      <Icon name="check" size={16} /> Approve
                    </Button>
                    <Button size="sm" variant="danger" disabled={busy} onClick={() => decide(a.id, "reject")}>
                      <Icon name="x" size={16} /> Reject
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:h-[calc(100dvh-180px)] lg:min-h-[560px] lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)_340px]">
          {/* queue */}
          <section className={cx("min-h-0 flex-col rounded-[20px] border border-border bg-panel/60", selected ? "hidden lg:flex" : "flex")} aria-label="Escalated tickets">
            <div className="flex items-center justify-between px-4 pb-2 pt-4">
              <h2 className="text-sm font-medium">Queue</h2>
              <span className="text-xs text-muted">priority → age</span>
            </div>
            <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-2 pb-2">
              {!queue ? (
                <div className="p-3">
                  <Spinner />
                </div>
              ) : queue.length === 0 ? (
                <Empty title="Queue is empty">No one is waiting for an agent.</Empty>
              ) : (
                <ul className="space-y-2">
                  {queue.map((q) => (
                    <li key={q.id}>
                      <button
                        onClick={() => open(q.id)}
                        aria-current={selected === q.id ? "true" : undefined}
                        className={cx(
                          "w-full rounded-2xl border p-3 text-left transition-colors",
                          selected === q.id ? "border-salmon-light bg-surface shadow-soft ring-2 ring-salmon-light" : "border-transparent bg-surface/70 hover:border-border hover:bg-surface",
                        )}
                      >
                        <span className="flex items-center gap-2">
                          <Badge tone={PRIORITY_TONE[q.priority]}>{q.priority}</Badge>
                          <span className="line-clamp-1 text-sm font-medium">{q.title}</span>
                        </span>
                        <span className="mt-1.5 block truncate text-xs text-muted">
                          {q.user?.name} · {q.category}
                          {q.sentiment === "negative" && " · frustrated"}
                        </span>
                        <span className="mt-2 flex flex-wrap items-center gap-1.5">
                          <StatusBadge map={CONV_STATUS} value={q.status} />
                          <Sla dueAt={q.dueAt} responded={q.responded} now={now} />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          {/* live conversation */}
          <section
            ref={convRef}
            className={cx(
              // phones/tablets: a screen-tall panel so the reply box stays visible; desktop: fills the grid row
              "h-[calc(100dvh-4.5rem)] min-h-[420px] scroll-mt-2 flex-col rounded-[20px] border border-border bg-surface shadow-soft lg:h-auto lg:min-h-0",
              selected ? "flex" : "hidden lg:flex",
            )}
            aria-label="Conversation"
          >
            {!selected || !conv ? (
              <div className="grid flex-1 place-items-center">{selected ? <Spinner /> : <Empty title="Pick a conversation from the queue">The full AI transcript and Copilot suggestions appear here.</Empty>}</div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border px-3 py-3 sm:px-5">
                  {/* min width: when the actions don't fit next to a readable title, they wrap below it */}
                  <div className="flex min-w-[min(100%,14rem)] flex-1 items-center gap-1">
                    <IconButton icon="arrowLeft" label="Back to queue" className="-ml-1 lg:hidden" onClick={() => open(null)} />
                    <div className="min-w-0">
                    <p className="truncate font-medium">{conv.title}</p>
                    <p className="truncate text-xs text-muted">
                      {conv.requester?.name} · {conv.requester?.department}
                      {conv.escalationReason && ` · ${conv.escalationReason}`}
                    </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge map={CONV_STATUS} value={conv.status} />
                    {conv.status === "waiting_agent" && (
                      <Button size="sm" variant="primary" disabled={busy} onClick={() => op("takeover")}>
                        Take over
                      </Button>
                    )}
                    {(conv.status === "agent" || conv.status === "waiting_agent") && (
                      <Button size="sm" disabled={busy} onClick={() => op("handback")}>
                        <LogoMark size={14} /> Hand back to AI
                      </Button>
                    )}
                    {conv.status !== "resolved" && (
                      <Button size="sm" variant="mint" disabled={busy} onClick={() => op("resolve")}>
                        <Icon name="check" size={16} /> Resolve
                      </Button>
                    )}
                  </div>
                </div>
                <div ref={listRef} className="scrollbar-thin min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-4 sm:px-5 sm:py-5">
                  {conv.messages.map((m) => {
                    if (m.role === "system")
                      return (
                        <p key={m.id} className="mx-auto w-fit max-w-[90%] rounded-full bg-panel px-4 py-1.5 text-center text-xs text-muted">
                          {m.content}
                        </p>
                      );
                    if (m.role === "user")
                      return (
                        <div key={m.id} className="flex gap-3">
                          <Avatar name={conv.requester?.name ?? "User"} size={28} />
                          <div className="min-w-0 max-w-[85%]">
                            <p className="mb-1 text-[11px] text-muted">
                              {conv.requester?.name} · {timeAgo(m.createdAt, now)}
                            </p>
                            <div className="whitespace-pre-wrap break-words rounded-[18px] rounded-tl-md border border-border bg-panel px-4 py-2.5 text-sm">{m.content}</div>
                          </div>
                        </div>
                      );
                    const agent = m.role === "agent";
                    return (
                      <div key={m.id} className={cx("flex gap-3", agent && "flex-row-reverse")}>
                        {agent ? (
                          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-salmon-light text-salmon-ink">
                            <Icon name="headset" size={14} />
                          </span>
                        ) : (
                          <LogoMark size={24} className="mt-0.5" />
                        )}
                        <div className={cx("min-w-0 max-w-[85%]", agent && "text-right")}>
                          <p className="mb-1 text-[11px] text-muted">
                            {agent ? m.authorName : "AI-HAS IT"} · {timeAgo(m.createdAt, now)}
                            {m.meta && ` · ${Math.round(m.meta.confidence * 100)}%`}
                          </p>
                          <div className={cx("text-left text-sm", agent ? "rounded-[18px] rounded-tr-md bg-salmon-tint px-4 py-2.5" : "")}>
                            <RichText text={m.content} />
                          </div>
                          {m.feedback && (
                            <p className="mt-1 inline-flex items-center gap-1 text-xs text-muted">
                              <Icon name={m.feedback.rating === "up" ? "thumbsUp" : "thumbsDown"} size={13} /> {m.feedback.comment}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <form onSubmit={sendReply} className="p-2 sm:p-3">
                  <div className="flex items-end gap-2 rounded-[28px] border border-border bg-surface p-2 shadow-soft focus-within:border-salmon-light">
                    <textarea
                      rows={2}
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                      disabled={!mine}
                      aria-label="Reply"
                      placeholder={mine ? "Reply to the employee…" : "Take over the conversation to reply"}
                      className="scrollbar-thin min-w-0 flex-1 resize-none bg-transparent px-3 py-2 text-sm outline-none disabled:cursor-not-allowed"
                    />
                    <button
                      type="submit"
                      disabled={!mine || busy || !reply.trim()}
                      aria-label="Send reply"
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-salmon-deep text-white transition hover:bg-salmon-deep-hover disabled:bg-chip disabled:text-placeholder"
                    >
                      <Icon name="send" size={20} strokeWidth={2} />
                    </button>
                  </div>
                </form>
              </>
            )}
          </section>

          {/* copilot */}
          <aside className={cx("scrollbar-thin min-h-0 space-y-4 overflow-y-auto rounded-[20px] border border-border bg-panel/60 p-4 lg:col-span-2 xl:col-span-1", !selected && "hidden lg:block")} aria-label="AI Copilot">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-medium">
                <LogoMark size={18} thinking={copilotLoading} /> AI Copilot
              </h2>
              {selected && <IconButton icon="refresh" label="Refresh suggestions" size={34} iconSize={17} onClick={() => loadCopilot(selected)} disabled={copilotLoading} />}
            </div>
            {!selected || !conv ? (
              <p className="text-sm text-muted">Select a conversation to see intent, confidence, a suggested reply and relevant KB articles.</p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-2xl bg-surface p-3">
                    <p className="text-xs text-muted">Detected intent</p>
                    <p className="mt-0.5 text-sm font-medium capitalize">{intent ? intent.intent.replace(/_/g, " ") : "—"}</p>
                    {intent && (
                      <p className="mt-1 text-xs text-muted">
                        {intent.category} · {intent.priority}
                      </p>
                    )}
                  </div>
                  <div className="rounded-2xl bg-surface p-3">
                    <p className="text-xs text-muted">AI confidence</p>
                    <p className="tabular mt-0.5 text-sm font-medium">{confidence !== undefined ? `${Math.round(confidence * 100)}%` : "—"}</p>
                    {confidence !== undefined && (
                      <div className="mt-2 h-1.5 rounded-full bg-border" aria-hidden>
                        <div className="h-1.5 rounded-full bg-salmon-deep" style={{ width: `${Math.round(confidence * 100)}%` }} />
                      </div>
                    )}
                  </div>
                </div>

                <div className="rounded-2xl bg-surface p-3">
                  <p className="mb-2 text-xs text-muted">Suggested reply{copilot ? ` · ${copilot.model}` : ""}</p>
                  {copilotLoading && !copilot ? (
                    <Spinner label="Drafting…" />
                  ) : copilot ? (
                    <>
                      <div className="scrollbar-thin max-h-56 overflow-y-auto whitespace-pre-wrap rounded-xl border-l-4 border-salmon bg-panel p-3 text-sm">{copilot.draft}</div>
                      <div className="mt-2 flex items-center gap-2">
                        <Button size="sm" variant="tonal" disabled={!mine} onClick={() => setReply(copilot.draft)}>
                          Use draft
                        </Button>
                        {!mine && <span className="text-xs text-muted">Take over to use drafts.</span>}
                      </div>
                    </>
                  ) : (
                    <p className="text-sm text-muted">No suggestion available.</p>
                  )}
                </div>

                {copilot && copilot.articles.length > 0 && (
                  <div>
                    <p className="mb-2 px-1 text-xs text-muted">Retrieved KB articles</p>
                    <ul className="space-y-2">
                      {copilot.articles.map((a) => (
                        <li key={a.n}>
                          <details className="group rounded-2xl bg-surface p-3 text-sm">
                            <summary className="flex cursor-pointer list-none items-start gap-2">
                              <Icon name="file" size={16} className="mt-0.5 text-salmon-ink" />
                              <span className="min-w-0 flex-1">
                                <span className="block font-medium">{a.title}</span>
                                <span className="block text-xs text-muted">{a.section}</span>
                              </span>
                              <Icon name="chevronDown" size={16} className="mt-0.5 text-muted transition group-open:rotate-180" />
                            </summary>
                            <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-muted">{a.text}</p>
                          </details>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="rounded-2xl bg-surface p-3 text-sm">
                  <p className="mb-2 text-xs text-muted">Requester</p>
                  <div className="flex items-center gap-3">
                    <Avatar name={conv.requester?.name ?? "User"} size={36} />
                    <div className="min-w-0">
                      <p className="truncate font-medium">{conv.requester?.name ?? "Unknown"}</p>
                      <p className="truncate text-xs text-muted">{conv.requester?.email}</p>
                    </div>
                  </div>
                  <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                    <dt className="text-muted">Department</dt>
                    <dd>{conv.requester?.department ?? "—"}</dd>
                    <dt className="text-muted">Sentiment</dt>
                    <dd className="capitalize">{selectedItem?.sentiment ?? intent?.sentiment ?? "—"}</dd>
                    {conv.escalationReason && (
                      <>
                        <dt className="text-muted">Escalated</dt>
                        <dd>{conv.escalationReason}</dd>
                      </>
                    )}
                  </dl>
                </div>
              </>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}

export default function AgentPage() {
  return <RequireRole roles={["agent", "admin"]}>{(user) => <Desk user={user} />}</RequireRole>;
}

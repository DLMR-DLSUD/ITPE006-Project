"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, streamSSE } from "./api";
import { RichText } from "./rich-text";
import { Badge, Button, CONV_STATUS, cx, ErrorNote, inputCls, StatusBadge, timeAgo } from "./ui";
import type { Citation, Conversation, Message, ProposedAction, PublicUser } from "@/lib/types";

type ConvView = Conversation & { agentName?: string };
interface ConvListItem {
  id: string;
  title: string;
  status: Conversation["status"];
  updatedAt: string;
  lastMessage: string;
}

const QUICK = [
  { label: "Reset password", text: "I forgot my password, please reset it" },
  { label: "VPN diagnostics", text: "My VPN is not connecting on Windows, error 809" },
  { label: "Request software", text: "I need access to Tableau for the quarterly sales dashboard" },
  { label: "Check ticket status", text: "What's the status of my tickets?" },
];

const ACTION_LABEL: Record<ProposedAction["type"], string> = {
  reset_password: "Password reset",
  unlock_account: "Account unlock",
  request_software_access: "Access request",
  create_ticket: "Support ticket",
  escalate_to_human: "Human handoff",
  get_ticket_status: "Ticket status",
  run_vpn_diagnostics: "VPN diagnostics",
};

const FIELD_LABEL: Record<string, string> = {
  user_email: "Account",
  software_name: "Software / resource",
  justification: "Business justification",
  title: "Title",
  description: "Description",
  category: "Category",
  priority: "Priority",
  reason: "Reason",
};

const ENUMS: Record<string, string[]> = {
  priority: ["P1", "P2", "P3", "P4"],
  category: ["account", "network", "hardware", "software", "email", "access", "security", "general"],
};

const ACTION_STATUS: Record<ProposedAction["status"], [string, "accent" | "muted" | "good" | "warn" | "bad" | "peach"]> = {
  proposed: ["Needs your confirmation", "accent"],
  executing: ["Working…", "peach"],
  cancelled: ["Cancelled", "muted"],
  completed: ["Done", "good"],
  failed: ["Failed", "bad"],
  pending_approval: ["Waiting for approval", "warn"],
  approved: ["Approved", "good"],
  rejected: ["Rejected", "bad"],
};

function ActionCard({ action, user, onDecide }: { action: ProposedAction; user: PublicUser; onDecide: (a: ProposedAction, d: "confirm" | "cancel", edits: Record<string, string>) => Promise<void> }) {
  const [edits, setEdits] = useState<Record<string, string>>(action.args);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editable = action.status === "proposed";
  const [label, tone] = ACTION_STATUS[action.status];

  const decide = async (d: "confirm" | "cancel") => {
    setBusy(true);
    setError("");
    try {
      await onDecide(action, d, edits);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 rounded-2xl border-2 border-border bg-surface-2 p-3 text-sm">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <span className="font-bold">{ACTION_LABEL[action.type]}</span>
        <Badge tone={tone}>{label}</Badge>
      </div>
      {editable ? <p className="font-semibold">{action.confirmPrompt}</p> : null}
      <p className="text-muted">{action.summary}</p>
      {editable && (
        <div className="mt-3 grid gap-2">
          {Object.keys(action.args)
            .filter((k) => !(k === "user_email" && user.role === "employee") && k !== "reason")
            .map((k) => (
              <label key={k} className="grid gap-1">
                <span className="text-xs font-semibold text-muted">{FIELD_LABEL[k] ?? k}</span>
                {ENUMS[k] ? (
                  <select value={edits[k]} onChange={(e) => setEdits({ ...edits, [k]: e.target.value })} className={inputCls}>
                    {ENUMS[k].map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                ) : k === "description" || k === "justification" ? (
                  <textarea
                    value={edits[k]}
                    rows={2}
                    placeholder={k === "justification" ? "Why do you need it? (required)" : ""}
                    onChange={(e) => setEdits({ ...edits, [k]: e.target.value })}
                    className={inputCls}
                  />
                ) : (
                  <input value={edits[k]} onChange={(e) => setEdits({ ...edits, [k]: e.target.value })} className={inputCls} />
                )}
              </label>
            ))}
          <div className="mt-1 flex flex-wrap gap-2">
            <Button variant="primary" disabled={busy} onClick={() => decide("confirm")}>
              {busy ? "Working…" : "Confirm"}
            </Button>
            <Button disabled={busy} onClick={() => decide("cancel")}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-xs font-semibold text-bad">{error}</p>}
      {action.result && (
        <div className="mt-2 border-t-2 border-border pt-2">
          <RichText text={action.result} />
        </div>
      )}
    </div>
  );
}

function Feedback({ msg, onRate }: { msg: Message; onRate: (m: Message, r: "up" | "down", comment?: string) => Promise<void> }) {
  const [commenting, setCommenting] = useState(false);
  const [comment, setComment] = useState("");
  if (msg.feedback) {
    return (
      <p className="mt-2 text-xs text-muted">
        {msg.feedback.rating === "up" ? "💚 Thanks! Marked as solved." : "Thanks for the feedback. Try “Talk to a human” if you still need help."}
      </p>
    );
  }
  return (
    <div className="mt-2 text-xs">
      {!commenting ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted">Did this help?</span>
          <Button size="sm" variant="mint" onClick={() => onRate(msg, "up")} aria-label="Helpful">
            👍 Yes
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setCommenting(true)} aria-label="Not helpful">
            👎 No
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="What was missing? (optional)" className={cx(inputCls, "max-w-xs py-1")} maxLength={500} />
          <Button size="sm" variant="primary" onClick={() => onRate(msg, "down", comment)}>
            Send
          </Button>
        </div>
      )}
    </div>
  );
}

export function Chat({ user, compact = false }: { user: PublicUser; compact?: boolean }) {
  const [list, setList] = useState<ConvListItem[]>([]);
  const [conv, setConv] = useState<ConvView | null>(null);
  const [actions, setActions] = useState<Record<string, ProposedAction>>({});
  const [input, setInput] = useState("");
  const [pendingUser, setPendingUser] = useState<string | null>(null);
  const [streaming, setStreaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [source, setSource] = useState<Citation | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const convId = conv?.id ?? null;

  const loadList = useCallback(async () => {
    try {
      const r = await api<{ items: ConvListItem[] }>("/api/v1/conversations?pageSize=30");
      setList(r.items);
    } catch {
      /* sidebar is best-effort */
    }
  }, []);

  const loadConv = useCallback(async (id: string) => {
    const r = await api<{ conversation: ConvView; actions: Record<string, ProposedAction> }>(`/api/v1/conversations/${id}`);
    setConv(r.conversation);
    setActions(r.actions);
  }, []);

  useEffect(() => {
    if (compact) return;
    const t = setTimeout(loadList, 0);
    return () => clearTimeout(t);
  }, [compact, loadList]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [conv?.messages.length, streaming, pendingUser]);

  // live updates while a human is involved or an approval is pending (agents' messages, decisions)
  const needsPolling = conv && (conv.status === "waiting_agent" || conv.status === "agent" || Object.values(actions).some((a) => a.status === "pending_approval"));
  useEffect(() => {
    if (!needsPolling || !convId || busy) return;
    const t = setInterval(() => loadConv(convId).catch(() => undefined), 2500);
    return () => clearInterval(t);
  }, [needsPolling, convId, busy, loadConv]);

  async function send(text: string) {
    const content = text.trim();
    if (!content || busy) return;
    setInput("");
    setError("");
    setBusy(true);
    setPendingUser(content);
    setStreaming("");
    let currentId = convId;
    let accepted = false;
    try {
      await streamSSE("/api/v1/chat", { conversationId: currentId, message: content }, (type, data) => {
        const d = data as Record<string, unknown>;
        if (type === "conversation") {
          const c = d.conversation as { id: string; status: Conversation["status"]; title: string };
          if (!currentId) {
            currentId = c.id;
            setConv({ id: c.id, title: c.title, status: c.status, userId: user.id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messages: [] });
          }
        } else if (type === "user_message") {
          accepted = true;
          setPendingUser(null);
          setConv((prev) => (prev ? { ...prev, messages: [...prev.messages, d.message as Message] } : prev));
        } else if (type === "token") {
          setStreaming((s) => (s ?? "") + (d.text as string));
        } else if (type === "done") {
          const m = d.message as Message | null;
          const acts = d.actions as ProposedAction[];
          setActions((prev) => ({ ...prev, ...Object.fromEntries(acts.map((a) => [a.id, a])) }));
          setConv((prev) => (prev ? { ...prev, status: d.status as Conversation["status"], messages: m ? [...prev.messages, m] : prev.messages } : prev));
          setStreaming(null);
        } else if (type === "error") {
          throw new ApiError(400, (d.error as { code: string }).code, (d.error as { message: string }).message);
        }
      });
    } catch (e) {
      setError((e as Error).message);
      if (!accepted) setInput(content);
    } finally {
      setBusy(false);
      setStreaming(null);
      setPendingUser(null);
      if (currentId) loadConv(currentId).catch(() => undefined);
      if (!compact) loadList();
    }
  }

  async function decide(a: ProposedAction, decision: "confirm" | "cancel", edits: Record<string, string>) {
    const r = await api<{ action: ProposedAction }>(`/api/v1/actions/${a.id}`, { method: "POST", json: { decision, edits } });
    setActions((prev) => ({ ...prev, [a.id]: r.action }));
    if (convId) await loadConv(convId);
    if (!compact) loadList();
  }

  async function rate(m: Message, rating: "up" | "down", comment?: string) {
    if (!convId) return;
    await api(`/api/v1/feedback`, { method: "POST", json: { conversationId: convId, messageId: m.id, rating, comment } });
    await loadConv(convId);
    if (!compact) loadList();
  }

  async function talkToHuman() {
    setError("");
    try {
      if (!convId) return send("I'd like to talk to a human agent");
      await api(`/api/v1/conversations/${convId}/escalate`, { method: "POST" });
      await loadConv(convId);
      if (!compact) loadList();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function markSolved() {
    if (!convId) return;
    await api(`/api/v1/conversations/${convId}/resolve`, { method: "POST" });
    await loadConv(convId);
    if (!compact) loadList();
  }

  function newChat() {
    setConv(null);
    setActions({});
    setSource(null);
    setError("");
  }

  const lastAssistantId = conv?.messages.filter((m) => m.role === "assistant").at(-1)?.id;
  const withHuman = conv?.status === "agent" || conv?.status === "waiting_agent";

  return (
    <div className={cx("mx-auto flex w-full flex-1 gap-4", compact ? "h-dvh p-2" : "max-w-7xl px-4 py-5")}>
      {!compact && (
        <aside className="hidden w-64 shrink-0 md:block">
          <div className="shell-card sticky top-20 border border-border bg-surface p-3">
            <Button variant="primary" className="mb-3 w-full" onClick={newChat}>
              ＋ New chat
            </Button>
            <p className="section-label mb-2 px-1 text-[10px] font-bold text-faint">Conversation log</p>
            <ul className="max-h-[65vh] space-y-1 overflow-y-auto">
              {list.length === 0 && <li className="px-1 py-2 text-sm text-muted">No conversations yet.</li>}
              {list.map((c) => (
                <li key={c.id}>
                  <button
                    onClick={() => loadConv(c.id).catch((e) => setError(e.message))}
                    className={cx("w-full rounded-2xl px-2.5 py-2 text-left text-sm transition hover:bg-surface-2", convId === c.id && "bg-butter text-user-ink")}
                  >
                    <span className="line-clamp-1 font-semibold">{c.title}</span>
                    <span className="mt-0.5 flex items-center justify-between gap-2 text-xs text-muted">
                      <StatusBadge map={CONV_STATUS} value={c.status} />
                      {timeAgo(c.updatedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      )}

      <section className={cx("flex min-w-0 flex-1 flex-col border border-border bg-surface shadow-[0_12px_40px_rgba(32,42,40,0.06)]", compact ? "h-full" : "min-h-[75vh] rounded-xl")}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <p className="section-label mb-1 text-[9px] text-faint">Live assistance / {conv?.id ?? "new request"}</p>
            <h1 className="truncate text-lg font-black tracking-tight">{conv?.title ?? "IT Helpdesk"}</h1>
            <p className="text-xs text-muted">Grounded answers · confirmed actions · human handoff</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {conv && <StatusBadge map={CONV_STATUS} value={conv.status} />}
            {conv && conv.status === "ai" && conv.messages.length > 1 && (
              <Button size="sm" variant="mint" onClick={markSolved}>
                Mark solved
              </Button>
            )}
            {!withHuman && (
              <Button size="sm" onClick={talkToHuman} disabled={busy}>
                🙋 Talk to a human
              </Button>
            )}
            {compact && conv && (
              <Button size="sm" variant="ghost" onClick={newChat}>
                New
              </Button>
            )}
          </div>
        </div>

        {withHuman && (
          <div className={cx("px-4 py-2 text-sm font-semibold", conv!.status === "agent" ? "bg-peach text-user-ink" : "bg-butter text-user-ink")}>
            {conv!.status === "agent" ? `💬 You are now chatting with ${conv!.agentName ?? "an IT agent"}. The assistant is paused.` : "⏳ Waiting for an IT agent to join…"}
          </div>
        )}

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4" aria-live="polite">
          {!conv?.messages.length && !pendingUser && (
            <div className="mx-auto max-w-2xl py-10">
              <p className="section-label text-[10px] text-accent-strong">Service request</p>
              <p className="mt-2 max-w-lg text-2xl font-black tracking-tight">What can we get working for you, {user.name.split(" ")[0]}?</p>
              <div className="mt-6 grid gap-2 sm:grid-cols-2">
                {QUICK.map((q) => (
                  <button
                    key={q.label}
                    onClick={() => send(q.text)}
                    className="group flex items-center justify-between rounded-lg border border-border bg-surface px-4 py-3 text-left text-sm font-bold transition hover:border-foreground hover:shadow-[3px_3px_0_var(--border)]"
                  >
                    <span>{q.label}</span>
                    <span className="text-faint transition group-hover:translate-x-1 group-hover:text-accent" aria-hidden>→</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {conv?.messages.map((m) => {
            if (m.role === "system") {
              return (
                <p key={m.id} className="mx-auto max-w-[90%] rounded-full bg-surface-2 px-3 py-1 text-center text-xs text-muted">
                  {m.content}
                </p>
              );
            }
            if (m.role === "user") {
              return (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[80%] whitespace-pre-wrap rounded-lg rounded-br-sm bg-user-bubble px-4 py-2.5 text-sm text-user-ink shadow-[3px_3px_0_var(--border)]">{m.content}</div>
                </div>
              );
            }
            const isAgent = m.role === "agent";
            return (
              <div key={m.id} className="flex justify-start">
                <div className={cx("max-w-[88%] rounded-lg rounded-bl-sm border px-4 py-3", isAgent ? "border-mint bg-surface" : "border-border bg-surface")}>
                  {isAgent && <p className="mb-1 text-xs font-bold text-good">🧑‍💻 {m.authorName} · IT Service Desk</p>}
                  <RichText text={m.content} onCite={(n) => setSource(m.citations?.find((c) => c.n === n) ?? null)} />
                  {m.actionIds?.map((id) => (actions[id] ? <ActionCard key={id} action={actions[id]} user={user} onDecide={decide} /> : null))}
                  {m.citations && m.citations.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5 border-t-2 border-border pt-2">
                      {m.citations.map((c) => (
                        <button key={c.n} onClick={() => setSource(c)} className="rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent-strong hover:underline">
                          [{c.n}] {c.title.replace(/ SOP$/, "")} › {c.section}
                        </button>
                      ))}
                    </div>
                  )}
                  {m.meta && (
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-faint">
                      <span>{m.meta.intent.intent.replace(/_/g, " ")}</span>
                      <span>{m.meta.intent.priority}</span>
                      <span className="tabular">confidence {Math.round(m.meta.confidence * 100)}%</span>
                      <span className="tabular">{m.meta.latencyMs} ms</span>
                      <span>{m.meta.mode === "llm" ? (m.meta.model ?? "LLM") : "local mode"}</span>
                      {m.meta.guardrails.piiRedacted.length > 0 && <span className="font-semibold text-warn">🛡 PII redacted ({m.meta.guardrails.piiRedacted.join(", ")})</span>}
                      {m.meta.guardrails.injectionBlocked && <span className="font-semibold text-bad">🛡 Prompt injection blocked</span>}
                    </div>
                  )}
                  {m.role === "assistant" && m.id === lastAssistantId && m.meta && m.meta.outcome !== "blocked" && conv?.status !== "waiting_agent" && conv?.status !== "agent" && (
                    <Feedback msg={m} onRate={rate} />
                  )}
                </div>
              </div>
            );
          })}

          {pendingUser && (
            <div className="flex justify-end">
              <div className="max-w-[80%] whitespace-pre-wrap rounded-lg rounded-br-sm bg-user-bubble px-4 py-2.5 text-sm text-user-ink opacity-70">{pendingUser}</div>
            </div>
          )}
          {streaming !== null && (
            <div className="flex justify-start">
              <div className="max-w-[88%] rounded-3xl rounded-bl-md border-2 border-border bg-surface px-4 py-3">
                {streaming ? (
                  <RichText text={streaming} />
                ) : (
                  <span className="flex gap-1" aria-label="Assistant is typing">
                    {[0, 1, 2].map((i) => (
                      <span key={i} className="h-2 w-2 animate-bounce rounded-full bg-coral" style={{ animationDelay: `${i * 0.15}s` }} />
                    ))}
                  </span>
                )}
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {error && (
          <div className="px-4 pb-2">
            <ErrorNote error={error} />
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
          className="flex gap-2 border-t-2 border-border p-3"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            maxLength={2000}
            aria-label="Message"
            placeholder={conv?.status === "agent" ? "Message the agent…" : "Describe your IT issue… (never type your password)"}
            className="min-w-0 flex-1 rounded-md border border-border bg-surface px-4 py-2.5 outline-none focus:border-accent focus:ring-2 focus:ring-accent-soft"
          />
          <Button variant="primary" disabled={busy || !input.trim()} type="submit">
            Send
          </Button>
        </form>
      </section>

      {!compact && (
        <aside className="hidden w-80 shrink-0 xl:block">
          <div className="shell-card sticky top-20 border border-border bg-surface p-4 text-sm">
            <h2 className="section-label mb-3 text-[10px] font-bold text-faint">Source record</h2>
            {source ? (
              <>
                <p className="font-semibold">{source.title}</p>
                <p className="mb-2 text-xs text-muted">
                  {source.section} · {source.file}
                </p>
                <div className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap rounded-2xl bg-surface-2 p-3 text-[13px] leading-relaxed">{source.snippet}</div>
              </>
            ) : (
              <p className="text-muted">Click a citation to see the exact guide section an answer came from.</p>
            )}
          </div>
        </aside>
      )}

      {/* mobile / compact source sheet */}
      {source && (
        <div className={cx("fixed inset-x-3 bottom-3 z-30 rounded-3xl border-2 border-border bg-surface p-4 shadow-lg", !compact && "xl:hidden")}>
          <div className="mb-1 flex items-start justify-between gap-2">
            <p className="font-semibold">
              {source.title} › {source.section}
            </p>
            <button onClick={() => setSource(null)} className="rounded-full px-2 text-muted hover:bg-surface-2" aria-label="Close source">
              ✕
            </button>
          </div>
          <div className="max-h-[40vh] overflow-y-auto whitespace-pre-wrap text-[13px]">{source.snippet}</div>
        </div>
      )}
    </div>
  );
}

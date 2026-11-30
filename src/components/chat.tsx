"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, streamSSE } from "./api";
import { CONVERSATIONS_CHANGED } from "./app-shell";
import { RichText } from "./rich-text";
import { Badge, Button, CONV_STATUS, cx, ErrorNote, Icon, IconButton, inputCls, LogoMark, StatusBadge, type IconName } from "./ui";
import { SLA_MINUTES } from "@/lib/sla";
import type { Citation, Conversation, Message, ProposedAction, PublicUser } from "@/lib/types";

type ConvView = Conversation & { agentName?: string };

const MAX_LEN = 2000;

const SUGGESTIONS: { label: string; text: string; icon: IconName }[] = [
  { label: "Reset my password", text: "I forgot my password, please reset it", icon: "key" },
  { label: "Request software access", text: "I need access to Tableau for the quarterly sales dashboard", icon: "package" },
  { label: "My VPN won't connect", text: "My VPN is not connecting on Windows, error 809", icon: "wifi" },
  { label: "Check my ticket status", text: "What's the status of my tickets?", icon: "ticket" },
];

const ACTION_META: Record<ProposedAction["type"], { label: string; icon: IconName }> = {
  reset_password: { label: "Password reset", icon: "key" },
  unlock_account: { label: "Account unlock", icon: "lock" },
  request_software_access: { label: "Software access request", icon: "package" },
  create_ticket: { label: "Jira ticket", icon: "ticket" },
  escalate_to_human: { label: "Human handoff", icon: "headset" },
  get_ticket_status: { label: "Ticket status", icon: "search" },
  run_vpn_diagnostics: { label: "VPN diagnostics", icon: "wifi" },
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

/* ------------------------------------------------------------------ steps */

type StepState = "done" | "active" | "todo" | "error" | "stopped";

function stepsFor(status: ProposedAction["status"]): { label: string; state: StepState }[] {
  const middle: Partial<Record<ProposedAction["status"], string>> = { pending_approval: "Awaiting approval", approved: "Approved", rejected: "Rejected" };
  const L = ["Verifying", middle[status] ?? "Executing", "Done"];
  const s: Record<ProposedAction["status"], StepState[]> = {
    proposed: ["active", "todo", "todo"],
    executing: ["done", "active", "todo"],
    pending_approval: ["done", "active", "todo"],
    // approval is the last step for access requests: the ticket is resolved and the license assigned
    approved: ["done", "done", "done"],
    completed: ["done", "done", "done"],
    failed: ["done", "error", "todo"],
    cancelled: ["stopped", "todo", "todo"],
    rejected: ["done", "error", "todo"],
  };
  return L.map((label, i) => ({ label, state: s[status][i] }));
}

function Steps({ status }: { status: ProposedAction["status"] }) {
  const steps = stepsFor(status);
  return (
    <ol className="my-3 flex items-center gap-2" aria-label="Progress">
      {steps.map((st, i) => (
        <li key={st.label} className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className={cx(
              "grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-medium",
              st.state === "done" && "bg-salmon text-accent-ink",
              st.state === "active" && "bg-salmon-tint text-salmon-ink ring-2 ring-salmon",
              st.state === "todo" && "bg-chip text-muted",
              st.state === "error" && "bg-bad-soft text-bad",
              st.state === "stopped" && "bg-chip text-muted",
            )}
          >
            {st.state === "done" ? <Icon name="check" size={14} strokeWidth={2.25} /> : st.state === "error" ? <Icon name="x" size={14} strokeWidth={2.25} /> : st.state === "active" ? <span className="h-2 w-2 animate-pulse rounded-full bg-salmon-deep" /> : i + 1}
          </span>
          <span className={cx("truncate text-xs", st.state === "active" ? "font-medium text-salmon-ink" : st.state === "error" ? "text-bad" : st.state === "done" ? "text-foreground" : "text-muted")}>
            {st.label}
            <span className="sr-only"> ({st.state})</span>
          </span>
          {i < steps.length - 1 && <span aria-hidden className={cx("h-px min-w-3 flex-1", steps[i + 1].state === "todo" || steps[i + 1].state === "stopped" ? "bg-border" : "bg-salmon")} />}
        </li>
      ))}
    </ol>
  );
}

/* ------------------------------------------------------------- action card */

function ActionCard({ action, user, onDecide }: { action: ProposedAction; user: PublicUser; onDecide: (a: ProposedAction, d: "confirm" | "cancel", edits: Record<string, string>) => Promise<void> }) {
  const [edits, setEdits] = useState<Record<string, string>>(action.args);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editable = action.status === "proposed";
  const [label, tone] = ACTION_STATUS[action.status];
  const meta = ACTION_META[action.type];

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

  const fields = Object.keys(action.args).filter((k) => !(k === "user_email" && user.role === "employee") && k !== "reason");

  return (
    <div className="rise-in mt-4 rounded-[20px] border border-border bg-surface p-4 shadow-soft">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-salmon-tint text-salmon-ink">
          <Icon name={meta.icon} size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">{editable ? `${meta.label} ready` : meta.label}</p>
            <Badge tone={tone} dot>
              {label}
            </Badge>
          </div>
          <p className="mt-0.5 text-sm text-muted">{editable ? action.confirmPrompt : action.summary}</p>
        </div>
      </div>

      {action.type !== "get_ticket_status" && <Steps status={action.status} />}

      {editable && (
        <div className="grid gap-3">
          {editable && action.summary && <p className="text-sm">{action.summary}</p>}
          {fields.map((k) => (
            <label key={k} className="grid gap-1.5">
              <span className="text-xs font-medium text-muted">{FIELD_LABEL[k] ?? k}</span>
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
          <div className="flex flex-wrap gap-2 pt-1">
            <Button variant="primary" disabled={busy} onClick={() => decide("confirm")}>
              {busy ? "Working…" : "Confirm"}
            </Button>
            <Button disabled={busy} onClick={() => decide("cancel")}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-xs font-medium text-bad">{error}</p>}
      {action.result && (
        <div className="mt-3 rounded-2xl bg-panel px-4 py-3 text-sm">
          <RichText text={action.result} />
        </div>
      )}
    </div>
  );
}

/* --------------------------------------------------------- message actions */

function MessageActions({ msg, canRate, canRegenerate, onRate, onRegenerate }: { msg: Message; canRate: boolean; canRegenerate: boolean; onRate: (m: Message, r: "up" | "down", comment?: string) => Promise<void>; onRegenerate: () => void }) {
  const [commenting, setCommenting] = useState(false);
  const [comment, setComment] = useState("");
  const [copied, setCopied] = useState(false);
  const rated = msg.feedback?.rating;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  };

  return (
    <div className="mt-2">
      <div className="-ml-2 flex flex-wrap items-center gap-0.5">
        {canRate && (
          <>
            <IconButton icon="thumbsUp" label={rated === "up" ? "Marked helpful" : "Helpful"} size={34} iconSize={17} active={rated === "up"} disabled={Boolean(rated)} onClick={() => onRate(msg, "up")} />
            <IconButton icon="thumbsDown" label={rated === "down" ? "Marked not helpful" : "Not helpful"} size={34} iconSize={17} active={rated === "down" || commenting} disabled={Boolean(rated)} onClick={() => setCommenting((c) => !c)} />
          </>
        )}
        <IconButton icon={copied ? "check" : "copy"} label={copied ? "Copied" : "Copy"} size={34} iconSize={17} onClick={copy} />
        {canRegenerate && <IconButton icon="refresh" label="Regenerate" size={34} iconSize={17} onClick={onRegenerate} />}
        {rated && <span className="ml-2 text-xs text-muted">{rated === "up" ? "Thanks — marked as solved." : "Thanks for the feedback. You can ask for a human agent anytime."}</span>}
      </div>
      {commenting && !rated && (
        <form
          className="rise-in mt-2 flex max-w-md items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            onRate(msg, "down", comment).then(() => setCommenting(false));
          }}
        >
          <input autoFocus value={comment} onChange={(e) => setComment(e.target.value)} placeholder="What was missing? (optional)" className={cx(inputCls, "rounded-full")} maxLength={500} />
          <Button size="sm" variant="primary" type="submit">
            Send
          </Button>
        </form>
      )}
    </div>
  );
}

/** Streamed text: each new word mounts with a fade. Markdown is applied once the turn completes. */
function StreamText({ text }: { text: string }) {
  const parts = text.split(/(\s+)/);
  return (
    <p className="whitespace-pre-wrap leading-7">
      {parts.map((p, i) => (/^\s+$/.test(p) ? p : <span key={i} className="word-in">{p}</span>))}
    </p>
  );
}

/* --------------------------------------------------------------- composer */

interface SpeechRec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

function getSpeech(): (new () => SpeechRec) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function Composer({ value, onChange, onSend, busy, placeholder, large, autoFocus }: { value: string; onChange: (v: string) => void; onSend: () => void; busy: boolean; placeholder: string; large?: boolean; autoFocus?: boolean }) {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const recRef = useRef<SpeechRec | null>(null);
  const [listening, setListening] = useState(false);
  const [speechOk, setSpeechOk] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setSpeechOk(Boolean(getSpeech())), 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
  }, [value]);

  useEffect(() => () => recRef.current?.stop(), []);

  const toggleMic = () => {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const Ctor = getSpeech();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = navigator.language || "en-US";
    rec.interimResults = false;
    rec.continuous = false;
    const base = value;
    rec.onresult = (e) => {
      const said = Array.from(e.results)
        .map((r) => r[0]?.transcript ?? "")
        .join(" ")
        .trim();
      if (said) onChange((base ? `${base} ` : "") + said);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => {
      setListening(false);
      setNote("Voice input isn't available here.");
    };
    recRef.current = rec;
    setNote("");
    setListening(true);
    rec.start();
  };

  const attach = async (file: File) => {
    setNote("");
    if (file.size > 512 * 1024) return setNote("That file is too large. Attach a log under 512 KB.");
    const text = (await file.text()).replace(/\r/g, "").trim();
    const header = `\n\n--- ${file.name} (excerpt) ---\n`;
    const room = MAX_LEN - value.length - header.length;
    if (room < 80) return setNote("Your message is too long to add a log excerpt.");
    const excerpt = text.length > room ? text.slice(-room) : text; // keep the end of the log, where errors usually are
    onChange(value + header + excerpt);
    if (text.length > room) setNote(`Added the last ${room} characters of ${file.name}.`);
    taRef.current?.focus();
  };

  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSend();
        }}
        className={cx(
          "flex items-end gap-1 rounded-[32px] border border-border bg-surface p-2 shadow-soft transition focus-within:border-salmon-light focus-within:shadow-lift",
          large && "sm:p-2.5",
        )}
      >
        <IconButton icon="plus" label="Attach a log file (.txt, .log)" onClick={() => fileRef.current?.click()} className="mb-0.5" />
        <input
          ref={fileRef}
          type="file"
          accept=".txt,.log,.csv,.json,text/plain"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) attach(f);
            e.target.value = "";
          }}
        />
        <label className="min-w-0 flex-1">
          <span className="sr-only">Message</span>
          <textarea
            ref={taRef}
            rows={1}
            autoFocus={autoFocus}
            value={value}
            maxLength={MAX_LEN}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onSend();
              }
            }}
            placeholder={placeholder}
            className={cx("scrollbar-thin block w-full resize-none bg-transparent px-2 text-foreground outline-none", large ? "py-[11px] text-base" : "py-[10px] text-[15px]")}
          />
        </label>
        {speechOk && <IconButton icon={listening ? "stop" : "mic"} label={listening ? "Stop dictation" : "Dictate"} active={listening} onClick={toggleMic} className="mb-0.5" />}
        <button
          type="submit"
          disabled={busy || !value.trim()}
          aria-label="Send"
          title="Send"
          className="mb-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-full bg-salmon-deep text-white transition hover:bg-salmon-deep-hover active:bg-salmon-press disabled:bg-chip disabled:text-placeholder"
        >
          <Icon name="send" size={20} strokeWidth={2} />
        </button>
      </form>
      <p className="mt-2 px-4 text-center text-xs text-muted text-balance">
        {/* icon flows inline with the text so it stays attached when the note wraps on narrow screens */}
        <Icon name="shield" size={14} className="mr-1 inline-block -translate-y-px align-middle" />
        {note || "Sensitive info like passwords is automatically redacted."}
      </p>
    </div>
  );
}

/* ----------------------------------------------------------------- banner */

function EscalationBanner({ conv }: { conv: ConvView }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);

  if (conv.status === "agent") {
    return (
      <div className="rise-in flex items-center gap-3 rounded-[20px] border border-salmon-light bg-salmon-tint/60 px-4 py-3 text-sm">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface text-salmon-ink">
          <Icon name="headset" size={18} />
        </span>
        <span>
          You&apos;re now chatting with <b className="font-medium">{conv.agentName ?? "an IT agent"}</b>. AI-HAS is paused while they help you.
        </span>
      </div>
    );
  }
  const priority = conv.classification?.priority ?? "P3";
  const due = new Date(conv.escalatedAt ?? conv.updatedAt).getTime() + SLA_MINUTES[priority] * 60000;
  const left = Math.ceil((due - now) / 60000);
  const wait = left <= 1 ? "any moment now" : left >= 90 ? `about ${Math.round(left / 60)} h` : `about ${left} min`;
  return (
    <div className="rise-in flex items-center gap-3 rounded-[20px] border border-salmon-light bg-salmon-tint/60 px-4 py-3 text-sm" role="status">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface">
        <LogoMark size={18} thinking />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">Connecting you to a human IT agent…</span>
        <span className="block text-muted">
          Estimated wait: {wait} · priority {priority}
        </span>
      </span>
    </div>
  );
}

/* ------------------------------------------------------------ source panel */

function SourcePanel({ source, onClose }: { source: Citation; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true" aria-label="Source">
      <button aria-label="Close source" className="absolute inset-0 bg-scrim/10" onClick={onClose} />
      <aside className="slide-in-right relative flex h-full w-full max-w-[420px] flex-col border-l border-border bg-surface shadow-lift">
        <div className="flex items-start gap-3 border-b border-border px-5 py-4">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-salmon-tint text-salmon-ink">
            <Icon name="file" size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted">Retrieved from the IT knowledge base</p>
            <p className="font-medium">{source.title}</p>
            <p className="text-xs text-muted">
              {source.section} · {source.file}
            </p>
          </div>
          <IconButton icon="x" label="Close" onClick={onClose} />
        </div>
        <div className="scrollbar-thin flex-1 overflow-y-auto p-5">
          <div className="whitespace-pre-wrap rounded-2xl border-l-4 border-salmon bg-panel p-4 text-[14px] leading-relaxed">{source.snippet}</div>
          <p className="mt-3 text-xs text-muted">This is the exact passage the answer was grounded on.</p>
        </div>
      </aside>
    </div>
  );
}

/* -------------------------------------------------------------------- chat */

export function Chat({
  user,
  compact = false,
  conversationId = null,
  onConversationChange,
}: {
  user: PublicUser;
  compact?: boolean;
  /** Conversation to show (from the URL). `null` = new chat. Ignored in compact mode. */
  conversationId?: string | null;
  onConversationChange?: (id: string | null) => void;
}) {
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
  const convIdRef = useRef<string | null>(null);
  useEffect(() => {
    convIdRef.current = convId;
  }, [convId]);

  const notifyList = useCallback(() => {
    if (!compact) window.dispatchEvent(new Event(CONVERSATIONS_CHANGED));
  }, [compact]);

  const loadConv = useCallback(async (id: string) => {
    const r = await api<{ conversation: ConvView; actions: Record<string, ProposedAction> }>(`/api/v1/conversations/${id}`);
    setConv(r.conversation);
    setActions(r.actions);
  }, []);

  const reset = useCallback(() => {
    setConv(null);
    setActions({});
    setSource(null);
    setError("");
  }, []);

  // the URL is the source of truth for which conversation is open
  useEffect(() => {
    if (compact) return;
    const t = setTimeout(() => {
      if (conversationId && conversationId !== convIdRef.current) {
        setSource(null);
        setError("");
        loadConv(conversationId).catch((e) => setError((e as Error).message));
      } else if (!conversationId && convIdRef.current) {
        reset();
      }
    }, 0);
    return () => clearTimeout(t);
  }, [compact, conversationId, loadConv, reset]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [conv?.messages.length, streaming, pendingUser]);

  // live updates while a human is involved or an approval is pending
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
            convIdRef.current = c.id;
            setConv({ id: c.id, title: c.title, status: c.status, userId: user.id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messages: [] });
            onConversationChange?.(c.id);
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
      notifyList();
    }
  }

  async function decide(a: ProposedAction, decision: "confirm" | "cancel", edits: Record<string, string>) {
    const r = await api<{ action: ProposedAction }>(`/api/v1/actions/${a.id}`, { method: "POST", json: { decision, edits } });
    setActions((prev) => ({ ...prev, [a.id]: r.action }));
    if (convId) await loadConv(convId);
    notifyList();
  }

  async function rate(m: Message, rating: "up" | "down", comment?: string) {
    if (!convId) return;
    await api(`/api/v1/feedback`, { method: "POST", json: { conversationId: convId, messageId: m.id, rating, comment } });
    await loadConv(convId);
    notifyList();
  }

  async function talkToHuman() {
    setError("");
    try {
      if (!convId) return send("I'd like to talk to a human agent");
      await api(`/api/v1/conversations/${convId}/escalate`, { method: "POST" });
      await loadConv(convId);
      notifyList();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function markSolved() {
    if (!convId) return;
    await api(`/api/v1/conversations/${convId}/resolve`, { method: "POST" });
    await loadConv(convId);
    notifyList();
  }

  function newChat() {
    reset();
    onConversationChange?.(null);
  }

  const messages = conv?.messages ?? [];
  const lastAssistant = messages.filter((m) => m.role === "assistant").at(-1);
  const withHuman = conv?.status === "agent" || conv?.status === "waiting_agent";
  const empty = !messages.length && !pendingUser && streaming === null;
  const firstName = user.name.split(" ")[0];
  // agents are the humans in the queue: escalating would put them in their own queue
  const canTalkToHuman = user.role !== "agent";
  const placeholder = conv?.status === "agent" ? "Message the IT agent…" : "Ask AI-HAS IT…";

  const regenerate = () => {
    if (!lastAssistant) return;
    const idx = messages.findIndex((m) => m.id === lastAssistant.id);
    const prevUser = messages.slice(0, idx).reverse().find((m) => m.role === "user");
    if (prevUser) send(prevUser.content);
  };

  /* ------------------------------------------------ empty state (screen 1) */
  if (empty && !conv) {
    return (
      <div className={cx("relative flex flex-1 flex-col", compact && "h-dvh")}>
        <div aria-hidden className="ai-glow pointer-events-none absolute inset-0" />
        {compact && (
          <div className="relative flex items-center justify-between px-3 py-2">
            <span className="flex items-center gap-2 text-sm font-medium">
              <LogoMark size={18} /> AI-HAS IT
            </span>
          </div>
        )}
        <div className="relative mx-auto flex w-full max-w-[800px] flex-1 flex-col justify-center px-4 pb-10 pt-6 sm:pb-16">
          <div className="rise-in mb-8 sm:mb-10">
            <LogoMark size={compact ? 28 : 40} />
            <h1 className={cx("mt-4 font-normal leading-[1.15] tracking-tight text-foreground", compact ? "text-[28px]" : "text-[34px] sm:text-[44px] lg:text-[48px]")}>
              Hi, {firstName}. How can <span className="gradient-text">IT help</span> you today?
            </h1>
          </div>
          <Composer value={input} onChange={setInput} onSend={() => send(input)} busy={busy} placeholder="Ask AI-HAS IT…" large autoFocus={!compact} />
          {error && (
            <div className="mt-3">
              <ErrorNote error={error} />
            </div>
          )}
          <div className="mt-6 flex flex-wrap gap-2">
            {SUGGESTIONS.map((s, i) => (
              <button
                key={s.label}
                onClick={() => send(s.text)}
                disabled={busy}
                style={{ animationDelay: `${80 + i * 50}ms` }}
                className="rise-in inline-flex h-10 items-center gap-2 rounded-full border border-border bg-surface/80 px-4 text-sm text-foreground shadow-soft transition-colors hover:border-salmon-light hover:bg-salmon-tint disabled:opacity-50"
              >
                <Icon name={s.icon} size={18} className="text-salmon-ink" />
                {s.label}
              </button>
            ))}
          </div>
          {canTalkToHuman && (
            <p className="mt-8 text-sm text-muted">
              Prefer a person?{" "}
              <button onClick={talkToHuman} className="inline-flex min-h-10 items-center font-medium text-salmon-ink underline-offset-4 hover:underline">
                Talk to a human agent
              </button>
            </p>
          )}
        </div>
      </div>
    );
  }

  /* --------------------------------------------- conversation (screen 2) */
  return (
    <div className={cx("flex min-h-0 flex-1 flex-col", compact && "h-dvh")}>
      <div className="flex shrink-0 items-center gap-2 border-b border-border/70 px-3 py-2 sm:px-6">
        {compact && <LogoMark size={18} />}
        <h1 className="min-w-0 flex-1 truncate text-[15px] font-medium">{conv?.title ?? "New conversation"}</h1>
        {conv && <StatusBadge map={CONV_STATUS} value={conv.status} />}
        {conv && conv.status === "ai" && conv.messages.length > 1 && (
          <Button size="sm" variant="ghost" onClick={markSolved}>
            <Icon name="check" size={16} />
            <span className="hidden sm:inline">Mark solved</span>
          </Button>
        )}
        {canTalkToHuman && !withHuman && conv?.status !== "resolved" && (
          <Button size="sm" variant="tonal" onClick={talkToHuman} disabled={busy}>
            <Icon name="headset" size={16} />
            <span className="hidden sm:inline">Talk to a human</span>
          </Button>
        )}
        {compact && <IconButton icon="plus" label="New chat" size={34} iconSize={18} onClick={newChat} />}
      </div>

      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto" aria-live="polite">
        <div className="mx-auto w-full max-w-[800px] space-y-7 px-4 py-6 sm:px-6">
          {withHuman && conv && <EscalationBanner conv={conv} />}

          {messages.map((m) => {
            if (m.role === "system") {
              return (
                <p key={m.id} className="mx-auto w-fit max-w-[90%] rounded-full bg-panel px-4 py-1.5 text-center text-xs text-muted">
                  {m.content}
                </p>
              );
            }
            if (m.role === "user") {
              return (
                <div key={m.id} className="rise-in flex justify-end">
                  <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-[20px] rounded-tr-md bg-user-bubble px-4 py-2.5 text-[15px] leading-relaxed text-user-ink">{m.content}</div>
                </div>
              );
            }
            const isAgent = m.role === "agent";
            const isLast = m.id === lastAssistant?.id;
            return (
              <div key={m.id} className="rise-in flex gap-3 sm:gap-4">
                <div className="pt-0.5">
                  {isAgent ? (
                    <span className="grid h-8 w-8 place-items-center rounded-full bg-salmon-light text-salmon-ink" aria-hidden>
                      <Icon name="headset" size={16} />
                    </span>
                  ) : (
                    <span className="grid h-8 w-8 place-items-center" aria-hidden>
                      <LogoMark size={24} />
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1 text-[15px] leading-7">
                  {isAgent && <p className="mb-1 text-xs font-medium text-salmon-ink">{m.authorName} · IT Service Desk</p>}
                  <RichText text={m.content} onCite={(n) => setSource(m.citations?.find((c) => c.n === n) ?? null)} />
                  {m.actionIds?.map((id) => (actions[id] ? <ActionCard key={id} action={actions[id]} user={user} onDecide={decide} /> : null))}

                  {m.citations && m.citations.length > 0 && (
                    <div className="mt-4">
                      <p className="mb-2 text-xs font-medium text-muted">Sources</p>
                      <div className="flex flex-wrap gap-2">
                        {m.citations.map((c) => (
                          <button
                            key={c.n}
                            onClick={() => setSource(c)}
                            className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-full border border-border bg-panel px-3 text-xs text-foreground transition-colors hover:border-salmon-light hover:bg-salmon-tint"
                          >
                            <span className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-salmon-light text-[11px] font-medium text-salmon-ink">{c.n}</span>
                            <span className="truncate">
                              {c.title} · {c.section}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {m.meta && (m.meta.guardrails.piiRedacted.length > 0 || m.meta.guardrails.injectionBlocked) && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {m.meta.guardrails.piiRedacted.length > 0 && (
                        <Badge tone="warn">
                          <Icon name="shield" size={13} /> Redacted: {m.meta.guardrails.piiRedacted.join(", ")}
                        </Badge>
                      )}
                      {m.meta.guardrails.injectionBlocked && (
                        <Badge tone="bad">
                          <Icon name="shield" size={13} /> Prompt injection blocked
                        </Badge>
                      )}
                    </div>
                  )}

                  {m.role === "assistant" && (
                    <MessageActions
                      msg={m}
                      canRate={isLast && Boolean(m.meta) && m.meta?.outcome !== "blocked" && !withHuman}
                      canRegenerate={isLast && !busy && conv?.status === "ai"}
                      onRate={rate}
                      onRegenerate={regenerate}
                    />
                  )}
                  {m.meta && (
                    <p className="tabular mt-1 text-[11px] text-faint">
                      {m.meta.intent.intent.replace(/_/g, " ")} · {m.meta.intent.priority} · {Math.round(m.meta.confidence * 100)}% confidence · {m.meta.latencyMs} ms · {m.meta.mode === "llm" ? (m.meta.model ?? "LLM") : "local mode"}
                    </p>
                  )}
                </div>
              </div>
            );
          })}

          {pendingUser && (
            <div className="flex justify-end">
              <div className="max-w-[85%] whitespace-pre-wrap rounded-[20px] rounded-tr-md bg-user-bubble px-4 py-2.5 text-[15px] text-user-ink opacity-70">{pendingUser}</div>
            </div>
          )}
          {streaming !== null && (
            <div className="flex gap-3 sm:gap-4">
              <span className="grid h-8 w-8 place-items-center pt-0.5" aria-hidden>
                <LogoMark size={24} thinking />
              </span>
              <div className="min-w-0 flex-1 pt-0.5 text-[15px]">{streaming ? <StreamText text={streaming} /> : <span className="shimmer-text leading-7">Thinking…</span>}</div>
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <div className="shrink-0 bg-gradient-to-t from-background via-background to-background/0 px-3 pb-3 pt-2 sm:px-6">
        <div className="mx-auto w-full max-w-[800px]">
          {error && (
            <div className="mb-2">
              <ErrorNote error={error} />
            </div>
          )}
          {conv?.status === "resolved" && (
            <p className="mb-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm text-muted">
              <Icon name="check" size={16} className="text-success" /> Resolved. Reply to reopen, or
              <button onClick={newChat} className="font-medium text-salmon-ink underline-offset-4 hover:underline">
                start a new chat
              </button>
            </p>
          )}
          <Composer value={input} onChange={setInput} onSend={() => send(input)} busy={busy} placeholder={placeholder} />
        </div>
      </div>

      {source && <SourcePanel source={source} onClose={() => setSource(null)} />}
    </div>
  );
}

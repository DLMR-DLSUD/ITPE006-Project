"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

type Variant = "primary" | "secondary" | "ghost" | "danger" | "mint";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent text-accent-ink font-bold shadow-[3px_3px_0_var(--foreground)] hover:-translate-y-px hover:shadow-[4px_4px_0_var(--foreground)] active:translate-x-px active:translate-y-px active:shadow-none",
  secondary: "border border-border bg-surface hover:border-foreground hover:bg-surface-2",
  ghost: "hover:bg-surface-2",
  danger: "bg-bad-soft text-bad font-semibold hover:brightness-95",
  mint: "bg-mint text-user-ink font-semibold hover:brightness-95",
};

export function Button({ variant = "secondary", size = "md", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" }) {
  return (
    <button
      {...props}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-md transition disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" ? "px-3 py-1 text-xs" : "px-4 py-2 text-sm",
        VARIANTS[variant],
        className,
      )}
    />
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("shell-card border border-border bg-surface p-4", className)}>{children}</div>;
}

type Tone = "accent" | "good" | "warn" | "bad" | "muted" | "peach" | "mint";
const TONES: Record<Tone, string> = {
  accent: "bg-accent-soft text-accent-strong",
  good: "bg-good-soft text-good",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
  muted: "bg-surface-2 text-muted",
  peach: "bg-peach text-user-ink",
  mint: "bg-mint text-user-ink",
};

export function Badge({ tone = "muted", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx("inline-flex items-center whitespace-nowrap rounded-md px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide", TONES[tone])}>{children}</span>;
}

export const TICKET_STATUS: Record<string, [string, Tone]> = {
  open: ["Open", "accent"],
  in_progress: ["In progress", "peach"],
  pending_approval: ["Pending approval", "warn"],
  resolved: ["Resolved", "good"],
  closed: ["Closed", "muted"],
  rejected: ["Rejected", "bad"],
};

export const CONV_STATUS: Record<string, [string, Tone]> = {
  ai: ["With AI", "accent"],
  waiting_agent: ["Waiting for agent", "warn"],
  agent: ["With agent", "peach"],
  resolved: ["Resolved", "good"],
};

export const PRIORITY_TONE: Record<string, Tone> = { P1: "bad", P2: "warn", P3: "accent", P4: "muted" };

export function StatusBadge({ map, value }: { map: Record<string, [string, Tone]>; value: string }) {
  const [label, tone] = map[value] ?? [value, "muted" as Tone];
  return <Badge tone={tone}>{label}</Badge>;
}

export function Spinner({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-muted" role="status">
      <span className="h-3 w-3 animate-spin rounded-full border-2 border-coral border-t-transparent" aria-hidden />
      {label}
    </div>
  );
}

export function Empty({ icon = "✿", title, children }: { icon?: string; title: string; children?: ReactNode }) {
  return (
    <div className="py-8 text-center">
      <p className="text-3xl" aria-hidden>
        {icon}
      </p>
      <p className="mt-1 font-semibold">{title}</p>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </div>
  );
}

export function ErrorNote({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-bad-soft px-3 py-2 text-sm text-bad" role="alert">
      <span>{error}</span>
      {onRetry && (
        <Button size="sm" variant="ghost" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-border" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cx("-mb-px border-b-2 px-3 py-2 text-sm font-bold transition", value === t.id ? "border-accent text-foreground" : "border-transparent text-muted hover:text-foreground")}
        >
          {t.label}
          {t.count !== undefined && t.count > 0 && <span className="ml-1.5 rounded-full bg-coral px-1.5 text-[11px] text-accent-ink">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export const inputCls = "w-full rounded-md border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent-soft";

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="grid gap-1">
      <span className="text-xs font-semibold text-muted">{label}</span>
      {children}
      {hint && <span className="text-xs text-faint">{hint}</span>}
    </label>
  );
}

export function timeAgo(iso?: string, nowMs = Date.now()) {
  if (!iso) return "";
  const s = Math.round((nowMs - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

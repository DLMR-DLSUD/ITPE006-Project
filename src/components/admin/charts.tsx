"use client";

import { useState } from "react";

/** Single-series vertical bar chart with a hover tooltip (one hue, value labels in text ink). */
export function BarChart({ data, format = (v) => String(v), height = 160, label }: { data: { x: string; y: number }[]; format?: (v: number) => string; height?: number; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.y));
  if (!data.some((d) => d.y)) return <p className="py-6 text-center text-sm text-muted">No data in this range.</p>;
  return (
    <figure aria-label={label}>
      <div className="relative flex items-end gap-[2px]" style={{ height }}>
        {data.map((d, i) => (
          <div
            key={d.x}
            className="relative flex h-full flex-1 cursor-default items-end"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            tabIndex={0}
            aria-label={`${d.x}: ${format(d.y)}`}
          >
            <div
              className="w-full rounded-t-[4px] transition-opacity"
              style={{ height: `${(d.y / max) * 100}%`, minHeight: d.y ? 3 : 0, background: "var(--bar)", opacity: hover === null || hover === i ? 1 : 0.45 }}
            />
            {hover === i && (
              <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 -translate-x-1/2 whitespace-nowrap rounded-xl border-2 border-border bg-surface px-2 py-1 text-xs shadow">
                <span className="block text-faint">{d.x}</span>
                <span className="tabular font-bold">{format(d.y)}</span>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-faint">
        <span>{data[0]?.x.slice(5)}</span>
        <span>{data.at(-1)?.x.slice(5)}</span>
      </div>
    </figure>
  );
}

/** Horizontal bar list (single series). */
export function BarList({ rows, empty = "No data yet.", format = (v) => String(v) }: { rows: { label: string; value: number }[]; empty?: string; format?: (v: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.some((r) => r.value)) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.label} className="group" title={`${r.label}: ${format(r.value)}`}>
          <div className="mb-1 flex justify-between gap-3 text-sm">
            <span className="truncate text-muted group-hover:text-foreground">{r.label.replace(/_/g, " ")}</span>
            <span className="tabular font-semibold">{format(r.value)}</span>
          </div>
          <div className="h-2 rounded-full bg-surface-2">
            <div className="h-2 rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: "var(--bar)" }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="tile rounded-3xl border-2 border-border bg-surface p-4 shadow-sm">
      <span aria-hidden className="tile-dot mb-2 block h-1.5 w-10 rounded-full" />
      <p className="text-xs font-semibold text-muted">{label}</p>
      <p className="tabular mt-1 text-2xl font-extrabold">{value}</p>
      {sub && <p className="tabular mt-0.5 text-xs text-faint">{sub}</p>}
    </div>
  );
}

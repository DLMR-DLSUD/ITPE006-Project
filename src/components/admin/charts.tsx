"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cx, Icon, type IconName } from "../ui";

/*
 * Salmon tonal chart kit. Series colours are the validated pair --series-1 (#E0645A) and --series-2 (#8A3B33);
 * text always uses text tokens, never the series colour. Thin marks, recessive grid, hover on every plot.
 */

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function niceScale(max: number, integer = true) {
  if (max <= 0) return { top: integer ? 4 : 1, step: integer ? 1 : 0.25 };
  const raw = max / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  let step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
  if (integer) step = Math.max(1, Math.round(step));
  return { top: Math.ceil(max / step) * step, step };
}

const shortDay = (d: string) => {
  const dt = new Date(`${d}T00:00:00`);
  return Number.isNaN(dt.getTime()) ? d : dt.toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

export interface Series {
  name: string;
  color: string;
  values: number[];
}

export function Legend({ series }: { series: { name: string; color: string }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {series.map((s) => (
        <li key={s.name} className="flex items-center gap-1.5">
          <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />
          {s.name}
        </li>
      ))}
    </ul>
  );
}

function DataTable({ x, series, format = String }: { x: string[]; series: Series[]; format?: (v: number) => string }) {
  return (
    <details className="mt-3 text-xs">
      <summary className="inline-flex min-h-8 cursor-pointer items-center text-muted hover:text-foreground">View as table</summary>
      <div className="scrollbar-thin mt-2 max-h-56 overflow-auto">
        <table className="w-full text-left">
          <thead className="text-muted">
            <tr className="border-b border-border">
              <th className="py-1 pr-3 font-medium">Day</th>
              {series.map((s) => (
                <th key={s.name} className="py-1 pr-3 text-right font-medium">
                  {s.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {x.map((d, i) => (
              <tr key={d} className="border-b border-border/60 last:border-0">
                <td className="py-1 pr-3">{d}</td>
                {series.map((s) => (
                  <td key={s.name} className="tabular py-1 pr-3 text-right">
                    {format(s.values[i] ?? 0)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** Multi-series line chart with crosshair + tooltip and direct end labels. */
export function LineChart({ x, series, height = 220, label }: { x: string[]; series: Series[]; height?: number; label: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(0, ...series.flatMap((s) => s.values));
  if (!series.some((s) => s.values.some(Boolean))) return <p className="py-10 text-center text-sm text-muted">No data in this range.</p>;

  const { top, step } = niceScale(max);
  const padL = 32;
  const padR = 92;
  const padT = 10;
  const padB = 26;
  const iw = Math.max(10, width - padL - padR);
  const ih = height - padT - padB;
  const n = x.length;
  const px = (i: number) => padL + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
  const py = (v: number) => padT + ih - (v / top) * ih;
  const ticks: number[] = [];
  for (let t = 0; t <= top + 1e-9; t += step) ticks.push(t);

  // direct labels at the line ends, nudged apart to avoid collisions
  const ends = series.map((s) => ({ name: s.name, color: s.color, y: py(s.values.at(-1) ?? 0) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
  const overflow = (ends.at(-1)?.y ?? 0) - (padT + ih);
  if (overflow > 0) for (const e of ends) e.y -= overflow;

  const onMove = (e: React.MouseEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientX - r.left) / r.width;
    setHover(Math.max(0, Math.min(n - 1, Math.round(rel * (n - 1)))));
  };

  const tipLeft = hover !== null ? px(hover) : 0;
  const flip = tipLeft > width - 170;

  return (
    <figure aria-label={label}>
      <div ref={ref} className="relative" style={{ height }}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={label} className="overflow-visible">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={padL} x2={padL + iw} y1={py(t)} y2={py(t)} stroke="var(--grid)" strokeWidth={1} />
                <text x={padL - 8} y={py(t)} dy="0.32em" textAnchor="end" className="tabular fill-[var(--faint)] text-[11px]">
                  {t}
                </text>
              </g>
            ))}
            {[0, Math.floor((n - 1) / 2), n - 1]
              .filter((v, i, a) => a.indexOf(v) === i)
              .map((i) => (
                <text key={i} x={px(i)} y={height - 6} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} className="fill-[var(--faint)] text-[11px]">
                  {shortDay(x[i])}
                </text>
              ))}
            {hover !== null && <line x1={px(hover)} x2={px(hover)} y1={padT} y2={padT + ih} stroke="var(--border-strong)" strokeWidth={1} />}
            {series.map((s) => (
              <path
                key={s.name}
                d={s.values.map((v, i) => `${i ? "L" : "M"}${px(i).toFixed(1)},${py(v).toFixed(1)}`).join("")}
                fill="none"
                stroke={s.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
            {hover !== null &&
              series.map((s) => <circle key={s.name} cx={px(hover)} cy={py(s.values[hover] ?? 0)} r={4.5} fill={s.color} stroke="var(--surface)" strokeWidth={2} />)}
            {ends.map((e) => (
              <g key={e.name}>
                <circle cx={padL + iw + 8} cy={e.y} r={3} fill={e.color} />
                <text x={padL + iw + 15} y={e.y} dy="0.32em" className="fill-[var(--muted)] text-[11px]">
                  {e.name}
                </text>
              </g>
            ))}
            <rect x={padL} y={padT} width={iw} height={ih} fill="transparent" onMouseMove={onMove} onMouseLeave={() => setHover(null)} />
          </svg>
        )}
        {hover !== null && (
          <div
            className="pointer-events-none absolute top-0 z-10 min-w-36 rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lift"
            style={{ left: flip ? tipLeft - 12 : tipLeft + 12, transform: flip ? "translateX(-100%)" : undefined }}
          >
            <p className="mb-1 text-muted">{shortDay(x[hover])}</p>
            {series.map((s) => (
              <p key={s.name} className="flex items-center justify-between gap-4">
                <span className="flex items-center gap-1.5">
                  <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: s.color }} />
                  {s.name}
                </span>
                <span className="tabular font-medium">{s.values[hover]}</span>
              </p>
            ))}
          </div>
        )}
      </div>
      <DataTable x={x} series={series} />
    </figure>
  );
}

/** Stacked vertical bars (2px surface gap between segments) with per-bar hover tooltip. */
export function StackedBars({ x, series, height = 200, label }: { x: string[]; series: Series[]; height?: number; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const totals = x.map((_, i) => series.reduce((s, ser) => s + (ser.values[i] ?? 0), 0));
  const { top } = niceScale(Math.max(0, ...totals));
  if (!totals.some(Boolean)) return <p className="py-10 text-center text-sm text-muted">No resolved conversations in this range.</p>;
  return (
    <figure aria-label={label}>
      <div className="relative flex items-end gap-[3px] border-b border-border" style={{ height }}>
        {x.map((d, i) => (
          <div
            key={d}
            tabIndex={0}
            aria-label={`${d}: ${series.map((s) => `${s.name} ${s.values[i]}`).join(", ")}`}
            className="relative flex h-full flex-1 cursor-default flex-col-reverse outline-none"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
          >
            {series.map((s, si) => {
              const v = s.values[i] ?? 0;
              if (!v) return null;
              const isTop = series.slice(si + 1).every((o) => !(o.values[i] ?? 0));
              return (
                <div
                  key={s.name}
                  className={cx("w-full transition-opacity", isTop && "rounded-t-[4px]")}
                  style={{ height: `${(v / top) * 100}%`, background: s.color, marginTop: isTop ? 0 : 2, opacity: hover === null || hover === i ? 1 : 0.45 }}
                />
              );
            })}
            {hover === i && (
              <div className={cx("pointer-events-none absolute bottom-full z-10 mb-2 min-w-32 rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lift", i > x.length / 2 ? "right-0" : "left-0")}>
                <p className="mb-1 text-muted">{shortDay(d)}</p>
                {[...series].reverse().map((s) => (
                  <p key={s.name} className="flex items-center justify-between gap-4">
                    <span className="flex items-center gap-1.5">
                      <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: s.color }} />
                      {s.name}
                    </span>
                    <span className="tabular font-medium">{s.values[i]}</span>
                  </p>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-faint">
        <span>{shortDay(x[0])}</span>
        <span>{shortDay(x.at(-1) ?? "")}</span>
      </div>
      <DataTable x={x} series={series} />
    </figure>
  );
}

/** Single-series vertical bar chart with hover tooltip. */
export function BarChart({ data, format = (v) => String(v), height = 160, label }: { data: { x: string; y: number }[]; format?: (v: number) => string; height?: number; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1e-9, ...data.map((d) => d.y));
  if (!data.some((d) => d.y)) return <p className="py-10 text-center text-sm text-muted">No data in this range.</p>;
  return (
    <figure aria-label={label}>
      <div className="relative flex items-end gap-[3px] border-b border-border" style={{ height }}>
        {data.map((d, i) => (
          <div
            key={d.x}
            className="relative flex h-full flex-1 cursor-default items-end outline-none"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            tabIndex={0}
            aria-label={`${d.x}: ${format(d.y)}`}
          >
            <div className="w-full rounded-t-[4px] transition-opacity" style={{ height: `${(d.y / max) * 100}%`, minHeight: d.y ? 3 : 0, background: "var(--series-1)", opacity: hover === null || hover === i ? 1 : 0.45 }} />
            {hover === i && (
              <div className={cx("pointer-events-none absolute bottom-full z-10 mb-2 whitespace-nowrap rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lift", i > data.length / 2 ? "right-0" : "left-0")}>
                <span className="block text-muted">{shortDay(d.x)}</span>
                <span className="tabular font-medium">{format(d.y)}</span>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-faint">
        <span>{shortDay(data[0]?.x ?? "")}</span>
        <span>{shortDay(data.at(-1)?.x ?? "")}</span>
      </div>
    </figure>
  );
}

/** Horizontal bar list (single series), values in text ink. */
const sentence = (s: string) => {
  const t = s.replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export function BarList({ rows, empty = "No data yet.", format = (v) => String(v), limit }: { rows: { label: string; value: number }[]; empty?: string; format?: (v: number) => string; limit?: number }) {
  const shown = limit ? rows.slice(0, limit) : rows;
  const max = Math.max(1, ...shown.map((r) => r.value));
  if (!shown.some((r) => r.value)) return <p className="py-4 text-sm text-muted">{empty}</p>;
  return (
    <ul className="space-y-3">
      {shown.map((r) => (
        <li key={r.label} className="group" title={`${r.label}: ${format(r.value)}`}>
          <div className="mb-1 flex justify-between gap-3 text-sm">
            <span className="truncate text-muted group-hover:text-foreground">{sentence(r.label)}</span>
            <span className="tabular font-medium">{format(r.value)}</span>
          </div>
          <div className="h-2 rounded-full bg-panel">
            <div className="h-2 rounded-full transition-[width] duration-500" style={{ width: `${(r.value / max) * 100}%`, background: "var(--series-1)" }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Semicircle gauge for a 0–100 score. */
export function Gauge({ value, label, sub }: { value: number | null; label: string; sub?: string }) {
  const v = value === null ? 0 : Math.max(0, Math.min(100, value));
  const arc = "M 12 64 A 52 52 0 0 1 116 64";
  return (
    <div className="flex flex-col items-center text-center">
      <svg width={128} height={74} viewBox="0 0 128 74" role="img" aria-label={`${label}: ${value === null ? "no data" : `${Math.round(v)}%`}`}>
        <path d={arc} fill="none" stroke="var(--grid)" strokeWidth={10} strokeLinecap="round" />
        {value !== null && v > 0 && <path d={arc} fill="none" stroke="var(--series-1)" strokeWidth={10} strokeLinecap="round" pathLength={100} strokeDasharray={`${v} 100`} />}
        <text x={64} y={60} textAnchor="middle" className="tabular fill-[var(--foreground)] text-[22px] font-medium">
          {value === null ? "—" : `${Math.round(v)}%`}
        </text>
      </svg>
      <p className="mt-1 text-sm font-medium">{label}</p>
      {sub && <p className="mt-0.5 max-w-[14rem] text-xs text-muted">{sub}</p>}
    </div>
  );
}

/** KPI card: salmon icon chip, large value, quiet sub-line. */
export function Kpi({ label, value, sub, icon }: { label: string; value: ReactNode; sub?: string; icon: IconName }) {
  return (
    <div className="rounded-[20px] border border-border bg-surface p-5 shadow-soft">
      <div className="flex items-center gap-2.5">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-salmon-tint text-salmon-ink">
          <Icon name={icon} size={17} />
        </span>
        <p className="text-sm text-muted">{label}</p>
      </div>
      <p className="tabular mt-3 text-[28px] font-normal leading-none tracking-tight">{value}</p>
      {sub && <p className="tabular mt-2 text-xs text-muted">{sub}</p>}
    </div>
  );
}

/** Small secondary stat (no plot). */
export function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl bg-panel px-4 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="tabular mt-1 text-lg font-medium">{value}</p>
      {sub && <p className="tabular text-xs text-muted">{sub}</p>}
    </div>
  );
}

export function ChartCard({ title, subtitle, action, children, className }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx("rounded-[20px] border border-border bg-surface p-5 shadow-soft", className)}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-medium">{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

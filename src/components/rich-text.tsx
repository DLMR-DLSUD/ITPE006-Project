"use client";

import type { ReactNode } from "react";

/** Minimal safe markdown: **bold**, `code`, lists, checklists, paragraphs, [n] citation chips. No HTML injection. */
export function RichText({ text, onCite }: { text: string; onCite?: (n: number) => void }) {
  const inline = (s: string, key: string): ReactNode[] =>
    s.split(/(\*\*[^*]+\*\*|`[^`]+`|\[\d+\])/g).map((part, i) => {
      const k = `${key}-${i}`;
      if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={k}>{part.slice(2, -2)}</strong>;
      if (/^`[^`]+`$/.test(part))
        return (
          <code key={k} className="rounded bg-surface-2 px-1 font-mono text-[0.9em]">
            {part.slice(1, -1)}
          </code>
        );
      const m = part.match(/^\[(\d+)\]$/);
      if (m)
        return (
          <button
            key={k}
            onClick={() => onCite?.(Number(m[1]))}
            className="relative mx-0.5 inline-grid h-5 min-w-5 place-items-center rounded-full bg-peach px-1 align-text-top text-[11px] font-bold text-user-ink before:absolute before:-inset-2.5 hover:underline"
            aria-label={`Show source ${m[1]}`}
          >
            {m[1]}
          </button>
        );
      return <span key={k}>{part}</span>;
    });

  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const Tag = list.ordered ? "ol" : "ul";
    const n = blocks.length;
    blocks.push(
      <Tag key={`l${n}`} className={`${list.ordered ? "list-decimal" : "list-disc"} my-1 space-y-1 pl-5`}>
        {list.items.map((it, i) => {
          const check = it.match(/^\[( |x)\]\s+(.*)$/i);
          return check ? (
            <li key={i} className="list-none -ml-5">
              <span aria-hidden className="mr-1.5">
                {check[1].toLowerCase() === "x" ? "☑" : "☐"}
              </span>
              {inline(check[2], `li${n}-${i}`)}
            </li>
          ) : (
            <li key={i}>{inline(it, `li${n}-${i}`)}</li>
          );
        })}
      </Tag>,
    );
    list = null;
  };
  text.split("\n").forEach((line, idx) => {
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const ul = line.match(/^\s*[-*•]\s+(.*)$/);
    if (ol || ul) {
      const ordered = Boolean(ol);
      if (!list || list.ordered !== ordered) {
        flush();
        list = { ordered, items: [] };
      }
      list.items.push((ol ?? ul)![1]);
    } else {
      flush();
      const h = line.match(/^#{1,4}\s+(.*)$/);
      if (h) blocks.push(<p key={`h${idx}`} className="font-bold">{inline(h[1], `h${idx}`)}</p>);
      else if (line.trim()) blocks.push(<p key={`p${idx}`}>{inline(line, `p${idx}`)}</p>);
    }
  });
  flush();
  return <div className="space-y-2 break-words leading-relaxed">{blocks}</div>;
}

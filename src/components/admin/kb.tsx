"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, rawFetch } from "../api";
import { Badge, Button, cx, Empty, ErrorNote, Field, Icon, IconButton, inputCls, PageHeader, Spinner, timeAgo } from "../ui";
import type { KbDocument } from "@/lib/types";

interface Hit {
  chunkId: string;
  title: string;
  section: string;
  score: number;
  bm25: number;
  cosine: number | null;
  coverage: number;
  text: string;
}
interface SearchResult {
  query: string;
  latencyMs: number;
  confidence: number;
  threshold: number;
  decision: string;
  hits: Hit[];
}

const STATUS: Record<KbDocument["status"], [string, "good" | "warn" | "peach" | "bad"]> = {
  indexed: ["Indexed", "good"],
  queued: ["Queued", "warn"],
  processing: ["Processing", "peach"],
  failed: ["Failed", "bad"],
};

const CATEGORIES = ["general", "account", "network", "hardware", "software", "email", "access", "security", "policy"];
const ACCEPT = [".pdf", ".docx", ".md", ".markdown", ".txt"];
const fmtSize = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export function KnowledgeTab() {
  const [docs, setDocs] = useState<KbDocument[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("general");
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [search, setSearch] = useState<SearchResult | null>(null);
  const [chunks, setChunks] = useState<{ doc: string; items: { id: string; section: string; text: string }[] } | null>(null);

  const load = useCallback(() => api<{ items: KbDocument[] }>("/api/v1/kb").then((r) => setDocs(r.items), (e) => setError(e.message)), []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);
  // poll while ingestion jobs are running
  const running = docs?.some((d) => d.status === "queued" || d.status === "processing");
  useEffect(() => {
    if (!running) return;
    const t = setInterval(load, 1500);
    return () => clearInterval(t);
  }, [running, load]);

  useEffect(() => {
    if (!chunks) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setChunks(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chunks]);

  const pick = (f: File | undefined) => {
    if (!f) return;
    const ext = f.name.slice(f.name.lastIndexOf(".")).toLowerCase();
    if (!ACCEPT.includes(ext)) return setError("Unsupported file type. Use PDF, DOCX, Markdown or TXT.");
    setError("");
    setFile(f);
  };

  async function upload(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return setError("Choose a file first.");
    setBusy(true);
    setError("");
    const fd = new FormData();
    fd.append("file", file);
    if (title) fd.append("title", title);
    fd.append("category", category);
    try {
      const res = await rawFetch("/api/v1/kb", { method: "POST", body: fd });
      if (!res.ok) throw new Error(((await res.json()) as { error: { message: string } }).error.message);
      setTitle("");
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function act(id: string, method: "POST" | "DELETE") {
    if (method === "DELETE" && !confirm("Delete this document and remove its chunks from the index?")) return;
    setBusy(true);
    try {
      await api(`/api/v1/kb/${id}`, { method });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function showChunks(d: KbDocument) {
    try {
      const r = await api<{ items: { id: string; section: string; text: string }[] }>(`/api/v1/kb/${d.id}`);
      setChunks({ doc: d.title, items: r.items });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function runSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    try {
      setSearch(await api<SearchResult>(`/api/v1/kb/search?q=${encodeURIComponent(query)}`));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSearching(false);
    }
  }

  const counts = docs?.reduce<Record<string, number>>((m, d) => ({ ...m, [d.status]: (m[d.status] ?? 0) + 1 }), {}) ?? {};

  return (
    <div className="space-y-6">
      <PageHeader title="Knowledge base" subtitle="SOPs and guides the assistant retrieves answers from.">
        <Button size="sm" variant="ghost" onClick={() => api("/api/v1/kb", { method: "POST", json: { op: "restore_seeds" } }).then(load)}>
          <Icon name="refresh" size={16} /> Restore deleted seed SOPs
        </Button>
      </PageHeader>
      {error && <ErrorNote error={error} />}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* upload */}
        <form onSubmit={upload} className="rounded-[20px] border border-border bg-surface p-5 shadow-soft">
          <h3 className="mb-4 font-medium">Upload documents</h3>
          <div
            role="button"
            tabIndex={0}
            onClick={() => fileRef.current?.click()}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), fileRef.current?.click())}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              pick(e.dataTransfer.files?.[0]);
            }}
            className={cx(
              "flex cursor-pointer flex-col items-center justify-center rounded-[20px] border-2 border-dashed px-4 py-6 text-center transition-colors sm:px-6 sm:py-8",
              dragging ? "border-salmon-deep bg-salmon-tint" : "border-salmon/60 bg-panel hover:bg-salmon-tint/50",
            )}
          >
            <span className="grid h-12 w-12 place-items-center rounded-full bg-surface text-salmon-ink shadow-soft">
              <Icon name="upload" size={22} />
            </span>
            <p className="mt-3 text-sm">
              <span className="font-medium">Drag &amp; drop SOPs or PDFs here</span>, or <span className="font-medium text-salmon-ink underline underline-offset-4">browse</span>
            </p>
            <p className="mt-1 text-xs text-muted">PDF, DOCX, Markdown or TXT · max 5 MB · same title = new version</p>
            <input ref={fileRef} type="file" accept={ACCEPT.join(",")} className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
          </div>

          {file && (
            <div className="rise-in mt-3 flex items-center gap-3 rounded-2xl border border-border px-3 py-2">
              <Icon name="file" size={18} className="text-salmon-ink" />
              <span className="min-w-0 flex-1 truncate text-sm">{file.name}</span>
              <span className="text-xs text-muted">{fmtSize(file.size)}</span>
              <IconButton icon="x" label="Remove file" size={36} iconSize={16} onClick={() => setFile(null)} />
            </div>
          )}

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Title (optional)">
              <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Defaults to the file name" />
            </Field>
            <Field label="Category">
              <select className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
          </div>
          <Button variant="primary" disabled={busy || !file} type="submit" className="mt-4">
            <Icon name="upload" size={17} /> Upload &amp; index
          </Button>
        </form>

        {/* test retrieval */}
        <section className="flex flex-col rounded-[20px] border border-border bg-surface p-5 shadow-soft">
          <h3 className="font-medium">Test retrieval</h3>
          <p className="mb-4 text-xs text-muted">Preview which chunks the AI would retrieve for a query.</p>
          <form onSubmit={runSearch} className="flex items-center gap-1 rounded-full border border-border bg-surface p-1 pl-4 focus-within:border-salmon focus-within:ring-4 focus-within:ring-salmon-tint">
            <Icon name="search" size={18} className="text-placeholder" />
            <input className="h-9 min-w-0 flex-1 bg-transparent px-2 text-sm outline-none" placeholder="e.g. vpn error 809" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Test query" />
            <Button variant="primary" size="sm" type="submit" disabled={searching || !query.trim()}>
              {searching ? "Searching…" : "Search"}
            </Button>
          </form>
          {search ? (
            <div className="mt-4 min-h-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge tone={search.confidence >= search.threshold ? "good" : "warn"} dot>
                  {search.decision}
                </Badge>
                <span className="tabular text-muted">
                  confidence {Math.round(search.confidence * 100)}% · threshold {Math.round(search.threshold * 100)}% · {search.latencyMs} ms
                </span>
              </div>
              <ol className="scrollbar-thin mt-3 max-h-80 space-y-2 overflow-y-auto pr-1">
                {search.hits.length === 0 && <li className="text-sm text-muted">No chunks matched.</li>}
                {search.hits.map((h, i) => (
                  <li key={h.chunkId} className="rounded-2xl border border-border bg-panel/60 p-3">
                    <div className="flex items-start gap-2">
                      <span className="tabular grid h-6 w-6 shrink-0 place-items-center rounded-full bg-salmon-light text-xs font-medium text-salmon-ink">{i + 1}</span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">
                          {h.title} <span className="font-normal text-muted">· {h.section}</span>
                        </p>
                        <p className="tabular mt-0.5 text-[11px] text-muted">
                          fused {h.score} · bm25 {h.bm25} · cosine {h.cosine ?? "–"} · coverage {h.coverage}
                        </p>
                        <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed">{h.text}</p>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <div className="mt-6 flex flex-1 flex-col items-center justify-center text-center text-sm text-muted">
              <Icon name="layers" size={28} className="text-salmon" />
              <p className="mt-2">Results show ranked chunks with their scores.</p>
            </div>
          )}
        </section>
      </div>

      {/* documents */}
      <section className="rounded-[20px] border border-border bg-surface shadow-soft">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-5">
          <h3 className="font-medium">
            Documents <span className="font-normal text-muted">({docs?.length ?? 0})</span>
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(STATUS) as KbDocument["status"][])
              .filter((s) => counts[s])
              .map((s) => (
                <Badge key={s} tone={STATUS[s][1]} dot>
                  {counts[s]} {STATUS[s][0].toLowerCase()}
                </Badge>
              ))}
          </div>
        </div>
        {!docs ? (
          <div className="p-5">
            <Spinner />
          </div>
        ) : docs.length === 0 ? (
          <Empty title="No documents yet">Upload an SOP to get started.</Empty>
        ) : (
          <>
          {/* phones & small tablets: one card per document */}
          <ul className="mt-2 divide-y divide-border md:hidden">
            {docs.map((d) => (
              <li key={d.id} className="flex items-start gap-3 px-4 py-3.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-salmon-tint text-salmon-ink">
                  <Icon name="file" size={17} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{d.title}</p>
                  <p className="truncate text-xs text-muted">
                    {d.file} · v{d.version} · {d.chunkCount} chunks · {timeAgo(d.updatedAt)}
                  </p>
                  {d.error && <p className="text-xs text-bad">{d.error}</p>}
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <Badge tone={STATUS[d.status][1]} dot>
                      {STATUS[d.status][0]}
                    </Badge>
                    <span className="rounded-full bg-panel px-2.5 py-1 text-xs capitalize text-muted">{d.category}</span>
                  </div>
                </div>
                <div className="-mr-1 flex shrink-0 flex-col items-center sm:flex-row">
                  <IconButton icon="layers" label="View chunks" disabled={d.status !== "indexed"} onClick={() => showChunks(d)} />
                  <IconButton icon="refresh" label="Re-index" disabled={busy} onClick={() => act(d.id, "POST")} />
                  <IconButton icon="trash" label="Delete" disabled={busy} onClick={() => act(d.id, "DELETE")} className="hover:!bg-bad-soft hover:!text-bad" />
                </div>
              </li>
            ))}
          </ul>
          <div className="scrollbar-thin hidden overflow-x-auto px-3 pb-3 pt-2 md:block">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="text-xs text-muted">
                <tr className="border-b border-border">
                  <th className="px-2 py-2.5 font-medium">Title</th>
                  <th className="px-2 py-2.5 font-medium">Category</th>
                  <th className="px-2 py-2.5 font-medium">Status</th>
                  <th className="px-2 py-2.5 text-right font-medium">Chunks</th>
                  <th className="px-2 py-2.5 font-medium">Last updated</th>
                  <th className="px-2 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id} className="border-b border-border/70 transition-colors last:border-0 hover:bg-panel/60">
                    <td className="px-2 py-2.5">
                      <div className="flex items-center gap-3">
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-salmon-tint text-salmon-ink">
                          <Icon name="file" size={16} />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-medium">{d.title}</p>
                          <p className="truncate text-xs text-muted">
                            {d.file} · v{d.version} · {d.source}
                          </p>
                          {d.error && <p className="text-xs text-bad">{d.error}</p>}
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5">
                      <span className="rounded-full bg-panel px-2.5 py-1 text-xs capitalize text-muted">{d.category}</span>
                    </td>
                    <td className="px-2 py-2.5">
                      <Badge tone={STATUS[d.status][1]} dot>
                        {STATUS[d.status][0]}
                      </Badge>
                    </td>
                    <td className="tabular px-2 py-2.5 text-right">{d.chunkCount}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-xs text-muted" title={d.updatedAt}>
                      {timeAgo(d.updatedAt)}
                    </td>
                    <td className="px-2 py-2.5">
                      <div className="flex justify-end gap-0.5">
                        <IconButton icon="layers" label="View chunks" size={34} iconSize={17} disabled={d.status !== "indexed"} onClick={() => showChunks(d)} />
                        <IconButton icon="refresh" label="Re-index" size={34} iconSize={17} disabled={busy} onClick={() => act(d.id, "POST")} />
                        <IconButton icon="trash" label="Delete" size={34} iconSize={17} disabled={busy} onClick={() => act(d.id, "DELETE")} className="hover:!bg-bad-soft hover:!text-bad" />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>

      {chunks && (
        <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true" aria-label="Document chunks">
          <button aria-label="Close" className="absolute inset-0 bg-scrim/15" onClick={() => setChunks(null)} />
          <div className="slide-in-right scrollbar-thin relative h-full w-full max-w-xl overflow-y-auto overscroll-contain border-l border-border bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lift sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
              <div>
                <p className="text-xs text-muted">{chunks.items.length} chunks</p>
                <h3 className="text-lg font-medium">{chunks.doc}</h3>
              </div>
              <IconButton icon="x" label="Close" onClick={() => setChunks(null)} />
            </div>
            <ol className="space-y-2">
              {chunks.items.map((c) => (
                <li key={c.id} className="rounded-2xl border border-border bg-panel/60 p-3 text-sm">
                  <p className="font-mono text-[11px] text-faint">{c.id}</p>
                  <p className="font-medium">{c.section}</p>
                  <p className="mt-1 whitespace-pre-wrap text-muted">{c.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}

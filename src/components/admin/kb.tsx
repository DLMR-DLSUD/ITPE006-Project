"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, rawFetch } from "../api";
import { Badge, Button, Card, Empty, ErrorNote, Field, inputCls, Spinner, timeAgo } from "../ui";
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

const STATUS_TONE: Record<KbDocument["status"], "good" | "warn" | "peach" | "bad"> = { indexed: "good", queued: "warn", processing: "peach", failed: "bad" };

export function KnowledgeTab() {
  const [docs, setDocs] = useState<KbDocument[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("general");
  const fileRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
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

  async function upload(e: React.FormEvent) {
    e.preventDefault();
    const file = fileRef.current?.files?.[0];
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
    try {
      setSearch(await api<SearchResult>(`/api/v1/kb/search?q=${encodeURIComponent(query)}`));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      {error && <ErrorNote error={error} />}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h3 className="mb-3 font-bold">⬆️ Upload a document</h3>
          <form onSubmit={upload} className="grid gap-3">
            <Field label="File" hint="PDF, DOCX, Markdown or TXT · max 5 MB · same title = new version">
              <input ref={fileRef} type="file" accept=".pdf,.docx,.md,.markdown,.txt" className={inputCls} />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Title (optional)">
                <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
              </Field>
              <Field label="Category">
                <select className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)}>
                  {["general", "account", "network", "hardware", "software", "email", "access", "security", "policy"].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
            </div>
            <Button variant="primary" disabled={busy} type="submit">
              Upload &amp; index
            </Button>
          </form>
        </Card>
        <Card>
          <h3 className="mb-3 font-bold">🔎 Search test</h3>
          <form onSubmit={runSearch} className="flex gap-2">
            <input className={inputCls} placeholder="e.g. vpn error 809" value={query} onChange={(e) => setQuery(e.target.value)} />
            <Button variant="primary" type="submit">
              Search
            </Button>
          </form>
          {search && (
            <div className="mt-3 space-y-2 text-sm">
              <p>
                Confidence <b>{Math.round(search.confidence * 100)}%</b> (threshold {Math.round(search.threshold * 100)}%) → <b>{search.decision}</b> · {search.latencyMs} ms
              </p>
              <ol className="max-h-72 space-y-2 overflow-y-auto">
                {search.hits.map((h, i) => (
                  <li key={h.chunkId} className="rounded-2xl bg-surface-2 p-2">
                    <p className="font-semibold">
                      {i + 1}. {h.title} › {h.section}
                    </p>
                    <p className="tabular text-xs text-muted">
                      fused {h.score} · bm25 {h.bm25} · cosine {h.cosine ?? "-"} · coverage {h.coverage}
                    </p>
                    <p className="line-clamp-2 text-xs">{h.text}</p>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </Card>
      </div>

      <Card className="p-0">
        <div className="flex items-center justify-between px-4 pt-4">
          <h3 className="font-bold">📚 Documents ({docs?.length ?? 0})</h3>
          <Button size="sm" onClick={() => api("/api/v1/kb", { method: "POST", json: { op: "restore_seeds" } }).then(load)}>
            Restore deleted seed SOPs
          </Button>
        </div>
        {!docs ? (
          <div className="p-4">
            <Spinner />
          </div>
        ) : docs.length === 0 ? (
          <Empty icon="📚" title="No documents" />
        ) : (
          <div className="overflow-x-auto p-2">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-muted">
                <tr className="border-b-2 border-border">
                  <th className="px-2 py-2 font-semibold">Title</th>
                  <th className="py-2 pr-2 font-semibold">Category</th>
                  <th className="py-2 pr-2 font-semibold">Status</th>
                  <th className="py-2 pr-2 text-right font-semibold">Chunks</th>
                  <th className="py-2 pr-2 text-right font-semibold">Ver.</th>
                  <th className="py-2 pr-2 font-semibold">Updated</th>
                  <th className="py-2 pr-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id} className="border-b border-border last:border-0">
                    <td className="px-2 py-2">
                      <span className="font-semibold">{d.title}</span>
                      <span className="block text-xs text-faint">
                        {d.file} · {d.source}
                      </span>
                      {d.error && <span className="block text-xs text-bad">{d.error}</span>}
                    </td>
                    <td className="py-2 pr-2 text-muted">{d.category}</td>
                    <td className="py-2 pr-2">
                      <Badge tone={STATUS_TONE[d.status]}>{d.status}</Badge>
                    </td>
                    <td className="tabular py-2 pr-2 text-right">{d.chunkCount}</td>
                    <td className="tabular py-2 pr-2 text-right">v{d.version}</td>
                    <td className="py-2 pr-2 text-xs text-muted">{timeAgo(d.updatedAt)}</td>
                    <td className="py-2 pr-2">
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="ghost" disabled={d.status !== "indexed"} onClick={() => showChunks(d)}>
                          Chunks
                        </Button>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(d.id, "POST")}>
                          Re-index
                        </Button>
                        <Button size="sm" variant="danger" disabled={busy} onClick={() => act(d.id, "DELETE")}>
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {chunks && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/30" onClick={() => setChunks(null)}>
          <div className="h-full w-full max-w-xl overflow-y-auto bg-background p-4" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Document chunks">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-extrabold">{chunks.doc}</h3>
              <Button size="sm" variant="ghost" onClick={() => setChunks(null)}>
                ✕ Close
              </Button>
            </div>
            <ol className="space-y-2">
              {chunks.items.map((c) => (
                <li key={c.id} className="rounded-2xl border-2 border-border bg-surface p-3 text-sm">
                  <p className="font-mono text-xs text-faint">{c.id}</p>
                  <p className="font-semibold">{c.section}</p>
                  <p className="whitespace-pre-wrap text-muted">{c.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}

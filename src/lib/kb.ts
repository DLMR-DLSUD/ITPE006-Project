import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { embed, embedModel, hasLLM, jsonCompletion, similarityRange } from "./llm";
import { DATA_DIR, read } from "./store";
import { loadEmbeddings, mongoEnabled, saveEmbeddings } from "./mongo";
import type { KbDocument } from "./types";

/**
 * Knowledge base retrieval.
 *  - Sources: seed SOPs in /kb + uploaded docs in data/kb (registered in db.kbDocs)
 *  - Chunking: by markdown heading (heading path kept as metadata); long sections are
 *    split into ~CHUNK_WORDS windows with CHUNK_OVERLAP words of overlap
 *  - Hybrid search: BM25 (sparse) + OpenAI embeddings (dense), fused with Reciprocal
 *    Rank Fusion, optional LLM re-rank of the fused top candidates
 */

export const SEED_DIR = path.join(process.cwd(), "kb");
export const UPLOAD_DIR = path.join(DATA_DIR, "kb");
export const CHUNK_WORDS = 350; // ≈ 470 tokens
export const CHUNK_OVERLAP = 40; // ≈ 50 tokens
const RRF_K = 60;

export interface Chunk {
  id: string;
  docId: string;
  file: string;
  title: string;
  section: string;
  category: string;
  version: number;
  text: string;
  tokens: string[];
}

export interface RetrievedChunk {
  chunk: Chunk;
  score: number; // fused score normalised to 0..1 (1 = best in this result set)
  bm25: number;
  coverage: number; // share of query terms present in the chunk
  cosine: number | null;
}

// ---------- Text processing ----------
const STOPWORDS = new Set(
  `a an and are as at be but by can do does for from how i if in into is it its me my no not of on or our so that the their them then there these this to was we what when where which who why will with you your i'm im cant can't dont don't please help need want get got have has just hi hello hey thanks`.split(
    /\s+/,
  ),
);

export function stem(w: string): string {
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("es") && !w.endsWith("ses")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

// Plain-language → SOP vocabulary, so "can't log in" still finds the lockout guide.
const SYNONYMS: Record<string, string[]> = {
  login: ["sign", "password"],
  log: ["sign"],
  locked: ["lockout", "lock"],
  lock: ["lockout"],
  unlock: ["lockout", "unlock"],
  forgot: ["reset", "password"],
  forgotten: ["reset", "password"],
  install: ["installation"],
  license: ["licensed", "access"],
  app: ["software", "application"],
  program: ["software"],
  mail: ["email", "outlook"],
  inbox: ["outlook", "mailbox"],
  print: ["printer"],
  "2fa": ["mfa"],
  authenticator: ["mfa"],
  otp: ["mfa", "code"],
  wifi: ["wi-fi"],
  wireless: ["wi-fi"],
  internet: ["wi-fi", "network"],
  crash: ["blue", "screen", "bsod"],
  bluescreen: ["bsod", "blue", "screen"],
  mic: ["microphone"],
  webcam: ["camera"],
  meeting: ["teams", "zoom"],
  deleted: ["restore", "recycle"],
  recover: ["restore"],
  scam: ["phishing"],
  suspicious: ["phishing"],
  hacked: ["phishing", "security"],
  stolen: ["lost", "stolen"],
  folder: ["shared", "drive"],
  sharepoint: ["sharepoint", "shared"],
  new: ["new"],
  hire: ["onboarding"],
  leaving: ["offboarding"],
  resign: ["offboarding"],
  mac: ["macos"],
  macbook: ["macos"],
  windows: ["windows"],
  length: ["character"],
  long: ["character"],
  rules: ["policy"],
  rule: ["policy"],
  requirements: ["policy"],
};

export function tokenize(text: string, expand = false): string[] {
  const raw = text.toLowerCase().match(/[a-z0-9][a-z0-9\-+]*/g) ?? [];
  const out: string[] = [];
  for (const w of raw) {
    if (STOPWORDS.has(w)) continue;
    out.push(stem(w));
    if (expand && SYNONYMS[w]) out.push(...SYNONYMS[w].map(stem));
  }
  return out;
}

function slug(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 60);
}

function windows(words: string[], size: number, overlap: number): string[] {
  if (words.length <= size) return [words.join(" ")];
  const out: string[] = [];
  for (let start = 0; start < words.length; start += size - overlap) {
    out.push(words.slice(start, start + size).join(" "));
    if (start + size >= words.length) break;
  }
  return out;
}

/** Parse a markdown/plain-text document into retrievable chunks (exported for tests). */
export function chunkDocument(
  raw: string,
  meta: { docId: string; file: string; version?: number; fallbackTitle?: string },
): { title: string; category: string; chunks: Chunk[] } {
  const md = raw.replace(/\r\n/g, "\n").replace(/\u0000/g, "");
  const title = md.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? meta.fallbackTitle ?? meta.file;
  const category = md.match(/<!--\s*category:\s*([\w-]+)\s*-->/)?.[1] ?? "general";
  const body = md.replace(/<!--[\s\S]*?-->/g, "");

  // sections keyed by heading path: "## A" then "### B" -> "A › B"
  const sections: { path: string; lines: string[] }[] = [];
  let h2 = "";
  let current: { path: string; lines: string[] } | null = null;
  for (const line of body.split("\n")) {
    const m2 = line.match(/^##\s+(.+)$/);
    const m3 = line.match(/^###\s+(.+)$/);
    if (/^#\s+/.test(line)) continue;
    if (m2 || m3) {
      if (m2) h2 = m2[1].trim();
      current = { path: m3 ? `${h2} › ${m3[1].trim()}` : h2, lines: [] };
      sections.push(current);
      continue;
    }
    if (!current) {
      current = { path: "Overview", lines: [] };
      sections.push(current);
    }
    current.lines.push(line);
  }

  const chunks: Chunk[] = [];
  const seen = new Map<string, number>();
  for (const s of sections) {
    const text = s.lines.join("\n").trim();
    if (!text) continue;
    const parts = windows(text.split(/\s+/), CHUNK_WORDS, CHUNK_OVERLAP);
    parts.forEach((part, i) => {
      const section = parts.length > 1 ? `${s.path} (part ${i + 1})` : s.path;
      const base = `${meta.docId}#${slug(section)}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      // keep original newlines for single-window sections so numbered steps render nicely
      const chunkText = parts.length > 1 ? part : text;
      chunks.push({
        id: n ? `${base}-${n}` : base,
        docId: meta.docId,
        file: meta.file,
        title,
        section,
        category,
        version: meta.version ?? 1,
        text: chunkText,
        // title + heading indexed with the body so "VPN" matches every VPN section
        tokens: tokenize(`${title} ${section} ${section} ${chunkText}`),
      });
    });
  }
  return { title, category, chunks };
}

// ---------- Index ----------
interface Index {
  key: string;
  chunks: Chunk[];
  df: Map<string, number>;
  tf: Map<string, number>[];
  avgLen: number;
}

const g = globalThis as unknown as { __aihasIndex?: Index; __aihasEmb?: Record<string, number[]> };

export function seedDocId(file: string) {
  return `seed-${file.replace(/\.(md|txt)$/i, "")}`;
}

/** Document registry: seed files on disk + uploaded docs, minus removed ones. */
export function listSourceDocs(): { docId: string; file: string; fullPath: string; version: number; status: KbDocument["status"] }[] {
  const { kbDocs, removed } = read((db) => ({ kbDocs: db.kbDocs, removed: new Set(db.kbRemovedSeeds ?? []) }));
  const out: { docId: string; file: string; fullPath: string; version: number; status: KbDocument["status"] }[] = [];
  const seedFiles = fs.existsSync(SEED_DIR) ? fs.readdirSync(SEED_DIR).filter((f) => /\.(md|txt)$/i.test(f)) : [];
  for (const f of seedFiles) {
    const docId = seedDocId(f);
    if (removed.has(docId)) continue;
    const reg = kbDocs[docId];
    out.push({ docId, file: f, fullPath: path.join(SEED_DIR, f), version: reg?.version ?? 1, status: reg?.status ?? "indexed" });
  }
  for (const d of Object.values(kbDocs)) {
    if (d.source !== "upload") continue;
    out.push({ docId: d.id, file: d.file, fullPath: path.join(UPLOAD_DIR, `${d.id}.md`), version: d.version, status: d.status });
  }
  return out;
}

function buildIndex(): Index {
  const docs = listSourceDocs().filter((d) => d.status === "indexed" && fs.existsSync(d.fullPath));
  const key = docs.map((d) => `${d.docId}@${d.version}`).join("|");
  if (g.__aihasIndex?.key === key) return g.__aihasIndex;

  const chunks: Chunk[] = [];
  for (const d of docs) {
    const raw = fs.readFileSync(d.fullPath, "utf8");
    chunks.push(...chunkDocument(raw, { docId: d.docId, file: d.file, version: d.version }).chunks);
  }
  const df = new Map<string, number>();
  const tf = chunks.map((c) => {
    const m = new Map<string, number>();
    for (const t of c.tokens) m.set(t, (m.get(t) ?? 0) + 1);
    for (const t of m.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    return m;
  });
  const avgLen = chunks.reduce((s, c) => s + c.tokens.length, 0) / Math.max(1, chunks.length);
  g.__aihasIndex = { key, chunks, df, tf, avgLen };
  return g.__aihasIndex;
}

export function invalidateIndex() {
  g.__aihasIndex = undefined;
}

export function loadChunks(): Chunk[] {
  return buildIndex().chunks;
}

function bm25Scores(query: string[], idx: Index): number[] {
  const N = idx.chunks.length;
  const k1 = 1.4;
  const b = 0.75;
  const q = new Set(query);
  return idx.chunks.map((c, i) => {
    let s = 0;
    for (const term of q) {
      const f = idx.tf[i].get(term);
      if (!f) continue;
      const n = idx.df.get(term) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * c.tokens.length) / idx.avgLen)));
    }
    return s;
  });
}

// ---------- Dense vectors (cached on disk by content hash) ----------
const EMB_FILE = () => path.join(DATA_DIR, "embeddings.json");
const hash = (s: string) => createHash("sha1").update(s).digest("hex");
const embedText = (c: Chunk) => `${c.title} › ${c.section}\n${c.text}`;
// vectors from different models (OpenAI 1536-d vs Gemini 3072-d) must never mix
const vecKey = (c: Chunk) => hash(`${embedModel()}|${embedText(c)}`);

async function embCache(): Promise<Record<string, number[]>> {
  if (!g.__aihasEmb) {
    if (mongoEnabled()) {
      // shared by all server instances, so a fresh instance does not re-embed the KB
      try {
        g.__aihasEmb = await loadEmbeddings();
      } catch (err) {
        console.warn("[kb] could not load embeddings from MongoDB:", (err as Error).message);
        return {};
      }
    } else {
      try {
        g.__aihasEmb = JSON.parse(fs.readFileSync(EMB_FILE(), "utf8"));
      } catch {
        g.__aihasEmb = {};
      }
    }
  }
  return g.__aihasEmb!;
}

async function chunkVectors(chunks: Chunk[]): Promise<(number[] | null)[] | null> {
  if (!hasLLM()) return null;
  const cache = await embCache();
  const missing = chunks.filter((c) => !cache[vecKey(c)]);
  if (missing.length) {
    try {
      const vecs = await embed(missing.map(embedText));
      missing.forEach((c, i) => (cache[vecKey(c)] = vecs[i]));
      if (mongoEnabled()) {
        await saveEmbeddings(Object.fromEntries(missing.map((c, i) => [vecKey(c), vecs[i]]))).catch((err) =>
          console.warn("[kb] could not save embeddings to MongoDB:", (err as Error).message),
        );
      } else {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(EMB_FILE(), JSON.stringify(cache));
      }
    } catch (err) {
      console.warn("[kb] embedding failed, using BM25 only:", (err as Error).message);
      return null;
    }
  }
  return chunks.map((c) => cache[vecKey(c)] ?? null);
}

/** Pre-compute embeddings for every chunk (called after ingestion). */
export async function warmEmbeddings() {
  await chunkVectors(loadChunks());
}

function cosine(a: number[], b: number[]) {
  let dot = 0,
    na = 0,
    nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

function coverageOf(chunk: Chunk, qCore: Set<string>): number {
  if (!qCore.size) return 0;
  const set = new Set(chunk.tokens);
  let hit = 0;
  for (const t of qCore) {
    const syn = (SYNONYMS[t] ?? []).map(stem);
    if (set.has(t) || syn.some((s) => set.has(s))) hit++;
  }
  return hit / qCore.size;
}

export interface RetrieveOptions {
  k?: number;
  rerank?: boolean;
}

export async function retrieve(query: string, opts: RetrieveOptions = {}): Promise<RetrievedChunk[]> {
  const k = opts.k ?? 5;
  const idx = buildIndex();
  if (!idx.chunks.length) return [];
  const qTokens = tokenize(query, true);
  const qCore = new Set(tokenize(query));

  // sparse ranking
  const bm = bm25Scores(qTokens, idx);
  const sparseRank = bm
    .map((s, i) => ({ i, s }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s);

  // dense ranking
  let cos: (number | null)[] | null = null;
  const vectors = await chunkVectors(idx.chunks);
  if (vectors) {
    try {
      const [qv] = await embed([query]);
      cos = vectors.map((v) => (v ? cosine(qv, v) : null));
    } catch {
      cos = null;
    }
  }
  const denseRank = cos
    ? cos
        .map((s, i) => ({ i, s: s ?? -1 }))
        .filter((x) => x.s > similarityRange().floor - 0.05)
        .sort((a, b) => b.s - a.s)
        .slice(0, 20)
    : [];

  // Reciprocal Rank Fusion
  const fused = new Map<number, number>();
  sparseRank.forEach((x, r) => fused.set(x.i, (fused.get(x.i) ?? 0) + 1 / (RRF_K + r + 1)));
  denseRank.forEach((x, r) => fused.set(x.i, (fused.get(x.i) ?? 0) + 1 / (RRF_K + r + 1)));
  const maxF = Math.max(...fused.values(), 1e-9);

  let results: RetrievedChunk[] = [...fused.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, Math.max(k, 8))
    .map(([i, f]) => ({
      chunk: idx.chunks[i],
      score: f / maxF,
      bm25: bm[i],
      coverage: coverageOf(idx.chunks[i], qCore),
      cosine: cos ? cos[i] : null,
    }));

  if (opts.rerank && hasLLM() && results.length > 1) {
    results = await llmRerank(query, results);
  }
  return results.slice(0, k);
}

async function llmRerank(query: string, results: RetrievedChunk[]): Promise<RetrievedChunk[]> {
  try {
    const list = results.map((r, i) => `(${i}) ${r.chunk.title} › ${r.chunk.section}: ${r.chunk.text.slice(0, 400)}`).join("\n\n");
    const { data } = await jsonCompletion<{ ranking: number[] }>(
      'You rank IT knowledge-base passages by how well they answer the question. Return JSON {"ranking":[indices best→worst]} including only relevant passages.',
      `Question: ${query}\n\nPassages:\n${list}`,
    );
    const order = (data.ranking ?? []).filter((i) => Number.isInteger(i) && results[i]);
    const seen = new Set(order);
    const ranked = [...order.map((i) => results[i]), ...results.filter((_, i) => !seen.has(i))];
    return ranked.map((r, i) => ({ ...r, score: 1 - i / ranked.length }));
  } catch (err) {
    console.warn("[kb] rerank failed:", (err as Error).message);
    return results;
  }
}

/**
 * Retrieval confidence for the answer-vs-handoff decision.
 * Dense similarity when available, otherwise query-term coverage + BM25 strength.
 */
export function retrievalConfidence(top: RetrievedChunk | undefined): number {
  if (!top) return 0;
  const lexical = 0.65 * top.coverage + 0.35 * Math.min(1, top.bm25 / 6);
  if (top.cosine !== null) {
    // per-model calibration: floor ≈ unrelated, ceil ≈ clearly on-topic (see llm.ts)
    const { floor, ceil } = similarityRange();
    const dense = Math.max(0, Math.min(1, (top.cosine - floor) / (ceil - floor)));
    return Math.round(Math.max(dense, 0.5 * dense + 0.5 * lexical) * 100) / 100;
  }
  return Math.round(lexical * 100) / 100;
}

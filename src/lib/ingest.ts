import fs from "node:fs";
import path from "node:path";
import { audit, guardrailEvent, newId, now, read, track, tx } from "./store";
import { deleteFiles, findFiles, mongoEnabled, putFile } from "./mongo";
import type { KbDocument, User } from "./types";
import { chunkDocument, invalidateIndex, listSourceDocs, seedDocId, SEED_DIR, UPLOAD_DIR, warmEmbeddings } from "./kb";
import { scanDocumentForInjection } from "./guardrails";
import { HttpError } from "./auth";

/**
 * Ingestion pipeline (runs as a background job after upload):
 *   parse (md/txt/docx/pdf) → clean → injection scan → chunk → index (+ embed)
 * Status: queued → processing → indexed | failed. Re-uploading the same title bumps the version.
 */

export const ALLOWED_EXT = [".md", ".markdown", ".txt", ".docx", ".pdf"];
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const CATEGORIES = ["account", "network", "hardware", "software", "email", "access", "security", "policy", "general"];

async function extractText(buf: Buffer, ext: string): Promise<string> {
  if (ext === ".docx") {
    const mammoth = await import("mammoth");
    return (await mammoth.extractRawText({ buffer: buf })).value;
  }
  if (ext === ".pdf") {
    const { extractText: pdfText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await pdfText(pdf, { mergePages: true });
    return Array.isArray(text) ? text.join("\n\n") : text;
  }
  return buf.toString("utf8");
}

/** Turn plain text into our markdown shape so headings become sections. */
function normalize(text: string, title: string, category: string): string {
  let t = text.replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  t = t.replace(/^#\s+.*\n?/m, ""); // we write our own H1
  if (!/^##\s+/m.test(t)) {
    // plain text: treat short title-like lines followed by text as section headings
    t = t.replace(/^([A-Z][^\n.!?]{2,60})\n(?=\S)/gm, "## $1\n");
    if (!/^##\s+/m.test(t)) t = `## Overview\n${t}`;
  }
  return `# ${title}\n<!-- category: ${category} -->\n\n${t}\n`;
}

export async function uploadDocument(actor: User, file: File, opts: { title?: string; category?: string }): Promise<KbDocument> {
  const ext = path.extname(file.name).toLowerCase();
  if (!ALLOWED_EXT.includes(ext)) throw new HttpError(415, "unsupported_type", `Supported formats: ${ALLOWED_EXT.join(", ")}`);
  if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(413, "too_large", "Max file size is 5 MB.");
  const buf = Buffer.from(await file.arrayBuffer());
  // title: explicit > markdown H1 > file name
  const h1 = [".md", ".markdown", ".txt"].includes(ext) ? buf.toString("utf8").match(/^#\s+(.+)$/m)?.[1]?.trim() : undefined;
  const title = (opts.title?.trim() || h1 || path.basename(file.name, ext).replace(/[-_]+/g, " ")).slice(0, 120);
  const category = CATEGORIES.includes(opts.category ?? "") ? opts.category! : "general";

  const doc = tx((db) => {
    // same title => new version of the existing doc
    const existing = Object.values(db.kbDocs).find((d) => d.source === "upload" && d.title.toLowerCase() === title.toLowerCase());
    const d: KbDocument = existing
      ? { ...existing, version: existing.version + 1, status: "queued", error: undefined, updatedAt: now(), file: file.name, category }
      : { id: `doc-${newId().slice(0, 8)}`, title, file: file.name, source: "upload", category, version: 1, status: "queued", chunkCount: 0, createdAt: now(), updatedAt: now() };
    db.kbDocs[d.id] = d;
    audit(db, actor, existing ? "kb.version_uploaded" : "kb.uploaded", d.id, `${file.name} v${d.version}`);
    return d;
  });

  fs.mkdirSync(path.join(UPLOAD_DIR, "originals"), { recursive: true });
  fs.writeFileSync(path.join(UPLOAD_DIR, "originals", `${doc.id}${ext}`), buf);
  if (mongoEnabled()) {
    // serverless instances lose local files: keep the upload in MongoDB, and process it
    // before the request ends (a frozen function would leave it "queued" forever)
    await putFile(`originals/${doc.id}${ext}`, buf);
    await processDocument(doc.id, actor.id);
    return read((db) => db.kbDocs[doc.id]) ?? doc;
  }
  void processDocument(doc.id, actor.id); // background job
  return doc;
}

function setStatus(id: string, patch: Partial<KbDocument>) {
  tx((db) => {
    if (db.kbDocs[id]) db.kbDocs[id] = { ...db.kbDocs[id], ...patch, updatedAt: now() };
  });
}

export async function processDocument(id: string, actorId: string) {
  const doc = read((db) => db.kbDocs[id]);
  if (!doc) return;
  setStatus(id, { status: "processing" });
  try {
    const dir = path.join(UPLOAD_DIR, "originals");
    fs.mkdirSync(dir, { recursive: true });
    if (mongoEnabled() && !fs.readdirSync(dir).some((f) => f.startsWith(`${id}.`))) {
      // uploaded on another server instance: fetch the original from MongoDB
      for (const f of await findFiles([`originals/${id}.`])) fs.writeFileSync(path.join(UPLOAD_DIR, f.name), f.data);
    }
    const orig = fs.readdirSync(dir).find((f) => f.startsWith(`${id}.`));
    if (!orig) throw new Error("Original file missing");
    const raw = await extractText(fs.readFileSync(path.join(dir, orig)), path.extname(orig).toLowerCase());
    if (raw.trim().length < 20) throw new Error("No readable text found in the document");

    const threat = scanDocumentForInjection(raw);
    if (threat) {
      tx((db) => guardrailEvent(db, actorId, "doc_quarantined", `${doc.title}: ${threat}`));
      throw new Error(`Quarantined: document contains instructions aimed at the AI (${threat.split(":")[0]})`);
    }

    const md = normalize(raw, doc.title, doc.category);
    const { chunks } = chunkDocument(md, { docId: id, file: doc.file, version: doc.version });
    if (!chunks.length) throw new Error("Document produced no chunks");
    fs.writeFileSync(path.join(UPLOAD_DIR, `${id}.md`), md);
    if (mongoEnabled()) await putFile(`${id}.md`, Buffer.from(md, "utf8"));
    setStatus(id, { status: "indexed", chunkCount: chunks.length, error: undefined });
    invalidateIndex();
    await warmEmbeddings().catch(() => undefined);
  } catch (err) {
    setStatus(id, { status: "failed", error: (err as Error).message });
  }
}

export function reindexDocument(actor: User, id: string) {
  const doc = read((db) => db.kbDocs[id]);
  if (id.startsWith("seed-")) {
    // seed docs are re-read from disk; bump version so the index rebuilds
    tx((db) => {
      const cur = db.kbDocs[id];
      db.kbDocs[id] = cur
        ? { ...cur, version: cur.version + 1, updatedAt: now() }
        : seedRecord(id, 2);
      audit(db, actor, "kb.reindexed", id);
    });
    invalidateIndex();
    return;
  }
  if (!doc) throw new HttpError(404, "not_found", "Document not found.");
  tx((db) => {
    db.kbDocs[id] = { ...db.kbDocs[id], version: db.kbDocs[id].version + 1, status: "queued", updatedAt: now() };
    audit(db, actor, "kb.reindexed", id);
  });
  // MongoDB mode: the request waits for it (see track) so serverless hosts don't cut it off
  void track(processDocument(id, actor.id));
}

export function deleteDocument(actor: User, id: string) {
  tx((db) => {
    if (id.startsWith("seed-")) {
      if (!db.kbRemovedSeeds.includes(id)) db.kbRemovedSeeds.push(id);
      delete db.kbDocs[id];
    } else {
      if (!db.kbDocs[id]) throw new HttpError(404, "not_found", "Document not found.");
      delete db.kbDocs[id];
      fs.rmSync(path.join(UPLOAD_DIR, `${id}.md`), { force: true });
      const dir = path.join(UPLOAD_DIR, "originals");
      if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter((f) => f.startsWith(`${id}.`))) fs.rmSync(path.join(dir, f), { force: true });
      if (mongoEnabled()) void track(deleteFiles([`${id}.`, `originals/${id}.`]));
    }
    audit(db, actor, "kb.deleted", id);
  });
  invalidateIndex(); // chunks (and their vectors) drop out of the index immediately
}

export function restoreSeeds(actor: User) {
  tx((db) => {
    db.kbRemovedSeeds = [];
    audit(db, actor, "kb.seeds_restored");
  });
  invalidateIndex();
}

function seedRecord(id: string, version = 1): KbDocument {
  const file = fs.readdirSync(SEED_DIR).find((f) => seedDocId(f) === id) ?? id;
  const raw = fs.existsSync(path.join(SEED_DIR, file)) ? fs.readFileSync(path.join(SEED_DIR, file), "utf8") : "";
  const parsed = chunkDocument(raw, { docId: id, file });
  return {
    id,
    title: parsed.title,
    file,
    source: "seed",
    category: parsed.category,
    version,
    status: "indexed",
    chunkCount: parsed.chunks.length,
    createdAt: now(),
    updatedAt: now(),
  };
}

/** All documents for the KB management UI. */
export function listDocuments(): KbDocument[] {
  const registry = read((db) => db.kbDocs);
  return listSourceDocs()
    .map((d) => {
      if (registry[d.docId]) {
        const r = registry[d.docId];
        if (r.source === "seed") {
          const fresh = seedRecord(d.docId, r.version);
          return { ...fresh, createdAt: r.createdAt, updatedAt: r.updatedAt };
        }
        return r;
      }
      return seedRecord(d.docId);
    })
    .sort((a, b) => a.title.localeCompare(b.title));
}

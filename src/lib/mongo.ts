import { Binary, MongoClient, type Collection } from "mongodb";

/**
 * MongoDB Atlas persistence (enabled when MONGODB_URI is set).
 * Collections:
 *  - state:      one document {_id:"main", version, json} holding the whole store as JSON text
 *                (JSON text keeps keys like emails intact; ~300 KB, far below the 16 MB limit)
 *  - embeddings: one document per KB chunk vector {_id: hash, v: number[]}
 *  - files:      uploaded KB files {_id: "originals/<id>.pdf" | "<id>.md", data: Binary}
 */
export const mongoEnabled = () => Boolean(process.env.MONGODB_URI);

interface StateDoc {
  _id: string;
  version: number;
  json: string;
  updatedAt: Date;
}
interface EmbeddingDoc {
  _id: string;
  v: number[];
}
interface FileDoc {
  _id: string;
  data: Binary;
  updatedAt: Date;
}

const g = globalThis as unknown as { __aihasMongo?: Promise<MongoClient> };

async function client(): Promise<MongoClient> {
  if (!g.__aihasMongo) {
    const c = new MongoClient(process.env.MONGODB_URI!, { maxPoolSize: 5, serverSelectionTimeoutMS: 8000, appName: "ai-has" });
    g.__aihasMongo = c.connect().catch((err) => {
      g.__aihasMongo = undefined; // retry on the next request
      throw err;
    });
  }
  return g.__aihasMongo;
}

async function col<T extends { _id: string }>(name: string): Promise<Collection<T>> {
  return (await client()).db(process.env.MONGODB_DB || "aihas").collection<T>(name);
}

// ---------- store snapshot ----------
export const STATE_ID = "main";

export async function stateVersion(): Promise<number | null> {
  const d = await (await col<StateDoc>("state")).findOne({ _id: STATE_ID }, { projection: { version: 1 } });
  return d ? d.version : null;
}

export async function loadState(): Promise<{ version: number; json: string } | null> {
  const d = await (await col<StateDoc>("state")).findOne({ _id: STATE_ID });
  return d ? { version: d.version, json: d.json } : null;
}

/** Create the document if it does not exist yet. Returns false if another instance created it first. */
export async function createState(json: string): Promise<boolean> {
  try {
    await (await col<StateDoc>("state")).insertOne({ _id: STATE_ID, version: 1, json, updatedAt: new Date() });
    return true;
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return false; // duplicate key
    throw err;
  }
}

/** Compare-and-swap: only writes if nobody saved since `expected`. */
export async function saveState(expected: number, json: string): Promise<boolean> {
  const r = await (await col<StateDoc>("state")).updateOne(
    { _id: STATE_ID, version: expected },
    { $set: { json, updatedAt: new Date() }, $inc: { version: 1 } },
  );
  return r.matchedCount === 1;
}

/** Unconditional overwrite (admin "reset demo data"). Returns the new version. */
export async function forceState(json: string): Promise<number> {
  const r = await (await col<StateDoc>("state")).findOneAndUpdate(
    { _id: STATE_ID },
    { $set: { json, updatedAt: new Date() }, $inc: { version: 1 } },
    { upsert: true, returnDocument: "after" },
  );
  return r?.version ?? 1;
}

// ---------- shared JWT secret (only used when JWT_SECRET is not set) ----------
export async function getOrCreateSecret(): Promise<string> {
  const config = await col<{ _id: string; value: string }>("config");
  const { randomBytes } = await import("node:crypto");
  const r = await config.findOneAndUpdate(
    { _id: "jwt_secret" },
    { $setOnInsert: { value: randomBytes(32).toString("hex") } },
    { upsert: true, returnDocument: "after" },
  );
  return r!.value;
}

// ---------- embeddings ----------
export async function loadEmbeddings(): Promise<Record<string, number[]>> {
  const out: Record<string, number[]> = {};
  for await (const d of (await col<EmbeddingDoc>("embeddings")).find({})) out[d._id] = d.v;
  return out;
}

export async function saveEmbeddings(entries: Record<string, number[]>) {
  const ops = Object.entries(entries).map(([k, v]) => ({
    replaceOne: { filter: { _id: k }, replacement: { _id: k, v }, upsert: true },
  }));
  if (ops.length) await (await col<EmbeddingDoc>("embeddings")).bulkWrite(ops, { ordered: false });
}

// ---------- uploaded files ----------
export async function putFile(name: string, data: Buffer) {
  await (await col<FileDoc>("files")).replaceOne({ _id: name }, { data: new Binary(data), updatedAt: new Date() }, { upsert: true });
}

export async function getFiles(names: string[]): Promise<{ name: string; data: Buffer }[]> {
  if (!names.length) return [];
  const docs = await (await col<FileDoc>("files")).find({ _id: { $in: names } }).toArray();
  return docs.map((d) => ({ name: d._id, data: Buffer.from(d.data.buffer) }));
}

/** Files whose name starts with one of the prefixes (e.g. "originals/doc-1234."). */
export async function findFiles(prefixes: string[]): Promise<{ name: string; data: Buffer }[]> {
  if (!prefixes.length) return [];
  const re = prefixes.map((p) => new RegExp(`^${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  const docs = await (await col<FileDoc>("files")).find({ _id: { $in: re } }).toArray();
  return docs.map((d) => ({ name: d._id, data: Buffer.from(d.data.buffer) }));
}

export async function deleteFiles(prefixes: string[]) {
  if (!prefixes.length) return;
  const re = prefixes.map((p) => new RegExp(`^${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  await (await col<FileDoc>("files")).deleteMany({ _id: { $in: re } });
}

export async function deleteAllFiles() {
  await (await col<FileDoc>("files")).deleteMany({});
}

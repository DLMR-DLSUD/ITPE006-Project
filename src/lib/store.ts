import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type {
  ActionLog,
  AuditEntry,
  Conversation,
  DirectoryAccount,
  EmailOtp,
  GuardrailEvent,
  KbDocument,
  LlmTrace,
  MailMessage,
  ProposedAction,
  Settings,
  Ticket,
  User,
  WebhookDelivery,
  WebhookEndpoint,
} from "./types";
import { hashPassword } from "./password";
import { merge3 } from "./merge";
import {
  createState,
  deleteAllFiles,
  forceState,
  getFiles,
  getOrCreateSecret,
  loadState,
  mongoEnabled,
  saveState,
  stateVersion,
} from "./mongo";

/**
 * Persistence, two modes:
 *  - File (default): data/store.json. Read-modify-write is synchronous, so requests in one
 *    Node process never interleave inside a transaction.
 *  - MongoDB (MONGODB_URI set): the same in-memory store, but every API request first loads
 *    the latest snapshot from MongoDB (syncStore) and saves its changes back afterwards
 *    (persistStore) with a version check. If another server instance saved in between, both
 *    sets of changes are merged (merge.ts). This lets several serverless instances (Vercel)
 *    share one store without changing the synchronous tx()/read() API used everywhere.
 * Every collection mirrors a relational table (see docs/ARCHITECTURE.md ERD).
 */
export interface DB {
  users: Record<string, User>;
  directory: Record<string, DirectoryAccount>;
  conversations: Record<string, Conversation>;
  actions: Record<string, ProposedAction>;
  actionLogs: ActionLog[];
  tickets: Ticket[];
  kbDocs: Record<string, KbDocument>;
  kbRemovedSeeds: string[];
  traces: LlmTrace[];
  guardrailEvents: GuardrailEvent[];
  audit: AuditEntry[];
  mail: MailMessage[];
  /** keyed by lower-case email */
  otps: Record<string, EmailOtp>;
  webhooks: WebhookEndpoint[];
  webhookDeliveries: WebhookDelivery[];
  settings: Settings;
  seq: { ticket: number; jira: number };
  seededAt?: string;
}

export const DATA_DIR = process.env.AIHAS_DATA_DIR ?? path.join(process.cwd(), "data");
const FILE = () => path.join(DATA_DIR, "store.json");

export const DEFAULT_SETTINGS: Settings = {
  confidenceThreshold: 0.45,
  topK: 5,
  llmRerank: false,
  llmInjectionCheck: false,
  simulateDirectoryOutage: false,
  rateLimitPerMinute: 30,
};

export const DEMO_PASSWORD = "Demo@1234";
const DEMO_USERS: { email: string; name: string; role: User["role"]; department: string }[] = [
  { email: "employee@demo.com", name: "Erin Employee", role: "employee", department: "Sales" },
  { email: "agent@demo.com", name: "Alex Agent", role: "agent", department: "IT Service Desk" },
  { email: "admin@demo.com", name: "Ada Admin", role: "admin", department: "IT Operations" },
  { email: "maria.santos@demo.com", name: "Maria Santos", role: "employee", department: "Finance" },
  { email: "jose.reyes@demo.com", name: "Jose Reyes", role: "employee", department: "Marketing" },
];

export const now = () => new Date().toISOString();
export const newId = () => randomUUID();

function empty(): DB {
  return {
    users: {},
    directory: {},
    conversations: {},
    actions: {},
    actionLogs: [],
    tickets: [],
    kbDocs: {},
    kbRemovedSeeds: [],
    traces: [],
    guardrailEvents: [],
    audit: [],
    mail: [],
    otps: {},
    webhooks: [],
    webhookDeliveries: [],
    settings: { ...DEFAULT_SETTINGS },
    seq: { ticket: 1000, jira: 100 },
  };
}

function seedUsers(db: DB) {
  for (const u of DEMO_USERS) {
    if (Object.values(db.users).some((x) => x.email === u.email)) continue;
    // fixed id, so a session stays valid on any server instance (serverless hosts seed each instance separately)
    const id = `demo-${u.email.split("@")[0]}`;
    db.users[id] = { id, ...u, passwordHash: hashPassword(DEMO_PASSWORD), createdAt: now(), updatedAt: now() };
    db.directory[u.email] = {
      email: u.email,
      locked: u.email === "employee@demo.com", // so "I'm locked out" works in the demo
      failedAttempts: u.email === "employee@demo.com" ? 5 : 0,
      passwordChangedAt: now(),
      mustChangePassword: false,
    };
  }
  db.seededAt = db.seededAt ?? now();
}

/**
 * In-memory cache with write-behind: reads come from memory; writes are batched to disk
 * (≤ WRITE_DELAY_MS later, flushed on exit). If another process (e.g. `npm run seed`)
 * changes the file, its mtime differs from our last write and we reload it.
 */
const WRITE_DELAY_MS = 100;
const g = globalThis as unknown as {
  __aihasDb?: { db: DB; file: string; mtimeMs: number; dirty: boolean; rev?: number };
  __aihasTimer?: ReturnType<typeof setTimeout>;
  // MongoDB mode: version and JSON of the snapshot we last loaded/saved (the merge base)
  __aihasMongoState?: { version: number; base: string; force?: boolean };
  __aihasLock?: Promise<unknown>;
  __aihasPending?: Set<Promise<unknown>>;
  __aihasRestored?: Set<string>;
  __aihasSecret?: string;
};

const hydrate = (raw: Partial<DB>): DB => ({ ...empty(), ...raw, settings: { ...DEFAULT_SETTINGS, ...(raw.settings ?? {}) } });

function fileMtime(): number {
  try {
    return fs.statSync(FILE()).mtimeMs;
  } catch {
    return -1;
  }
}

function readLocalFile(): DB | null {
  try {
    return hydrate(JSON.parse(fs.readFileSync(FILE(), "utf8")));
  } catch {
    return null;
  }
}

function load(): DB {
  if (mongoEnabled()) {
    if (g.__aihasDb) return g.__aihasDb.db;
    throw new Error("Store not loaded: syncStore() must run before reading data (MongoDB mode).");
  }
  const c = g.__aihasDb;
  if (c && c.file === FILE() && (c.dirty || fileMtime() === c.mtimeMs)) return c.db;
  const db = readLocalFile() ?? empty();
  g.__aihasDb = { db, file: FILE(), mtimeMs: fileMtime(), dirty: false };
  if (!Object.keys(db.users).length) {
    seedUsers(db);
    save(db);
  }
  return db;
}

function scheduleSave(db: DB) {
  if (g.__aihasDb?.db === db) {
    g.__aihasDb.dirty = true;
    g.__aihasDb.rev = (g.__aihasDb.rev ?? 0) + 1;
  }
  if (g.__aihasTimer) return;
  if (mongoEnabled()) {
    // requests save on their own when they finish; this catches background work
    // (webhook retries, ingestion) on long-running servers
    g.__aihasTimer = setTimeout(() => {
      g.__aihasTimer = undefined;
      persistStore().catch((err) => console.error("[store] background save failed:", (err as Error).message));
    }, 1000);
    return;
  }
  g.__aihasTimer = setTimeout(() => {
    g.__aihasTimer = undefined;
    const cur = g.__aihasDb; // always the current cache, never a captured stale copy
    if (cur?.dirty) save(cur.db);
  }, WRITE_DELAY_MS);
}

/** Write pending changes now (used on shutdown and before handing data to other processes). */
export function flush() {
  if (mongoEnabled()) return; // MongoDB mode saves asynchronously via persistStore()
  if (g.__aihasTimer) clearTimeout(g.__aihasTimer);
  g.__aihasTimer = undefined;
  const cur = g.__aihasDb;
  if (cur?.dirty) save(cur.db);
}
if (!(globalThis as { __aihasExitHook?: boolean }).__aihasExitHook) {
  (globalThis as { __aihasExitHook?: boolean }).__aihasExitHook = true;
  process.on("exit", flush);
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.once(sig, () => {
      flush();
      process.exit(0);
    });
  }
}

// cap unbounded logs so the stored snapshot stays small
function capLogs(db: DB) {
  db.traces = db.traces.slice(-5000);
  db.guardrailEvents = db.guardrailEvents.slice(-2000);
  db.audit = db.audit.slice(-3000);
  db.actionLogs = db.actionLogs.slice(-3000);
  db.webhookDeliveries = db.webhookDeliveries.slice(-1000);
  db.mail = db.mail.slice(-500);
}

function save(db: DB) {
  if (mongoEnabled()) {
    // first load in MongoDB mode (seeding): saved by persistStore() at the end of the request
    g.__aihasDb = { db, file: "mongodb", mtimeMs: 0, dirty: true, rev: (g.__aihasDb?.rev ?? 0) + 1 };
    return;
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  capLogs(db);
  const tmp = `${FILE()}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db));
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, FILE());
      g.__aihasDb = { db, file: FILE(), mtimeMs: fileMtime(), dirty: false };
      return;
    } catch (err) {
      // Windows can briefly lock the target while another reader has it open
      if (i >= 5) throw err;
      const until = Date.now() + 15;
      while (Date.now() < until) {
        /* spin briefly */
      }
    }
  }
}

/** Read-modify-write transaction. */
export function tx<T>(fn: (db: DB) => T): T {
  const db = load();
  const out = fn(db);
  scheduleSave(db);
  return out;
}

export function read<T>(fn: (db: DB) => T): T {
  return fn(load());
}

export function nextTicketId(db: DB) {
  db.seq.ticket += 1;
  return `TCK-${db.seq.ticket}`;
}

export function audit(db: DB, actor: { id: string; email: string } | null, action: string, target?: string, detail?: string) {
  db.audit.push({
    id: newId(),
    ts: now(),
    actorId: actor?.id ?? "system",
    actorEmail: actor?.email ?? "system",
    action,
    target,
    detail,
  });
}

export function guardrailEvent(db: DB, userId: string, type: GuardrailEvent["type"], detail: string) {
  db.guardrailEvents.push({ id: newId(), ts: now(), userId, type, detail });
}

export function publicUser(u: User) {
  const { passwordHash: _ph, ...rest } = u;
  void _ph;
  return rest;
}

/** Wipe all data and re-seed demo users (keeps nothing but the KB seed files on disk). */
export function resetStore() {
  if (g.__aihasTimer) clearTimeout(g.__aihasTimer);
  g.__aihasTimer = undefined;
  const db = empty();
  seedUsers(db);
  save(db);
  if (mongoEnabled()) {
    // overwrite the shared snapshot instead of merging with it
    if (g.__aihasMongoState) g.__aihasMongoState.force = true;
    track(deleteAllFiles());
    g.__aihasRestored = new Set();
  }
  const uploads = path.join(DATA_DIR, "kb");
  fs.rmSync(uploads, { recursive: true, force: true });
}

// ---------- MongoDB mode ----------

/** Run async store work one at a time per server instance. */
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = (g.__aihasLock ?? Promise.resolve()).catch(() => undefined).then(fn);
  g.__aihasLock = next.catch(() => undefined);
  return next;
}

/**
 * Register async work (e.g. a file upload to MongoDB) that must finish before the request's
 * changes are saved. In file mode it just runs.
 */
export function track<T>(p: Promise<T>): Promise<T> {
  if (!mongoEnabled()) return p;
  const set = (g.__aihasPending ??= new Set());
  const watched = p.finally(() => set.delete(watched));
  set.add(watched);
  return p;
}

/** Load the latest snapshot from MongoDB if another instance changed it. No-op in file mode. */
export async function syncStore(): Promise<void> {
  if (!mongoEnabled()) return;
  if (!process.env.JWT_SECRET && !g.__aihasSecret) g.__aihasSecret = await getOrCreateSecret();
  await withLock(async () => {
    if (g.__aihasDb?.dirty) await persistUnlocked(); // never drop unsaved local changes
    const remoteVersion = await stateVersion();
    if (remoteVersion !== null && g.__aihasDb && remoteVersion === g.__aihasMongoState?.version) return;
    if (remoteVersion === null) {
      // first run against this database: migrate the local data/store.json if there is one
      const db = readLocalFile() ?? empty();
      if (!Object.keys(db.users).length) seedUsers(db);
      capLogs(db);
      const json = JSON.stringify(db);
      if (await createState(json)) {
        g.__aihasDb = { db, file: "mongodb", mtimeMs: 0, dirty: false, rev: 0 };
        g.__aihasMongoState = { version: 1, base: json };
        return;
      }
    }
    const s = await loadState();
    if (!s) throw new Error("MongoDB store document is missing.");
    const db = hydrate(JSON.parse(s.json));
    g.__aihasDb = { db, file: "mongodb", mtimeMs: 0, dirty: false, rev: 0 };
    g.__aihasMongoState = { version: s.version, base: s.json };
    if (!Object.keys(db.users).length) {
      seedUsers(db);
      g.__aihasDb.dirty = true;
    }
  });
  await restoreUploads();
}

/** Save this instance's changes to MongoDB (merging with concurrent saves). No-op in file mode. */
export async function persistStore(): Promise<void> {
  if (!mongoEnabled()) return;
  if (g.__aihasPending?.size) await Promise.allSettled([...g.__aihasPending]);
  await withLock(persistUnlocked);
}

async function persistUnlocked(): Promise<void> {
  const c = g.__aihasDb;
  const st = g.__aihasMongoState;
  if (!c?.dirty || !st) return;
  for (let attempt = 0; attempt < 8; attempt++) {
    capLogs(c.db);
    const rev = c.rev;
    const json = JSON.stringify(c.db);
    if (st.force) {
      st.version = await forceState(json);
      st.force = false;
    } else if (await saveState(st.version, json)) {
      st.version += 1;
    } else {
      // another instance saved first: merge its changes with ours, then try again
      const remote = await loadState();
      if (!remote) throw new Error("MongoDB store document is missing.");
      const base = JSON.parse(st.base) as DB;
      const theirs = JSON.parse(remote.json) as DB;
      const ours = c.db;
      const merged = hydrate(merge3(base, ours, theirs) as DB);
      // counters: keep both sides' increments so ids keep moving forward
      for (const k of ["ticket", "jira"] as const) merged.seq[k] = theirs.seq[k] + Math.max(0, ours.seq[k] - base.seq[k]);
      for (const k of Object.keys(merged) as (keyof DB)[]) (ours as unknown as Record<string, unknown>)[k] = merged[k];
      st.version = remote.version;
      st.base = remote.json;
      continue;
    }
    st.base = json;
    if (c.rev === rev) c.dirty = false; // changes made while we were saving stay dirty
    return;
  }
  throw new Error("Could not save changes: too many concurrent updates.");
}

/** Download uploaded KB files this instance has not seen yet (they live in MongoDB). */
async function restoreUploads() {
  const db = g.__aihasDb?.db;
  if (!db) return;
  const seen = (g.__aihasRestored ??= new Set());
  const dir = path.join(DATA_DIR, "kb");
  const wanted = Object.values(db.kbDocs)
    .filter((d) => d.source === "upload" && d.status === "indexed")
    .map((d) => ({ name: `${d.id}.md`, key: `${d.id}@${d.version}` }))
    .filter((f) => !seen.has(f.key) && !fs.existsSync(path.join(dir, f.name)));
  if (!wanted.length) return;
  const files = await getFiles(wanted.map((f) => f.name));
  fs.mkdirSync(dir, { recursive: true });
  for (const f of files) fs.writeFileSync(path.join(dir, f.name), f.data);
  for (const f of wanted) seen.add(f.key);
}

/** JWT signing secret shared by all instances when JWT_SECRET is not set (MongoDB mode). */
export const sharedSecret = () => g.__aihasSecret;

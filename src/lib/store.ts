import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type {
  ActionLog,
  AuditEntry,
  Conversation,
  DirectoryAccount,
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

/**
 * JSON-file persistence (data/store.json). Read-modify-write is synchronous, so
 * requests in one Node process never interleave inside a transaction.
 * Every collection mirrors a relational table (see docs/ARCHITECTURE.md ERD), so
 * swapping in Postgres means re-implementing tx()/read() only.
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
  __aihasDb?: { db: DB; file: string; mtimeMs: number; dirty: boolean };
  __aihasTimer?: ReturnType<typeof setTimeout>;
};

function fileMtime(): number {
  try {
    return fs.statSync(FILE()).mtimeMs;
  } catch {
    return -1;
  }
}

function load(): DB {
  const c = g.__aihasDb;
  if (c && c.file === FILE() && (c.dirty || fileMtime() === c.mtimeMs)) return c.db;
  let db: DB;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE(), "utf8"));
    db = { ...empty(), ...raw, settings: { ...DEFAULT_SETTINGS, ...(raw.settings ?? {}) } };
  } catch {
    db = empty();
  }
  g.__aihasDb = { db, file: FILE(), mtimeMs: fileMtime(), dirty: false };
  if (!Object.keys(db.users).length) {
    seedUsers(db);
    save(db);
  }
  return db;
}

function scheduleSave(db: DB) {
  if (g.__aihasDb?.db === db) g.__aihasDb.dirty = true;
  if (g.__aihasTimer) return;
  g.__aihasTimer = setTimeout(() => {
    g.__aihasTimer = undefined;
    const cur = g.__aihasDb; // always the current cache, never a captured stale copy
    if (cur?.dirty) save(cur.db);
  }, WRITE_DELAY_MS);
}

/** Write pending changes now (used on shutdown and before handing data to other processes). */
export function flush() {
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

function save(db: DB) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // cap unbounded logs so the file stays small
  db.traces = db.traces.slice(-5000);
  db.guardrailEvents = db.guardrailEvents.slice(-2000);
  db.audit = db.audit.slice(-3000);
  db.actionLogs = db.actionLogs.slice(-3000);
  db.webhookDeliveries = db.webhookDeliveries.slice(-1000);
  db.mail = db.mail.slice(-500);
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
  const uploads = path.join(DATA_DIR, "kb");
  fs.rmSync(uploads, { recursive: true, force: true });
}

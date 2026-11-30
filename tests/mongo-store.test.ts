import { beforeEach, describe, expect, it, vi } from "vitest";
import { merge3 } from "@/lib/merge";

// In-memory stand-in for MongoDB, so the MongoDB mode of the store runs without a server.
const fake = vi.hoisted(() => ({
  state: null as { version: number; json: string } | null,
  files: new Map<string, Buffer>(),
  saves: 0,
  conflicts: 0,
}));

vi.mock("@/lib/mongo", () => ({
  mongoEnabled: () => true,
  stateVersion: async () => fake.state?.version ?? null,
  loadState: async () => (fake.state ? { ...fake.state } : null),
  createState: async (json: string) => {
    if (fake.state) return false;
    fake.state = { version: 1, json };
    return true;
  },
  saveState: async (expected: number, json: string) => {
    if (!fake.state || fake.state.version !== expected) {
      fake.conflicts++;
      return false;
    }
    fake.state = { version: expected + 1, json };
    fake.saves++;
    return true;
  },
  forceState: async (json: string) => {
    fake.state = { version: (fake.state?.version ?? 0) + 1, json };
    return fake.state.version;
  },
  getOrCreateSecret: async () => "test-shared-secret",
  getFiles: async (names: string[]) => names.filter((n) => fake.files.has(n)).map((name) => ({ name, data: fake.files.get(name)! })),
  findFiles: async () => [],
  putFile: async (name: string, data: Buffer) => void fake.files.set(name, data),
  deleteFiles: async () => undefined,
  deleteAllFiles: async () => void fake.files.clear(),
  loadEmbeddings: async () => ({}),
  saveEmbeddings: async () => undefined,
}));

const { persistStore, read, syncStore, tx } = await import("@/lib/store");

/** What another server instance would do: load the saved snapshot, change it, save it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test mutates an untyped JSON snapshot
function otherInstanceWrites(change: (db: Record<string, any>) => void) {
  const db = JSON.parse(fake.state!.json);
  change(db);
  fake.state = { version: fake.state!.version + 1, json: JSON.stringify(db) };
}

describe("merge3", () => {
  it("keeps changes from both sides in maps and id-keyed arrays", () => {
    const base = { users: { a: { n: 1 } }, log: [{ id: "1" }], seq: { t: 1 } };
    const ours = { users: { a: { n: 1 }, b: { n: 2 } }, log: [{ id: "1" }, { id: "2" }], seq: { t: 1 } };
    const theirs = { users: { a: { n: 9 } }, log: [{ id: "1" }, { id: "3" }], seq: { t: 1 } };
    expect(merge3(base, ours, theirs)).toEqual({
      users: { a: { n: 9 }, b: { n: 2 } },
      log: [{ id: "1" }, { id: "3" }, { id: "2" }],
      seq: { t: 1 },
    });
  });

  it("merges messages added to the same conversation on two instances", () => {
    const base = { c1: { status: "ai", messages: [{ id: "m1" }] } };
    const ours = { c1: { status: "ai", messages: [{ id: "m1" }, { id: "m2" }] } };
    const theirs = { c1: { status: "agent", messages: [{ id: "m1" }, { id: "m3" }] } };
    expect(merge3(base, ours, theirs)).toEqual({ c1: { status: "agent", messages: [{ id: "m1" }, { id: "m3" }, { id: "m2" }] } });
  });

  it("applies deletions, and lets ours win when both changed the same value", () => {
    const base = { a: 1, b: 2, list: [{ id: "x" }, { id: "y" }] };
    const ours = { a: 5, list: [{ id: "y" }] };
    const theirs = { a: 7, b: 2, list: [{ id: "x" }, { id: "y" }] };
    expect(merge3(base, ours, theirs)).toEqual({ a: 5, list: [{ id: "y" }] });
  });
});

describe("store in MongoDB mode", () => {
  beforeEach(() => {
    fake.state = null;
    fake.files.clear();
    fake.saves = 0;
    fake.conflicts = 0;
  });

  it("creates and seeds the shared snapshot on first use", async () => {
    await syncStore();
    expect(fake.state?.version).toBe(1);
    expect(read((db) => Object.keys(db.users).length)).toBeGreaterThanOrEqual(5);
    expect(Object.keys(JSON.parse(fake.state!.json).users)).toContain("demo-agent");
  });

  it("saves changes at the end of a request and loads changes made by other instances", async () => {
    await syncStore();
    tx((db) => void (db.settings.topK = 7));
    await persistStore();
    expect(JSON.parse(fake.state!.json).settings.topK).toBe(7);

    otherInstanceWrites((db) => (db.settings.topK = 3));
    await syncStore();
    expect(read((db) => db.settings.topK)).toBe(3);
  });

  it("merges instead of overwriting when another instance saved first", async () => {
    await syncStore();
    tx((db) => {
      db.tickets.push({ id: "TCK-1001", title: "ours" } as never);
      db.seq.ticket += 1;
    });
    otherInstanceWrites((db) => {
      db.tickets.push({ id: "TCK-1001-b", title: "theirs" });
      db.seq.ticket += 1;
    });
    await persistStore();

    expect(fake.conflicts).toBe(1);
    const saved = JSON.parse(fake.state!.json);
    expect(saved.tickets.map((t: { title: string }) => t.title).sort()).toEqual(["ours", "theirs"]);
    expect(saved.seq.ticket).toBe(1002); // both increments kept
    expect(read((db) => db.tickets.length)).toBe(2);
  });

  it("restores uploaded KB files that another instance stored", async () => {
    await syncStore();
    otherInstanceWrites((db) => {
      db.kbDocs["doc-up1"] = { id: "doc-up1", title: "Up", file: "up.md", source: "upload", category: "general", version: 1, status: "indexed", chunkCount: 1 };
    });
    fake.files.set("doc-up1.md", Buffer.from("# Up\n\n## Section\nHello there from another instance.\n"));
    await syncStore();
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { DATA_DIR } = await import("@/lib/store");
    expect(fs.readFileSync(path.join(DATA_DIR, "kb", "doc-up1.md"), "utf8")).toContain("another instance");
  });
});

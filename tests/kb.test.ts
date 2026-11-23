import { describe, expect, it } from "vitest";
import { CHUNK_OVERLAP, CHUNK_WORDS, chunkDocument, loadChunks, retrievalConfidence, retrieve, tokenize } from "@/lib/kb";

describe("chunking", () => {
  it("splits by headings and keeps the heading path + category", () => {
    const md = "# VPN Guide\n<!-- category: network -->\n\n## Connect\nStep one.\n\n### macOS\nAllow the extension.\n\n## Errors\nError 809.";
    const { title, category, chunks } = chunkDocument(md, { docId: "d1", file: "vpn.md" });
    expect(title).toBe("VPN Guide");
    expect(category).toBe("network");
    expect(chunks.map((c) => c.section)).toEqual(["Connect", "Connect › macOS", "Errors"]);
    expect(chunks[1].id).toBe("d1#connect-macos");
  });

  it("splits long sections into overlapping windows", () => {
    const words = Array.from({ length: CHUNK_WORDS * 2 }, (_, i) => `w${i}`).join(" ");
    const { chunks } = chunkDocument(`# T\n\n## Long\n${words}`, { docId: "d2", file: "t.md" });
    expect(chunks.length).toBe(3);
    const first = chunks[0].text.split(" ");
    const second = chunks[1].text.split(" ");
    expect(first.length).toBe(CHUNK_WORDS);
    expect(second[0]).toBe(first[CHUNK_WORDS - CHUNK_OVERLAP]); // overlap
    expect(chunks[1].section).toBe("Long (part 2)");
  });

  it("handles plain text without headings", () => {
    const { chunks } = chunkDocument("Just some text about printers and paper jams.", { docId: "d3", file: "x.txt", fallbackTitle: "Printers" });
    expect(chunks).toHaveLength(1);
    expect(chunks[0].title).toBe("Printers");
  });
});

describe("tokenizer", () => {
  it("drops stopwords, stems and expands synonyms", () => {
    expect(tokenize("How do I install apps?")).toEqual(["install", "app"]);
    expect(tokenize("locked out", true)).toEqual(expect.arrayContaining(["lockout"]));
  });
});

describe("hybrid retrieval (local BM25 path)", () => {
  it("indexes all 16 seed SOPs", () => {
    const docs = new Set(loadChunks().map((c) => c.docId));
    expect(docs.size).toBeGreaterThanOrEqual(16);
  });

  it.each([
    ["VPN error 809", "seed-vpn-troubleshooting"],
    ["outlook not syncing", "seed-email-outlook"],
    ["I'm locked out of my account", "seed-account-lockout"],
    ["new phone authenticator", "seed-mfa-setup"],
    ["blue screen stop code", "seed-bsod"],
    ["restore deleted onedrive file", "seed-backup-recovery"],
    ["no audio in teams meeting", "seed-teams-zoom"],
    ["clicked a phishing link", "seed-phishing-reporting|seed-email-outlook"],
  ])("'%s' → %s", async (q, doc) => {
    const hits = await retrieve(q, { k: 3 });
    expect(doc.split("|")).toContain(hits[0].chunk.docId);
    expect(retrievalConfidence(hits[0])).toBeGreaterThanOrEqual(0.45);
  });

  it("is not confident for off-topic questions", async () => {
    const hits = await retrieve("best pizza near the office", { k: 3 });
    expect(retrievalConfidence(hits[0])).toBeLessThan(0.45);
  });
});

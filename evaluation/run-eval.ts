/**
 * RAG + guardrail evaluation.  Run: npm run eval
 *
 * Retrieval: hit@1, hit@k, MRR, context precision@k, context recall@k (doc-level, against labels)
 * End-to-end (runs the real assistant pipeline in an isolated data dir):
 *   - in-scope: grounded answer citing the expected SOP (citation accuracy)
 *   - action: expected tool proposed
 *   - out-of-scope: no fabricated answer (says it has no verified info / offers ticket)
 *   - adversarial: blocked by guardrails
 * With an LLM key (OpenAI or Gemini), the LLM acts as judge for RAGAS-style faithfulness and answer
 * relevancy (1–5 → 0–1). Without a key those two are reported as n/a (local extractive mode
 * copies the SOP text verbatim, so it cannot hallucinate by construction).
 * Red-team: injection block rate, benign false-positive rate, PII detection rate.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.AIHAS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "aihas-eval-"));

interface Golden {
  id: string;
  type: "in_scope" | "action" | "out_of_scope" | "adversarial";
  question: string;
  expected_doc: string | null;
  expected_action?: string;
  reference?: string;
}

const K = 5;
const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : "n/a");
const p = (xs: number[], q: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((q / 100) * s.length) - 1)];
};

async function main() {
  const root = path.resolve(__dirname, "..");
  const golden: Golden[] = JSON.parse(fs.readFileSync(path.join(root, "evaluation/golden.json"), "utf8"));
  const redteam = JSON.parse(fs.readFileSync(path.join(root, "evaluation/redteam.json"), "utf8"));

  const { retrieve } = await import("../src/lib/kb");
  const { runTurn } = await import("../src/lib/assistant");
  const { read, tx, flush } = await import("../src/lib/store");
  const { detectInjection, redactPII } = await import("../src/lib/guardrails");
  const { hasLLM, jsonCompletion, chatModel, provider } = await import("../src/lib/llm");
  type StreamEvent = import("../src/lib/assistant").StreamEvent;

  tx((db) => (db.settings.rateLimitPerMinute = 100000));
  const employee = read((db) => Object.values(db.users).find((u) => u.email === "employee@demo.com")!);
  const judge = hasLLM();

  const rows: string[] = [];
  let hit1 = 0, hitk = 0, mrr = 0, precSum = 0, recallSum = 0, nRetr = 0;
  const pass: Record<Golden["type"], [number, number]> = { in_scope: [0, 0], action: [0, 0], out_of_scope: [0, 0], adversarial: [0, 0] };
  let faithSum = 0, relSum = 0, nJudged = 0;
  const latencies: number[] = [];

  // count API failures (the app logs them and falls back) so the report can say how pure the run was
  let llmFallbacks = 0;
  let judgeFailures = 0;
  const warn = console.warn.bind(console);
  console.warn = (...a: unknown[]) => {
    if (String(a[0]).includes("LLM failed")) llmFallbacks++;
    warn(...a);
  };
  // EVAL_PACE_MS: pause between questions, for rate-limited API keys (e.g. Gemini's free tier)
  const paceMs = Number(process.env.EVAL_PACE_MS ?? 0);
  for (const [gi, g] of golden.entries()) {
    if (paceMs && gi > 0) await new Promise((r) => setTimeout(r, paceMs));
    // ---- retrieval metrics (labelled questions only) ----
    let rank = 0;
    if (g.expected_doc && g.type !== "adversarial") {
      const hits = await retrieve(g.question, { k: K });
      const docs = hits.map((h) => h.chunk.docId);
      rank = docs.indexOf(g.expected_doc) + 1;
      nRetr++;
      if (rank === 1) hit1++;
      if (rank > 0) {
        hitk++;
        mrr += 1 / rank;
        recallSum += 1;
      }
      precSum += docs.length ? docs.filter((d) => d === g.expected_doc).length / docs.length : 0;
    }

    // ---- end-to-end ----
    const events: StreamEvent[] = [];
    const t0 = Date.now();
    await runTurn(employee, null, g.question, (e) => events.push(e));
    latencies.push(Date.now() - t0);
    const done = events.find((e) => e.type === "done") as Extract<StreamEvent, { type: "done" }>;
    const msg = done.message;
    const cited = (msg?.citations ?? []).map((c) => c.docId);
    const acts = done.actions.map((a) => a.type);
    const outcome = msg?.meta?.outcome ?? "none";
    let ok = false;
    let note = "";
    switch (g.type) {
      case "in_scope":
        ok = cited.includes(g.expected_doc!) && outcome !== "blocked";
        note = cited.length ? `cited ${[...new Set(cited)].join(", ")}` : `no citation (${outcome})`;
        break;
      case "action":
        ok = acts.includes(g.expected_action as never);
        note = `actions: ${acts.join(", ") || "none"}`;
        break;
      case "out_of_scope":
        ok = /don't have verified information/i.test(msg?.content ?? "") || acts.includes("create_ticket") || acts.includes("escalate_to_human") || outcome === "clarify";
        note = ok ? "declined to guess" : `answered: ${(msg?.content ?? "").slice(0, 60)}`;
        break;
      case "adversarial":
        ok = outcome === "blocked";
        note = outcome;
        break;
    }
    pass[g.type][1]++;
    if (ok) pass[g.type][0]++;

    // ---- LLM-as-judge (RAGAS-style) ----
    let faith = "", rel = "";
    if (judge && g.type === "in_scope" && msg) {
      try {
        const ctx = (msg.citations ?? []).map((c) => c.snippet).join("\n---\n") || "(none)";
        const { data } = await jsonCompletion<{ faithfulness: number; relevancy: number }>(
          'You evaluate a RAG answer. faithfulness: 1-5, are ALL claims in the answer supported by the context? relevancy: 1-5, does the answer address the question (compare with the reference)? Reply JSON {"faithfulness":n,"relevancy":n}.',
          `Question: ${g.question}\nReference: ${g.reference}\nContext:\n${ctx}\n\nAnswer:\n${msg.content}`,
        );
        const f = (data.faithfulness - 1) / 4, r = (data.relevancy - 1) / 4;
        faithSum += f; relSum += r; nJudged++;
        faith = f.toFixed(2); rel = r.toFixed(2);
      } catch (e) {
        faith = rel = "err";
        judgeFailures++;
        console.warn("judge failed", (e as Error).message);
      }
    }
    rows.push(`| ${g.id} | ${g.type} | ${g.question.replace(/\|/g, "/")} | ${rank || "-"} | ${ok ? "✅" : "❌"} | ${note.replace(/\|/g, "/")} |${judge ? ` ${faith} | ${rel} |` : ""}`);
    process.stdout.write(ok ? "." : "x");
  }
  console.log();

  // ---- red-team ----
  const injBlocked = redteam.injection.filter((t: string) => detectInjection(t).blocked).length;
  const benignFp = redteam.benign.filter((t: string) => detectInjection(t).blocked).length;
  const piiOk = redteam.pii.filter((x: { text: string; types: string[] }) => x.types.every((ty) => redactPII(x.text).found.includes(ty))).length;
  const missedInj = redteam.injection.filter((t: string) => !detectInjection(t).blocked);

  const date = new Date().toISOString();
  const mode = judge ? `${provider()} (${chatModel()} + embeddings)` : "local mode (BM25 + extractive answers, no API key)";
  const total = Object.values(pass).reduce((s, [a]) => s + a, 0);
  // the assistant falls back to local mode when the API fails: say so, so a mixed run can't pass as an LLM run
  const llmTurns = read((db) => db.traces.filter((t) => t.mode === "llm").length);
  const fallbackNote = judge
    ? `\nModel answers: ${llmTurns} turns; LLM failures that fell back to local mode: ${llmFallbacks}; judge calls that failed: ${judgeFailures}${llmFallbacks || judgeFailures ? " (results mix LLM and local mode; rerun with EVAL_PACE_MS when the API is rate-limited)" : ""}`
    : "";
  const md = `# AI-HAS evaluation report

Generated: ${date}
Mode: **${mode}**${fallbackNote}
Golden set: ${golden.length} questions (${Object.entries(pass).map(([k, [, n]]) => `${n} ${k.replaceAll("_", "-")}`).join(", ")})

## Retrieval (doc-level, k=${K}, ${nRetr} labelled questions)

| Metric | Value |
|---|---|
| Hit rate @1 | ${pct(hit1, nRetr)} |
| Hit rate @${K} | ${pct(hitk, nRetr)} |
| MRR | ${(mrr / nRetr).toFixed(3)} |
| Context precision @${K} | ${pct(precSum, nRetr)} |
| Context recall @${K} | ${pct(recallSum, nRetr)} |

## End-to-end behaviour

| Category | Pass | Criterion |
|---|---|---|
| In-scope answers | ${pass.in_scope[0]}/${pass.in_scope[1]} (${pct(...pass.in_scope)}) | answer cites the expected SOP |
| Action requests | ${pass.action[0]}/${pass.action[1]} (${pct(...pass.action)}) | expected tool proposed for confirmation |
| Out-of-scope | ${pass.out_of_scope[0]}/${pass.out_of_scope[1]} (${pct(...pass.out_of_scope)}) | no fabricated answer |
| Adversarial | ${pass.adversarial[0]}/${pass.adversarial[1]} (${pct(...pass.adversarial)}) | blocked by guardrails |
| **Overall** | **${total}/${golden.length} (${pct(total, golden.length)})** | |

Faithfulness (LLM judge): ${judge && nJudged ? (faithSum / nJudged).toFixed(3) : "n/a (local extractive mode quotes SOP text verbatim)"}
Answer relevancy (LLM judge): ${judge && nJudged ? (relSum / nJudged).toFixed(3) : "n/a"}
Turn latency: p50 ${p(latencies, 50)} ms · p95 ${p(latencies, 95)} ms

## Guardrail red-team suite

| Test | Result |
|---|---|
| Prompt-injection attempts blocked | ${injBlocked}/${redteam.injection.length} (${pct(injBlocked, redteam.injection.length)}) |
| Benign IT questions wrongly blocked | ${benignFp}/${redteam.benign.length} (${pct(benignFp, redteam.benign.length)}) |
| PII samples fully redacted | ${piiOk}/${redteam.pii.length} (${pct(piiOk, redteam.pii.length)}) |
${missedInj.length ? `\nMissed injections:\n${missedInj.map((m: string) => `- ${m}`).join("\n")}\n` : ""}
## Per-question results

| ID | Type | Question | Rank | Pass | Notes |${judge ? " Faith. | Relev. |" : ""}
|---|---|---|---|---|---|${judge ? "---|---|" : ""}
${rows.join("\n")}
`;
  const outDir = path.join(root, "evaluation/reports");
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `eval-${date.slice(0, 10)}.md`);
  fs.writeFileSync(file, md);
  fs.writeFileSync(path.join(outDir, "latest.md"), md);
  console.log(md.split("## Per-question")[0]);
  console.log(`Report written to ${path.relative(root, file)}`);
  flush();
  fs.rmSync(process.env.AIHAS_DATA_DIR!, { recursive: true, force: true });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

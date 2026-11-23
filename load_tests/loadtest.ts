/**
 * Load test: N virtual users chat with the assistant for D seconds (default 50 users × 5 min).
 *   npm run loadtest                       (needs the app running on BASE_URL)
 *   VUS=20 DURATION=60 npm run loadtest    (shorter run)
 * Each VU signs in, sends a realistic IT question, waits for the full streamed answer,
 * thinks for ~1 s, and starts a new conversation every 5 messages.
 * Reports p50/p95/p99 latency, error rate and throughput to load_tests/reports/.
 */
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const VUS = Number(process.env.VUS ?? 50);
const DURATION = Number(process.env.DURATION ?? 300);
const THINK_MS = Number(process.env.THINK_MS ?? 1000);

const QUESTIONS = [
  "VPN error 809 on Windows",
  "Outlook is not syncing",
  "How do I set up MFA on my new phone?",
  "printer jobs are stuck",
  "I can't connect to CORP-SECURE wifi",
  "how do I restore a deleted OneDrive file",
  "no audio in Teams meetings",
  "my laptop keeps blue screening",
  "what's the status of my tickets?",
  "How long until a locked account unlocks?",
];

async function login(email: string): Promise<string> {
  const res = await fetch(`${BASE}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "Demo@1234" }),
  });
  if (!res.ok) throw new Error(`login ${email} failed: ${res.status}`);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

const latencies: number[] = [];
let ok = 0;
let errors = 0;
const errorKinds = new Map<string, number>();

async function vu(id: number, cookie: string, until: number) {
  let conversationId: string | null = null;
  let n = 0;
  while (Date.now() < until) {
    const q = QUESTIONS[(id + n) % QUESTIONS.length];
    const t0 = performance.now();
    try {
      const res: Response = await fetch(`${BASE}/api/v1/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ conversationId, message: q }),
      });
      const text: string = await res.text(); // consume the full SSE stream
      if (!res.ok || text.includes("event: error")) throw new Error(res.ok ? "stream error" : `HTTP ${res.status}`);
      const m: RegExpMatchArray | null = text.match(/"conversation":\{"id":"([^"]+)"/);
      conversationId = n % 5 === 4 ? null : (m?.[1] ?? null);
      latencies.push(performance.now() - t0);
      ok++;
    } catch (e) {
      errors++;
      const k = (e as Error).message;
      errorKinds.set(k, (errorKinds.get(k) ?? 0) + 1);
    }
    n++;
    await new Promise((r) => setTimeout(r, THINK_MS * (0.5 + Math.random())));
  }
}

const pctl = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]);
};

async function main() {
  console.log(`Load test: ${VUS} users × ${DURATION}s against ${BASE}`);
  // raise the per-user rate limit for the test (restored afterwards)
  const admin = await login("admin@demo.com");
  const prev = (await (await fetch(`${BASE}/api/v1/admin/settings`, { headers: { cookie: admin } })).json()).settings.rateLimitPerMinute;
  const setLimit = (v: number) =>
    fetch(`${BASE}/api/v1/admin/settings`, { method: "PATCH", headers: { "Content-Type": "application/json", cookie: admin }, body: JSON.stringify({ rateLimitPerMinute: v }) });
  await setLimit(1000);

  const emails = ["employee@demo.com", "maria.santos@demo.com", "jose.reyes@demo.com"];
  const cookies = await Promise.all(emails.map(login));
  const started = Date.now();
  const until = started + DURATION * 1000;
  const ticker = setInterval(() => {
    const el = Math.round((Date.now() - started) / 1000);
    process.stdout.write(`\r${el}s  ok=${ok} errors=${errors} p95=${pctl(latencies.slice(-500), 95)}ms   `);
  }, 2000);
  await Promise.all(Array.from({ length: VUS }, (_, i) => new Promise((r) => setTimeout(r, (i * 1000) / VUS)).then(() => vu(i, cookies[i % cookies.length], until))));
  clearInterval(ticker);
  await setLimit(prev);

  const secs = (Date.now() - started) / 1000;
  const total = ok + errors;
  const report = `# Load test report

Date: ${new Date().toISOString()}
Target: ${BASE} · ${VUS} virtual users · ${DURATION}s · think time ~${THINK_MS} ms

| Metric | Value |
|---|---|
| Requests | ${total} |
| Throughput | ${(total / secs).toFixed(1)} req/s |
| Error rate | ${total ? ((errors / total) * 100).toFixed(2) : 0}% |
| Latency p50 | ${pctl(latencies, 50)} ms |
| Latency p95 | ${pctl(latencies, 95)} ms |
| Latency p99 | ${pctl(latencies, 99)} ms |
| Max | ${Math.round(Math.max(0, ...latencies))} ms |
${errorKinds.size ? `\nErrors:\n${[...errorKinds].map(([k, v]) => `- ${k}: ${v}`).join("\n")}\n` : ""}`;
  const dir = path.join(__dirname, "reports");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `load-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.md`);
  fs.writeFileSync(file, report);
  console.log(`\n\n${report}\nSaved ${path.relative(process.cwd(), file)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

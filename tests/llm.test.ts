import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatModel, embedModel, hasLLM, llmLabel, provider, streamChat } from "@/lib/llm";
import { TOOLS } from "@/lib/actions";
import { read, resetStore, tx } from "@/lib/store";
import { runTurn, type StreamEvent } from "@/lib/assistant";
import { invalidateIndex } from "@/lib/kb";
import type { User } from "@/lib/types";

const KEYS = ["OPENAI_API_KEY", "GEMINI_API_KEY", "LLM_PROVIDER", "GEMINI_MODEL"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  vi.unstubAllGlobals();
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.unstubAllGlobals();
});

const sse = (chunks: unknown[]) =>
  new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });

describe("provider selection", () => {
  it("is local without keys, prefers OpenAI, falls back to Gemini, honours LLM_PROVIDER", () => {
    expect(provider()).toBeNull();
    expect(hasLLM()).toBe(false);
    expect(llmLabel()).toBe("local mode");

    process.env.GEMINI_API_KEY = "g-key";
    expect(provider()).toBe("gemini");
    expect(chatModel()).toBe("gemini-3.1-flash-lite");
    expect(embedModel()).toBe("gemini-embedding-001");

    process.env.OPENAI_API_KEY = "o-key";
    expect(provider()).toBe("openai");
    process.env.LLM_PROVIDER = "gemini";
    expect(provider()).toBe("gemini");

    delete process.env.GEMINI_API_KEY;
    expect(provider()).toBeNull(); // asked for gemini but no gemini key → local, never silently another vendor
  });

  it("respects a custom Gemini model", () => {
    process.env.GEMINI_API_KEY = "g-key";
    process.env.GEMINI_MODEL = "gemini-2.5-pro";
    expect(llmLabel()).toBe("gemini-2.5-pro");
  });
});

describe("Gemini request shaping (OpenAI-compatible endpoint)", () => {
  it("calls Google's endpoint with a cleaned tool schema and parses index-less tool calls", async () => {
    process.env.GEMINI_API_KEY = "g-key";
    let captured: { url: string; auth: string; body: Record<string, unknown> } | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        captured = { url, auth: (init.headers as Record<string, string>).Authorization, body: JSON.parse(String(init.body)) };
        return sse([
          { choices: [{ delta: { content: "Restart the VPN client [1]." } }] },
          { choices: [{ delta: { tool_calls: [{ id: "c1", type: "function", function: { name: "run_vpn_diagnostics", arguments: '{"os":"windows","error_code":"809"}' } }] } }] },
          { choices: [{ delta: {} }], usage: { prompt_tokens: 500, completion_tokens: 30 } },
        ]);
      }),
    );

    const tokens: string[] = [];
    const r = await streamChat([{ role: "user", content: "vpn 809" }], TOOLS, (t) => tokens.push(t));

    expect(captured!.url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    expect(captured!.auth).toBe("Bearer g-key");
    expect(captured!.body.model).toBe("gemini-3.1-flash-lite");
    expect(captured!.body).not.toHaveProperty("stream_options");
    expect(captured!.body).not.toHaveProperty("parallel_tool_calls");
    const json = JSON.stringify(captured!.body.tools);
    expect(json).not.toContain("additionalProperties");
    expect(json).not.toContain('"strict"');
    expect(json).toContain('"enum"'); // enums are kept

    expect(tokens.join("")).toBe("Restart the VPN client [1].");
    expect(r.toolCalls).toEqual([{ name: "run_vpn_diagnostics", args: { os: "windows", error_code: "809" } }]);
    expect(r.promptTokens).toBe(500);
  });

  it("runs a full chat turn on Gemini: embeddings, streaming, citations, model label and cost", async () => {
    process.env.GEMINI_API_KEY = "g-key";
    resetStore();
    invalidateIndex();
    tx((db) => (db.settings.rateLimitPerMinute = 1000));
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        urls.push(url);
        if (url.endsWith("/embeddings")) {
          const body = JSON.parse(String(init.body));
          expect(body.model).toBe("gemini-embedding-001");
          return Response.json({ data: body.input.map((_: string, i: number) => ({ index: i, embedding: [1, (i % 5) / 5, 0.3] })) });
        }
        return sse([{ choices: [{ delta: { content: "Check the Outlook status bar [1]." } }], usage: { prompt_tokens: 800, completion_tokens: 20 } }]);
      }),
    );
    const emp = read((db) => Object.values(db.users).find((u) => u.email === "employee@demo.com")!) as User;
    const events: StreamEvent[] = [];
    await runTurn(emp, null, "Outlook is not syncing", (e) => events.push(e));
    const done = events.find((e) => e.type === "done") as Extract<StreamEvent, { type: "done" }>;

    expect(urls.every((u) => u.startsWith("https://generativelanguage.googleapis.com/"))).toBe(true);
    expect(done.message?.meta?.mode).toBe("llm");
    expect(done.message?.meta?.model).toBe("gemini-3.1-flash-lite");
    expect(done.message?.citations).toHaveLength(1);
    const trace = read((db) => db.traces.at(-1)!);
    expect(trace.model).toBe("gemini-3.1-flash-lite");
    expect(trace.costUsd).toBeCloseTo((800 * 0.3 + 20 * 2.5) / 1e6, 10);
  });
});

describe("guardrails know Google keys", () => {
  it("redacts AIza… API keys", async () => {
    const { redactPII } = await import("@/lib/guardrails");
    expect(redactPII("my key AIzaSyA1234567890abcdefghijklmnopqrstuv").found).toContain("api_key");
  });
});

describe("resilience: retries, fallback model, stalls", () => {
  it("retries a 503 'high demand' and then succeeds", async () => {
    process.env.GEMINI_API_KEY = "g-key";
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls++;
        if (calls === 1) return new Response('{"error":{"code":503,"message":"high demand"}}', { status: 503, headers: { "retry-after": "0" } });
        return sse([{ choices: [{ delta: { content: "ok" } }] }]);
      }),
    );
    const r = await streamChat([{ role: "user", content: "hi" }], [], () => {});
    expect(r.content).toBe("ok");
    expect(calls).toBe(2);
  });

  it("switches to GEMINI_FALLBACK_MODEL on retry, and gives up on non-retryable errors", async () => {
    process.env.GEMINI_API_KEY = "g-key";
    process.env.GEMINI_FALLBACK_MODEL = "gemini-fallback-test";
    const models: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init: RequestInit) => {
        const m = JSON.parse(String(init.body)).model;
        models.push(m);
        if (m !== "gemini-fallback-test") return new Response("busy", { status: 503, headers: { "retry-after": "0" } });
        return sse([{ choices: [{ delta: { content: "from fallback" } }] }]);
      }),
    );
    const r = await streamChat([{ role: "user", content: "hi" }], [], () => {});
    expect(r.content).toBe("from fallback");
    expect(models).toEqual(["gemini-3.1-flash-lite", "gemini-fallback-test"]); // fallback from the first retry
    delete process.env.GEMINI_FALLBACK_MODEL;

    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async () => (n++, new Response("bad key", { status: 401 }))));
    await expect(streamChat([{ role: "user", content: "hi" }], [], () => {})).rejects.toThrow(/401/);
    expect(n).toBe(1); // no pointless retries
  });

  it("aborts a stream that goes silent instead of hanging", async () => {
    process.env.GEMINI_API_KEY = "g-key";
    process.env.LLM_TIMEOUT_MS = "150";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init: RequestInit) => {
        const body = new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'));
            init.signal?.addEventListener("abort", () => c.error(init.signal!.reason));
          },
        });
        return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
      }),
    );
    const started = Date.now();
    await expect(streamChat([{ role: "user", content: "hi" }], [], () => {})).rejects.toThrow(/stalled/);
    expect(Date.now() - started).toBeLessThan(2000);
    delete process.env.LLM_TIMEOUT_MS;
  });
});

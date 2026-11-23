/**
 * LLM provider layer (fetch-based, no SDK). Two providers share one code path:
 *  - openai: api.openai.com (gpt-4o-mini, text-embedding-3-small)
 *  - gemini: Google's OpenAI-compatible endpoint (gemini-3.1-flash-lite, gemini-embedding-001)
 * Choose with LLM_PROVIDER; if unset, whichever API key is present wins (OpenAI first).
 * With no key at all the app runs in local mode.
 * Settings are read at call time so tests and admins can switch without a restart.
 */

export type Provider = "openai" | "gemini";

interface ProviderConfig {
  key: string | undefined;
  baseUrl: string;
  chatModel: string;
  embedModel: string;
  priceIn: number; // USD per 1M input tokens
  priceOut: number; // USD per 1M output tokens
  // cosine similarity that means "unrelated" / "clearly on-topic" for this embedding model
  simFloor: number;
  simCeil: number;
}

const num = (v: string | undefined, d: number) => (v !== undefined && v !== "" && !Number.isNaN(Number(v)) ? Number(v) : d);

function config(p: Provider): ProviderConfig {
  const e = process.env;
  if (p === "gemini") {
    return {
      key: e.GEMINI_API_KEY,
      baseUrl: e.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta/openai",
      chatModel: e.GEMINI_MODEL ?? "gemini-3.1-flash-lite",
      embedModel: e.GEMINI_EMBED_MODEL ?? "gemini-embedding-001",
      priceIn: num(e.GEMINI_PRICE_INPUT_PER_M, 0.3),
      priceOut: num(e.GEMINI_PRICE_OUTPUT_PER_M, 2.5),
      // Gemini embeddings score unrelated text higher than OpenAI's; calibrate with Admin → KB → Search test
      simFloor: num(e.GEMINI_SIM_FLOOR, 0.5),
      simCeil: num(e.GEMINI_SIM_CEIL, 0.75),
    };
  }
  return {
    key: e.OPENAI_API_KEY,
    baseUrl: e.OPENAI_BASE_URL ?? "https://api.openai.com/v1",
    chatModel: e.OPENAI_MODEL ?? "gpt-4o-mini",
    embedModel: e.OPENAI_EMBED_MODEL ?? "text-embedding-3-small",
    priceIn: num(e.OPENAI_PRICE_INPUT_PER_M, 0.15),
    priceOut: num(e.OPENAI_PRICE_OUTPUT_PER_M, 0.6),
    simFloor: num(e.OPENAI_SIM_FLOOR, 0.2),
    simCeil: num(e.OPENAI_SIM_CEIL, 0.5),
  };
}

/** Active provider, or null in local mode. */
export function provider(): Provider | null {
  const want = process.env.LLM_PROVIDER?.toLowerCase();
  if (want === "gemini" || want === "openai") return config(want).key ? want : null;
  if (process.env.OPENAI_API_KEY) return "openai";
  if (process.env.GEMINI_API_KEY) return "gemini";
  return null;
}

export const hasLLM = () => provider() !== null;
const active = () => config(provider() ?? "openai");
export const chatModel = () => active().chatModel;
export const embedModel = () => active().embedModel;
export const similarityRange = () => ({ floor: active().simFloor, ceil: active().simCeil });
export const estimateCost = (promptTokens: number, completionTokens: number) =>
  (promptTokens * active().priceIn + completionTokens * active().priceOut) / 1_000_000;
/** Human-readable label for the UI, e.g. "gemini-3.1-flash-lite" or "local mode". */
export const llmLabel = () => (hasLLM() ? chatModel() : "local mode");

const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 3;
/** Time allowed for the provider to start responding (and, when streaming, between chunks). */
export const timeoutMs = () => Number(process.env.LLM_TIMEOUT_MS || 12000);

/** Optional fallback chat model when the primary is overloaded (e.g. GEMINI_FALLBACK_MODEL). */
const fallbackModel = () => (provider() === "gemini" ? process.env.GEMINI_FALLBACK_MODEL : process.env.OPENAI_FALLBACK_MODEL) || undefined;

/**
 * POST with resilience: retries 429/5xx with exponential backoff (honours Retry-After),
 * switches to the fallback model on the last attempt, and aborts if no response starts
 * within timeoutMs(). Returns the response plus an AbortController the caller
 * uses for an idle timeout while reading a stream.
 */
/** Total time a single request may spend across all retries before we fall back to local mode. */
export const budgetMs = () => Number(process.env.LLM_BUDGET_MS || 20000);

async function post(endpoint: string, body: Record<string, unknown>): Promise<{ res: Response; ctrl: AbortController }> {
  const c = active();
  const deadline = Date.now() + budgetMs();
  let lastErr = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining < 1000) {
      lastErr ||= `${provider()} ${endpoint}: time budget exhausted`;
      break;
    }
    const fb = fallbackModel();
    // overloaded primary? try the fallback model on the retries
    const payload = attempt > 1 && fb && "messages" in body ? { ...body, model: fb } : body;
    const ctrl = new AbortController();
    const wait = Math.min(timeoutMs(), remaining);
    const timer = setTimeout(() => ctrl.abort(new Error(`no response within ${Math.round(wait / 1000)}s`)), wait);
    try {
      const res = await fetch(`${c.baseUrl}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${c.key}` },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (res.ok) return { res, ctrl };
      lastErr = `${provider()} ${endpoint} ${res.status}: ${(await res.text()).slice(0, 300)}`;
      if (!RETRYABLE.has(res.status) || attempt === MAX_ATTEMPTS) break;
      const retryAfter = Number(res.headers.get("retry-after"));
      await sleep(retryAfter > 0 && retryAfter < 10 ? retryAfter * 1000 : 600 * 2 ** (attempt - 1));
    } catch (err) {
      clearTimeout(timer);
      lastErr = `${provider()} ${endpoint}: ${(err as Error).message}`;
      if (attempt === MAX_ATTEMPTS) break;
      await sleep(600 * 2 ** (attempt - 1));
    }
  }
  throw new Error(lastErr);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Connection check for Admin → Settings: lists the models this key can use and times a
 * tiny completion against the configured (and fallback) chat model. Never returns the key.
 */
export async function diagnose(extraModels: string[] = []) {
  const p = provider();
  if (!p) return { provider: null, model: "local mode", models: [] as string[], checks: [] as { model: string; ok: boolean; ms: number; error?: string }[] };
  const c = active();
  const headers = { Authorization: `Bearer ${c.key}` };
  let models: string[] = [];
  let modelsError: string | undefined;
  try {
    const r = await fetch(`${c.baseUrl}/models`, { headers, signal: AbortSignal.timeout(10000) });
    if (r.ok) {
      const j = (await r.json()) as { data?: { id: string }[] };
      models = (j.data ?? []).map((m) => m.id.replace(/^models\//, "")).sort();
    } else modelsError = `HTTP ${r.status}`;
  } catch (e) {
    modelsError = (e as Error).message;
  }
  const targets = [...new Set([c.chatModel, fallbackModel(), ...extraModels.slice(0, 6)].filter((m): m is string => Boolean(m)))];
  const checks = [];
  for (const model of targets) {
    const t0 = Date.now();
    try {
      const r = await fetch(`${c.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages: [{ role: "user", content: "Reply with the single word OK." }], max_tokens: 20 }),
        signal: AbortSignal.timeout(timeoutMs()),
      });
      const text = r.ok ? "" : (await r.text()).slice(0, 200);
      checks.push({ model, ok: r.ok, ms: Date.now() - t0, error: r.ok ? undefined : `HTTP ${r.status} ${text.replace(/\s+/g, " ")}` });
    } catch (e) {
      checks.push({ model, ok: false, ms: Date.now() - t0, error: (e as Error).message });
    }
  }
  return { provider: p, model: c.chatModel, embedModel: c.embedModel, models, modelsError, checks };
}

export async function embed(texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  const batch = provider() === "gemini" ? 50 : 96; // Gemini's embedding batches are smaller
  for (let i = 0; i < texts.length; i += batch) {
    const { res } = await post("/embeddings", { model: embedModel(), input: texts.slice(i, i + batch) });
    const data = (await res.json()) as { data: { embedding: number[]; index: number }[] };
    out.push(...data.data.sort((a, b) => a.index - b.index).map((d) => d.embedding));
  }
  return out;
}

export interface ToolDef {
  type: "function";
  function: { name: string; description: string; strict?: boolean; parameters: Record<string, unknown> };
}

/** Gemini's schema subset rejects `strict` and `additionalProperties`; strip them recursively. */
function toolsFor(p: Provider, tools: ToolDef[]): ToolDef[] {
  if (p === "openai") return tools;
  const clean = (s: unknown): unknown => {
    if (Array.isArray(s)) return s.map(clean);
    if (s && typeof s === "object") {
      return Object.fromEntries(Object.entries(s).filter(([k]) => k !== "additionalProperties").map(([k, v]) => [k, clean(v)]));
    }
    return s;
  };
  return tools.map((t) => ({ type: "function", function: { name: t.function.name, description: t.function.description, parameters: clean(t.function.parameters) as Record<string, unknown> } }));
}

type Msg = { role: "system" | "user" | "assistant"; content: string };

export interface ChatResult {
  content: string;
  toolCalls: { name: string; args: Record<string, string> }[];
  promptTokens: number;
  completionTokens: number;
}

/** Streaming chat completion with tool calls; onToken receives text deltas as they arrive. */
export async function streamChat(messages: Msg[], tools: ToolDef[], onToken: (t: string) => void): Promise<ChatResult> {
  const p = provider() ?? "openai";
  const { res, ctrl } = await post("/chat/completions", {
    model: chatModel(),
    temperature: 0.1,
    messages,
    tools: toolsFor(p, tools),
    tool_choice: "auto",
    stream: true,
    // OpenAI-only options (Gemini's compatibility layer reports usage without being asked)
    ...(p === "openai" ? { parallel_tool_calls: false, stream_options: { include_usage: true } } : {}),
  });
  // idle timeout: abort if the stream goes silent for too long
  let idle = setTimeout(() => ctrl.abort(new Error("stream stalled")), timeoutMs());
  const bump = () => {
    clearTimeout(idle);
    idle = setTimeout(() => ctrl.abort(new Error("stream stalled")), timeoutMs());
  };
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let content = "";
  const calls: { name: string; args: string }[] = [];
  let usage = { prompt_tokens: 0, completion_tokens: 0 };

  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch (err) {
      clearTimeout(idle);
      throw new Error(`${p} stream: ${(ctrl.signal.reason as Error)?.message ?? (err as Error).message}`);
    }
    const { value, done } = chunk;
    if (done) break;
    bump();
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      const l = line.trim();
      if (!l.startsWith("data:")) continue;
      const data = l.slice(5).trim();
      if (data === "[DONE]") continue;
      let evt: {
        choices?: { delta?: { content?: string; tool_calls?: { index?: number; function?: { name?: string; arguments?: string } }[] } }[];
        usage?: typeof usage;
      };
      try {
        evt = JSON.parse(data);
      } catch {
        continue;
      }
      if (evt.usage) usage = evt.usage;
      const delta = evt.choices?.[0]?.delta;
      if (delta?.content) {
        content += delta.content;
        onToken(delta.content);
      }
      for (const tc of delta?.tool_calls ?? []) {
        // Gemini sends each call complete in one chunk and may omit `index`
        const idx = tc.index ?? (tc.function?.name ? calls.length : Math.max(0, calls.length - 1));
        calls[idx] ??= { name: "", args: "" };
        if (tc.function?.name) calls[idx].name += tc.function.name;
        if (tc.function?.arguments) calls[idx].args += tc.function.arguments;
      }
    }
  }

  clearTimeout(idle);
  const toolCalls = calls.filter(Boolean).map((c) => {
    let args: Record<string, string> = {};
    try {
      args = JSON.parse(c.args || "{}");
    } catch {
      /* malformed args are dropped */
    }
    return { name: c.name, args };
  });
  return { content, toolCalls, promptTokens: usage.prompt_tokens ?? 0, completionTokens: usage.completion_tokens ?? 0 };
}

/** Non-streaming JSON-mode completion (re-ranking, judging, injection checks, copilot). */
export async function jsonCompletion<T>(system: string, user: string): Promise<{ data: T; promptTokens: number; completionTokens: number }> {
  const { res } = await post("/chat/completions", {
    model: chatModel(),
    temperature: 0,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  });
  const data = (await res.json()) as {
    choices: { message: { content: string } }[];
    usage?: { prompt_tokens: number; completion_tokens: number };
  };
  // some models wrap JSON in ```json fences
  const raw = data.choices[0].message.content.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  return {
    data: JSON.parse(raw) as T,
    promptTokens: data.usage?.prompt_tokens ?? 0,
    completionTokens: data.usage?.completion_tokens ?? 0,
  };
}

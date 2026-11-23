"use client";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

type Init = Omit<RequestInit, "body"> & { json?: unknown; body?: BodyInit };

async function refresh(): Promise<boolean> {
  const r = await fetch("/api/v1/auth/refresh", { method: "POST" });
  return r.ok;
}

/** fetch wrapper: JSON in/out, consistent errors, transparent access-token refresh. */
export async function rawFetch(path: string, init: Init = {}): Promise<Response> {
  const { json, headers, ...rest } = init;
  const go = () =>
    fetch(path, {
      ...rest,
      headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(headers as Record<string, string>) },
      body: json !== undefined ? JSON.stringify(json) : init.body,
    });
  let res = await go();
  if (res.status === 401 && !path.includes("/auth/") && (await refresh())) res = await go();
  return res;
}

export async function api<T = unknown>(path: string, init: Init = {}): Promise<T> {
  const res = await rawFetch(path, init);
  if (!res.ok) {
    const b = (await res.json().catch(() => null)) as { error?: { code: string; message: string; details?: unknown } } | null;
    throw new ApiError(res.status, b?.error?.code ?? "error", b?.error?.message ?? `Request failed (${res.status})`, b?.error?.details);
  }
  return (await res.json()) as T;
}

/** POST that consumes a Server-Sent Events stream. */
export async function streamSSE(path: string, json: unknown, onEvent: (type: string, data: unknown) => void) {
  const res = await rawFetch(path, { method: "POST", json });
  if (!res.ok || !res.body) {
    const b = (await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
    throw new ApiError(res.status, b?.error?.code ?? "error", b?.error?.message ?? `Request failed (${res.status})`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let type = "message";
      let data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) type = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (data) onEvent(type, JSON.parse(data));
    }
  }
}

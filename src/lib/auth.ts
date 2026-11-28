import fs from "node:fs";
import path from "node:path";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { unstable_rethrow } from "next/navigation";
import type { User, UserRole } from "./types";
import { DATA_DIR, persistStore, read, sharedSecret, syncStore } from "./store";

/**
 * Stateless signed tokens (JWT, HS256) in httpOnly cookies:
 *  - access token  (15 min)  -> cookie aihas_at
 *  - refresh token (7 days)  -> cookie aihas_rt, exchanged at /api/auth/refresh
 * The user's role is always re-read from the store, so role changes apply immediately.
 */

export const ACCESS_TTL_S = 15 * 60;
export const REFRESH_TTL_S = 7 * 24 * 60 * 60;
const AT = "aihas_at";
const RT = "aihas_rt";

let cachedSecret: string | null = null;
function secret(): string {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (cachedSecret) return cachedSecret;
  // MongoDB mode: one secret shared by every server instance (loaded by syncStore)
  const shared = sharedSecret();
  if (shared) return (cachedSecret = shared);
  // dev fallback: generate once and persist so sessions survive restarts
  const file = path.join(DATA_DIR, ".jwt-secret");
  try {
    cachedSecret = fs.readFileSync(file, "utf8").trim();
  } catch {
    cachedSecret = randomBytes(32).toString("hex");
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(file, cachedSecret);
  }
  return cachedSecret;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export function signJwt(payload: Record<string, unknown>, ttlSeconds: number): string {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const iat = Math.floor(Date.now() / 1000);
  const body = b64url(JSON.stringify({ ...payload, iat, exp: iat + ttlSeconds }));
  const sig = createHmac("sha256", secret()).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}

export function verifyJwt<T extends Record<string, unknown>>(token: string | undefined): (T & { exp: number }) | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const expected = createHmac("sha256", secret()).update(`${parts[0]}.${parts[1]}`).digest();
  const given = Buffer.from(parts[2], "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    if (typeof payload.exp !== "number" || payload.exp < Date.now() / 1000) return null;
    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function cookie(name: string, value: string, maxAge: number, pathAttr = "/") {
  const secure = process.env.NODE_ENV === "production" && process.env.INSECURE_COOKIES !== "1" ? "; Secure" : "";
  return `${name}=${value}; Path=${pathAttr}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function sessionCookies(user: User): string[] {
  return [
    cookie(AT, signJwt({ sub: user.id, typ: "access" }, ACCESS_TTL_S), ACCESS_TTL_S),
    cookie(RT, signJwt({ sub: user.id, typ: "refresh" }, REFRESH_TTL_S), REFRESH_TTL_S, "/api/v1/auth"),
  ];
}

export function clearCookies(): string[] {
  return [cookie(AT, "", 0), cookie(RT, "", 0, "/api/v1/auth")];
}

function userById(id: string): User | null {
  const u = read((db) => db.users[id]);
  return u && !u.disabled ? u : null;
}

export function getUser(req: Request): User | null {
  const p = verifyJwt<{ sub: string; typ: string }>(parseCookies(req)[AT]);
  if (!p || p.typ !== "access") return null;
  return userById(p.sub);
}

export function getUserFromRefresh(req: Request): User | null {
  const p = verifyJwt<{ sub: string; typ: string }>(parseCookies(req)[RT]);
  if (!p || p.typ !== "refresh") return null;
  return userById(p.sub);
}

// ---------- RBAC ----------
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) {
    return Response.json({ error: { code: err.code, message: err.message, details: err.details ?? null } }, { status: err.status });
  }
  console.error("[api] unhandled error", err);
  return Response.json({ error: { code: "internal_error", message: "Something went wrong.", details: null } }, { status: 500 });
}

/** Server-side role check used by every protected route handler. */
export function requireRole(req: Request, ...roles: UserRole[]): User {
  const user = getUser(req);
  if (!user) throw new HttpError(401, "unauthenticated", "Please sign in.");
  if (roles.length && !roles.includes(user.role)) {
    throw new HttpError(403, "forbidden", `This action requires role: ${roles.join(" or ")}.`);
  }
  return user;
}

export const isStaff = (u: User) => u.role === "agent" || u.role === "admin";

/** Wrap a route handler: consistent error format + JSON body parsing helper. */
export function handler<C = unknown>(fn: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C) => {
    let res: Response;
    try {
      await syncStore(); // MongoDB mode: start from the latest shared data
      res = await fn(req, ctx);
    } catch (err) {
      // let Next.js internal control-flow errors (e.g. "bail out of prerendering") propagate
      unstable_rethrow(err);
      res = errorResponse(err);
    }
    try {
      await persistStore(); // MongoDB mode: save before the response leaves (serverless may freeze after)
    } catch (err) {
      console.error("[store] save failed:", (err as Error).message);
      if (res.ok) res = errorResponse(new HttpError(503, "storage_unavailable", "Could not save your changes. Please try again."));
    }
    return res;
  };
}

export async function jsonBody<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    const b = await req.json();
    if (!b || typeof b !== "object") throw new Error();
    return b as T;
  } catch {
    throw new HttpError(400, "invalid_json", "Request body must be a JSON object.");
  }
}

// ---------- Rate limiting (fixed window, in-memory per user) ----------
const windows = new Map<string, { start: number; count: number }>();
export function rateLimit(key: string, perMinute: number) {
  const nowMs = Date.now();
  const w = windows.get(key);
  if (!w || nowMs - w.start > 60_000) {
    windows.set(key, { start: nowMs, count: 1 });
    return;
  }
  w.count++;
  if (w.count > perMinute) {
    throw new HttpError(429, "rate_limited", "Too many messages. Please wait a minute and try again.", {
      retryAfterSeconds: Math.ceil((60_000 - (nowMs - w.start)) / 1000),
    });
  }
}

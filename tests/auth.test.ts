import { describe, expect, it } from "vitest";
import { HttpError, parseCookies, requireRole, signJwt, verifyJwt, sessionCookies } from "@/lib/auth";
import { hashPassword, passwordPolicyError, verifyPassword } from "@/lib/password";
import { read } from "@/lib/store";

const reqWith = (cookie: string) => new Request("http://x/api", { headers: { cookie } });

describe("passwords", () => {
  it("hashes with a random salt and verifies", () => {
    const h1 = hashPassword("Demo@1234");
    expect(h1).not.toBe(hashPassword("Demo@1234"));
    expect(verifyPassword("Demo@1234", h1)).toBe(true);
    expect(verifyPassword("wrong", h1)).toBe(false);
  });
  it("enforces the policy", () => {
    expect(passwordPolicyError("short")).toBeTruthy();
    expect(passwordPolicyError("alllowercase1")).toBeTruthy();
    expect(passwordPolicyError("Good1Password")).toBeNull();
  });
});

describe("JWT", () => {
  it("round-trips and rejects tampering and expiry", () => {
    const t = signJwt({ sub: "u1", typ: "access" }, 60);
    expect(verifyJwt(t)?.sub).toBe("u1");
    const [h, , s] = t.split(".");
    const forged = `${h}.${Buffer.from(JSON.stringify({ sub: "admin", typ: "access", exp: 9e9 })).toString("base64url")}.${s}`;
    expect(verifyJwt(forged)).toBeNull();
    expect(verifyJwt(signJwt({ sub: "u1" }, -10))).toBeNull();
  });
});

describe("RBAC", () => {
  const users = read((db) => Object.values(db.users));
  const byRole = (r: string) => users.find((u) => u.role === r)!;
  const cookieFor = (u: ReturnType<typeof byRole>) => sessionCookies(u)[0].split(";")[0];

  it("seeds the three demo roles", () => {
    expect(users.map((u) => u.email)).toEqual(expect.arrayContaining(["employee@demo.com", "agent@demo.com", "admin@demo.com"]));
  });

  it("401 without a session, 403 for the wrong role, user for the right one", () => {
    expect(() => requireRole(reqWith(""), "admin")).toThrowError(HttpError);
    try {
      requireRole(reqWith(cookieFor(byRole("employee"))), "admin");
    } catch (e) {
      expect((e as HttpError).status).toBe(403);
    }
    expect(requireRole(reqWith(cookieFor(byRole("admin"))), "admin").role).toBe("admin");
    expect(requireRole(reqWith(cookieFor(byRole("agent"))), "agent", "admin").role).toBe("agent");
  });

  it("a refresh token cannot be used as an access token", () => {
    const refresh = sessionCookies(byRole("admin"))[1].split(";")[0].replace("aihas_rt", "aihas_at");
    expect(() => requireRole(reqWith(refresh))).toThrowError(HttpError);
  });

  it("parses cookies", () => {
    expect(parseCookies(reqWith("a=1; b=x%20y"))).toEqual({ a: "1", b: "x y" });
  });
});

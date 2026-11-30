import { beforeEach, describe, expect, it } from "vitest";
import { GET as checkLink, POST as resetPost } from "@/app/api/v1/auth/reset-password/route";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { decideAction } from "@/lib/actions";
import { directory } from "@/lib/integrations";
import { read, resetStore, tx } from "@/lib/store";
import type { ProposedAction, User } from "@/lib/types";

let ip = 0;
const call = (fn: typeof resetPost, body?: unknown, url = "http://x/api") =>
  fn(
    new Request(url, { method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, headers: { "x-forwarded-for": `10.1.0.${++ip}` } }),
    undefined as never,
  );
const tokenOf = (url: string) => new URL(url).searchParams.get("token")!;
const employee = () => read((db) => Object.values(db.users).find((u) => u.email === "employee@demo.com")!) as User;

beforeEach(() => resetStore());

describe("password reset link", () => {
  it("the assistant's reset action emails a working link that sets a new sign-in password", async () => {
    const emp = employee();
    // a confirmed reset_password action, as the assistant proposes it
    const id = "act-reset-1";
    tx((db) => {
      const convId = "conv-reset-1";
      db.conversations[convId] = { id: convId, userId: emp.id, title: "reset", status: "open", messages: [], createdAt: "", updatedAt: "" } as never;
      db.actions[id] = { id, conversationId: convId, userId: emp.id, type: "reset_password", args: { user_email: emp.email }, status: "proposed", createdAt: "" } as unknown as ProposedAction;
    });
    const done = await decideAction(emp, id, "confirm");
    expect(done.status).toBe("completed");

    const mail = read((db) => db.mail.at(-1)!);
    const link = mail.body.match(/https?:\/\/\S+\/reset-password\?token=\S+/)![0];
    expect(link.startsWith("http://localhost:3000/reset-password?token=")).toBe(true);
    const token = tokenOf(link);
    expect(JSON.stringify(read((db) => db.directory))).not.toContain(token); // only the hash is stored

    expect((await (await call(checkLink, undefined, `http://x/api?token=${token}`)).json()).email).toBe("employee@demo.com");
    expect((await call(resetPost, { token, password: "weak" })).status).toBe(422);
    expect((await call(resetPost, { token, password: "Brand1NewPass" })).status).toBe(200);

    expect((await call(login, { email: "employee@demo.com", password: "Brand1NewPass" })).status).toBe(200);
    expect((await call(login, { email: "employee@demo.com", password: "Demo@1234" })).status).toBe(401);
    const acct = read((db) => db.directory["employee@demo.com"]);
    expect(acct.locked).toBe(false);
    expect(acct.mustChangePassword).toBe(false);
    // one-time
    expect((await call(resetPost, { token, password: "Another1Pass" })).status).toBe(400);
  });

  it("rejects unknown, expired and superseded links", async () => {
    expect((await call(resetPost, { token: "nope", password: "Brand1NewPass" })).status).toBe(400);
    const first = tokenOf(directory.resetPassword("agent@demo.com").resetUrl);
    const second = tokenOf(directory.resetPassword("agent@demo.com").resetUrl);
    expect((await call(resetPost, { token: first, password: "Brand1NewPass" })).status).toBe(400); // replaced by the newer link
    tx((db) => {
      db.directory["agent@demo.com"].resetExpiresAt = new Date(Date.now() - 1000).toISOString();
    });
    const r = await call(resetPost, { token: second, password: "Brand1NewPass" });
    expect((await r.json()).error.code).toBe("token_expired");
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { POST as sendOtp } from "@/app/api/v1/auth/register/otp/route";
import { POST as register } from "@/app/api/v1/auth/register/route";
import { read, resetStore, tx } from "@/lib/store";

let ip = 0;
const post = (fn: typeof register, body: unknown) =>
  fn(new Request("http://x/api", { method: "POST", body: JSON.stringify(body), headers: { "x-forwarded-for": `10.0.0.${++ip}` } }), undefined as never);
const account = { email: "New.Person@demo.com", name: "New Person", password: "Good1Password" };

beforeEach(() => resetStore());

describe("registration email OTP", () => {
  it("emails a code to the Mailbox, stores only its hash, and creates the account with it", async () => {
    const r = await post(sendOtp, { email: account.email, password: account.password });
    expect(r.status).toBe(200);
    const { devCode, sentTo } = await r.json();
    expect(sentTo).toBe("new.person@demo.com");
    expect(devCode).toMatch(/^\d{6}$/);
    const mail = read((db) => db.mail.at(-1)!);
    expect(mail.to).toBe("new.person@demo.com");
    expect(mail.body).toContain(devCode);
    expect(JSON.stringify(read((db) => db.otps))).not.toContain(devCode);

    const ok = await post(register, { ...account, code: devCode });
    expect(ok.status).toBe(201);
    expect(ok.headers.get("set-cookie")).toContain("aihas_at=");
    expect(read((db) => db.otps["new.person@demo.com"])).toBeUndefined(); // consumed
    expect((await post(register, { ...account, code: devCode })).status).toBe(409);
  });

  it("refuses registration without a code or with a wrong one, and locks after 5 tries", async () => {
    expect((await post(register, { ...account, code: "123456" })).status).toBe(400); // none requested
    const { devCode } = await (await post(sendOtp, { email: account.email })).json();
    const wrong = devCode === "000000" ? "111111" : "000000";
    for (let i = 4; i >= 1; i--) {
      const r = await post(register, { ...account, code: wrong });
      expect(r.status).toBe(400);
      expect((await r.json()).error.details.attemptsLeft).toBe(i);
    }
    expect((await post(register, { ...account, code: wrong })).status).toBe(429);
    // the code is burned, even the right one no longer works
    expect((await post(register, { ...account, code: devCode })).status).toBe(400);
    expect(read((db) => Object.values(db.users).some((u) => u.email === "new.person@demo.com"))).toBe(false);
  });

  it("rejects expired codes, resends too soon, existing emails and weak passwords", async () => {
    const { devCode } = await (await post(sendOtp, { email: account.email })).json();
    expect((await post(sendOtp, { email: account.email })).status).toBe(429); // resend cooldown
    tx((db) => {
      db.otps["new.person@demo.com"].expiresAt = new Date(Date.now() - 1000).toISOString();
    });
    const expired = await post(register, { ...account, code: devCode });
    expect((await expired.json()).error.code).toBe("otp_expired");
    expect((await post(sendOtp, { email: "employee@demo.com" })).status).toBe(409);
    expect((await post(sendOtp, { email: "other@demo.com", password: "weak" })).status).toBe(422);
  });
});

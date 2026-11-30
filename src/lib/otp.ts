import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { HttpError } from "./auth";
import { mailer } from "./integrations";
import type { DB } from "./store";
import { now, tx } from "./store";

/**
 * Email one-time codes for self-registration. Codes are 6 digits, stored hashed,
 * valid for 10 minutes, and burned after 5 wrong tries.
 */
export const OTP_TTL_MS = 10 * 60_000;
export const OTP_RESEND_S = 30;
export const OTP_MAX_ATTEMPTS = 5;

const hashCode = (email: string, code: string) => createHash("sha256").update(`${email}:${code}`).digest("hex");

export interface IssuedOtp {
  code: string;
  expiresAt: string;
  subject: string;
  body: string;
}

/** Creates (or replaces) the pending code for an email and puts it in the Mailbox. */
export function issueRegistrationOtp(email: string): IssuedOtp {
  return tx((db) => {
    if (Object.values(db.users).some((u) => u.email === email)) throw new HttpError(409, "conflict", "An account with this email already exists.");
    const t = Date.now();
    for (const [k, o] of Object.entries(db.otps)) if (Date.parse(o.expiresAt) < t) delete db.otps[k];
    const prev = db.otps[email];
    const wait = prev ? Math.ceil((Date.parse(prev.sentAt) + OTP_RESEND_S * 1000 - t) / 1000) : 0;
    if (wait > 0) throw new HttpError(429, "rate_limited", `Please wait ${wait}s before requesting another code.`, { retryAfterSeconds: wait });

    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const expiresAt = new Date(t + OTP_TTL_MS).toISOString();
    db.otps[email] = { email, codeHash: hashCode(email, code), sentAt: now(), expiresAt, attempts: 0 };
    const subject = `${code} is your AI-HAS IT verification code`;
    const body =
      `Your verification code is ${code}.\n\n` +
      `Enter it to finish creating your AI-HAS IT account. It expires in ${OTP_TTL_MS / 60_000} minutes.\n\n` +
      `If you didn't try to create an account, you can ignore this email.`;
    mailer.send(db, email, subject, body);
    return { code, expiresAt, subject, body };
  });
}

/** Remove a pending code (e.g. when sending the email failed). */
export function discardOtp(email: string) {
  tx((db) => {
    delete db.otps[email];
  });
}

export type OtpCheck = { ok: true } | { ok: false; error: HttpError };

/**
 * Checks a code inside a transaction. Returns instead of throwing so the attempt counter
 * is saved even when the code is wrong. A correct code is consumed.
 */
export function checkOtp(db: DB, email: string, code: string): OtpCheck {
  const o = db.otps[email];
  if (!o) return { ok: false, error: new HttpError(400, "otp_required", "Request a verification code first.", { field: "code" }) };
  if (Date.parse(o.expiresAt) < Date.now()) {
    delete db.otps[email];
    return { ok: false, error: new HttpError(400, "otp_expired", "That code has expired. Request a new one.", { field: "code" }) };
  }
  const given = Buffer.from(hashCode(email, code));
  if (given.length === o.codeHash.length && timingSafeEqual(given, Buffer.from(o.codeHash))) {
    delete db.otps[email];
    return { ok: true };
  }
  o.attempts += 1;
  const left = OTP_MAX_ATTEMPTS - o.attempts;
  if (left <= 0) {
    delete db.otps[email];
    return { ok: false, error: new HttpError(429, "otp_locked", "Too many incorrect codes. Request a new one.", { field: "code" }) };
  }
  return {
    ok: false,
    error: new HttpError(400, "otp_invalid", `That code is incorrect. ${left} ${left === 1 ? "try" : "tries"} left.`, { field: "code", attemptsLeft: left }),
  };
}

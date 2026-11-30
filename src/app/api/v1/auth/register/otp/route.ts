import { handler, HttpError, jsonBody, rateLimit } from "@/lib/auth";
import { mailer } from "@/lib/integrations";
import { discardOtp, issueRegistrationOtp, OTP_RESEND_S } from "@/lib/otp";
import { passwordPolicyError } from "@/lib/password";
import { str } from "@/lib/http";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Step 1 of self-registration: email a 6-digit verification code.
 * Without SMTP configured the code only reaches the in-app Mailbox, which a new user
 * cannot open yet, so it is returned as `devCode` for the demo.
 */
export const POST = handler(async (req) => {
  if (process.env.ALLOW_REGISTRATION === "false") throw new HttpError(403, "forbidden", "Registration is disabled.");
  rateLimit(`register-otp:${req.headers.get("x-forwarded-for") ?? "local"}`, 5);
  const body = await jsonBody(req);
  const email = str(body.email, "email", { max: 200 }).toLowerCase();
  if (!EMAIL_RE.test(email)) throw new HttpError(422, "validation_error", "Enter a valid email.", { field: "email" });
  // check the password now so the user doesn't find out after entering the code
  if (typeof body.password === "string") {
    const policy = passwordPolicyError(body.password);
    if (policy) throw new HttpError(422, "validation_error", policy, { field: "password" });
  }

  const otp = issueRegistrationOtp(email);
  try {
    await mailer.deliver(email, otp.subject, otp.body);
  } catch (err) {
    console.error("[mail] OTP delivery failed:", (err as Error).message);
    discardOtp(email);
    throw new HttpError(502, "email_failed", "We couldn't send the verification email. Please try again.");
  }
  return Response.json({
    sentTo: email,
    expiresAt: otp.expiresAt,
    resendAfterSeconds: OTP_RESEND_S,
    ...(mailer.mode() === "mock" ? { devCode: otp.code } : {}),
  });
});

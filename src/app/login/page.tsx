"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api, ApiError } from "@/components/api";
import { useSession } from "@/components/session";
import { ThemeToggle } from "@/components/theme";
import { cx, Icon, LogoMark, type IconName } from "@/components/ui";
import type { PublicUser } from "@/lib/types";

const DEMO: { email: string; label: string; icon: IconName }[] = [
  { email: "employee@demo.com", label: "Employee", icon: "user" },
  { email: "agent@demo.com", label: "Agent", icon: "headset" },
  { email: "admin@demo.com", label: "Admin", icon: "chart" },
];

type OtpSent = { sentTo: string; devCode?: string; resendAt: number };

const pillInput =
  "h-11 w-full rounded-full border border-border-strong bg-surface px-5 text-[15px] text-foreground outline-none transition focus:border-salmon focus:ring-4 focus:ring-salmon-tint";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { reload } = useSession();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  // email verification (register step 2)
  const [otp, setOtp] = useState<OtpSent | null>(null);
  const [code, setCode] = useState("");
  const [clock, setClock] = useState(() => Date.now());
  const resendIn = otp ? Math.max(0, Math.ceil((otp.resendAt - clock) / 1000)) : 0;

  useEffect(() => {
    if (!otp) return;
    const t = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(t);
  }, [otp]);

  function finish(user: PublicUser) {
    const next = params.get("next");
    router.replace(next && next.startsWith("/") ? next : user.role === "admin" ? "/admin" : user.role === "agent" ? "/agent" : "/");
  }

  async function run(fn: () => Promise<void>, fallback: string) {
    setBusy(true);
    setError("");
    setInfo("");
    try {
      await fn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : fallback);
    } finally {
      setBusy(false);
    }
  }

  const sendCode = () =>
    run(async () => {
      const r = await api<{ sentTo: string; resendAfterSeconds: number; devCode?: string }>("/api/v1/auth/register/otp", {
        method: "POST",
        json: { email, password },
      });
      setOtp({ sentTo: r.sentTo, devCode: r.devCode, resendAt: Date.now() + r.resendAfterSeconds * 1000 });
      setClock(Date.now());
      setCode("");
    }, "Could not send the code.");

  function submit(e?: React.FormEvent, creds?: { email: string; password: string }) {
    e?.preventDefault();
    if (mode === "register" && !creds) {
      if (!otp) return sendCode();
      return run(async () => {
        const r = await api<{ user: PublicUser }>("/api/v1/auth/register", { method: "POST", json: { email, password, name, code } });
        await reload();
        finish(r.user);
      }, "Could not create your account.");
    }
    return run(async () => {
      const r = await api<{ user: PublicUser }>("/api/v1/auth/login", { method: "POST", json: creds ?? { email, password } });
      await reload();
      finish(r.user);
    }, "Could not sign in.");
  }

  function backToDetails() {
    setOtp(null);
    setCode("");
    setError("");
  }

  return (
    <main className="relative grid min-h-dvh w-full place-items-center overflow-hidden px-4 py-12">
      <div aria-hidden className="ai-glow pointer-events-none absolute inset-0" />
      <ThemeToggle className="absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-10" />

      <section className="rise-in relative w-full max-w-[400px] rounded-[24px] border border-border bg-surface px-6 py-7 shadow-lift sm:px-8">
        <div className="mb-5 flex flex-col items-center text-center">
          <LogoMark size={36} />
          <h1 className="mt-3 text-[24px] font-normal tracking-tight">{mode === "login" ? "Sign in to AI-HAS IT" : "Create your account"}</h1>
        </div>

        {mode === "login" && (
          <>
            <button
              type="button"
              onClick={() => setInfo("Single sign-on isn't configured for this workspace yet. Sign in with your work email below.")}
              className="flex h-11 w-full items-center justify-center gap-2.5 rounded-full border border-border-strong bg-surface text-[15px] font-medium transition-colors hover:bg-panel"
            >
              <Icon name="building" size={19} className="text-salmon-ink" />
              Continue with company account
            </button>
            {info && <p className="mt-2 rounded-2xl bg-panel px-4 py-2 text-sm text-muted">{info}</p>}
            <div className="my-4 flex items-center gap-3">
              <span className="h-px flex-1 bg-border" />
              <span className="text-xs text-muted">or</span>
              <span className="h-px flex-1 bg-border" />
            </div>
          </>
        )}

        {otp ? (
          <form onSubmit={submit} className="grid gap-2.5">
            <div className="mb-1 flex flex-col items-center text-center">
              <span className="grid size-11 place-items-center rounded-full bg-salmon-tint text-salmon-ink">
                <Icon name="mail" size={20} />
              </span>
              <p className="mt-2.5 text-sm text-muted">
                We sent a 6-digit code to <span className="font-medium text-foreground">{otp.sentTo}</span>. It expires in 10 minutes.
              </p>
            </div>
            {otp.devCode && (
              <p className="rounded-2xl bg-panel px-4 py-2 text-center text-sm text-muted">
                Demo mode (no email server): your code is <span className="font-mono font-medium tracking-widest text-foreground">{otp.devCode}</span>
              </p>
            )}
            <label>
              <span className="sr-only">Verification code</span>
              <input
                className={cx(pillInput, "text-center font-mono text-[18px] tracking-[0.5em]")}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                required
                autoFocus
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                placeholder="000000"
              />
            </label>
            {error && (
              <div role="alert" className="flex items-center gap-2 rounded-2xl bg-bad-soft px-4 py-2.5 text-sm text-bad">
                <Icon name="alert" size={16} /> {error}
              </div>
            )}
            <button
              disabled={busy || code.length !== 6}
              type="submit"
              className="mt-1 h-11 rounded-full bg-salmon text-[15px] font-medium text-accent-ink shadow-soft transition-colors hover:bg-[#f7705f] active:bg-salmon-deep disabled:opacity-50"
            >
              {busy ? "Please wait…" : "Verify and create account"}
            </button>
            <div className="flex items-center justify-between px-1 text-sm">
              <button type="button" onClick={backToDetails} className="text-muted underline-offset-4 hover:text-foreground hover:underline">
                Change email
              </button>
              <button
                type="button"
                disabled={busy || resendIn > 0}
                onClick={sendCode}
                className="font-medium text-salmon-ink underline-offset-4 hover:underline disabled:text-muted disabled:no-underline"
              >
                {resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
              </button>
            </div>
          </form>
        ) : (
        <form onSubmit={submit} className="grid gap-2.5">
          {mode === "register" && (
            <label>
              <span className="sr-only">Full name</span>
              <input className={pillInput} value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name" placeholder="Full name" />
            </label>
          )}
          <label>
            <span className="sr-only">Work email</span>
            <input className={pillInput} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="Work email" />
          </label>
          <label>
            <span className="sr-only">Password</span>
            <input
              className={pillInput}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              placeholder={mode === "register" ? "Password (8+ characters)" : "Password"}
            />
          </label>
          {error && (
            <div role="alert" className="flex items-center gap-2 rounded-2xl bg-bad-soft px-4 py-2.5 text-sm text-bad">
              <Icon name="alert" size={16} /> {error}
            </div>
          )}
          <button
            disabled={busy}
            type="submit"
            className="mt-1 h-11 rounded-full bg-salmon text-[15px] font-medium text-accent-ink shadow-soft transition-colors hover:bg-salmon-hover active:bg-salmon-deep disabled:opacity-50"
          >
            {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Continue"}
          </button>
          {mode === "register" && <p className="px-1 text-center text-xs text-muted">We&apos;ll email you a code to verify your address.</p>}
        </form>
        )}

        <button
          type="button"
          className="mt-2 min-h-10 w-full text-center text-sm font-medium text-salmon-ink underline-offset-4 hover:underline"
          onClick={() => {
            setMode(mode === "login" ? "register" : "login");
            backToDetails();
            setInfo("");
          }}
        >
          {mode === "login" ? "New here? Create an employee account" : "Already have an account? Sign in"}
        </button>

        <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5 border-t border-border pt-4">
          <span className="mr-0.5 text-xs text-muted">Demo:</span>
          {DEMO.map((d) => (
            <button
              key={d.email}
              disabled={busy}
              onClick={() => submit(undefined, { email: d.email, password: "Demo@1234" })}
              className={cx("inline-flex h-8 items-center gap-1 rounded-full border border-border bg-panel px-3 text-[13px] transition-colors hover:border-salmon-light hover:bg-salmon-tint disabled:opacity-50")}
            >
              <Icon name={d.icon} size={14} className="text-salmon-ink" />
              {d.label}
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<main className="flex-1" />}>
      <LoginForm />
    </Suspense>
  );
}

"use client";

import { Suspense, useState } from "react";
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

  async function submit(e?: React.FormEvent, creds?: { email: string; password: string }) {
    e?.preventDefault();
    setBusy(true);
    setError("");
    setInfo("");
    try {
      const body = creds ?? { email, password, ...(mode === "register" ? { name } : {}) };
      const r = await api<{ user: PublicUser }>(`/api/v1/auth/${mode === "register" && !creds ? "register" : "login"}`, { method: "POST", json: body });
      await reload();
      const next = params.get("next");
      router.replace(next && next.startsWith("/") ? next : r.user.role === "admin" ? "/admin" : r.user.role === "agent" ? "/agent" : "/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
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
            {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
          </button>
        </form>

        <button
          type="button"
          className="mt-2 min-h-10 w-full text-center text-sm font-medium text-salmon-ink underline-offset-4 hover:underline"
          onClick={() => {
            setMode(mode === "login" ? "register" : "login");
            setError("");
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

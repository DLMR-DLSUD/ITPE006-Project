"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { api, ApiError } from "@/components/api";
import { ThemeToggle } from "@/components/theme";
import { Icon, LogoMark, Spinner } from "@/components/ui";

const pillInput =
  "h-11 w-full rounded-full border border-border-strong bg-surface px-5 text-[15px] text-foreground outline-none transition focus:border-salmon focus:ring-4 focus:ring-salmon-tint";
const primaryBtn =
  "mt-1 grid h-11 place-items-center rounded-full bg-salmon text-[15px] font-medium text-accent-ink shadow-soft transition-colors hover:bg-[#f7705f] active:bg-salmon-deep disabled:opacity-50";

type State = { kind: "checking" } | { kind: "invalid"; message: string } | { kind: "form"; email: string } | { kind: "done"; email: string };

function ResetForm() {
  const token = useSearchParams().get("token") ?? "";
  const [state, setState] = useState<State>({ kind: "checking" });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    const check = token
      ? api<{ email: string }>(`/api/v1/auth/reset-password?token=${encodeURIComponent(token)}`).then(
          (r): State => ({ kind: "form", email: r.email }),
          (err): State => ({ kind: "invalid", message: err instanceof ApiError ? err.message : "Could not check this link." }),
        )
      : Promise.resolve<State>({ kind: "invalid", message: "This page needs the reset link from your email." });
    check.then((s) => live && setState(s));
    return () => {
      live = false;
    };
  }, [token]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (state.kind !== "form") return;
    if (password !== confirm) return setError("The passwords don't match.");
    setBusy(true);
    setError("");
    try {
      await api("/api/v1/auth/reset-password", { method: "POST", json: { token, password } });
      setState({ kind: "done", email: state.email });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not reset your password.");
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
          <h1 className="mt-3 text-[24px] font-normal tracking-tight">{state.kind === "done" ? "Password updated" : "Reset your password"}</h1>
          {state.kind === "form" && <p className="mt-1.5 text-sm text-muted">for {state.email}</p>}
        </div>

        {state.kind === "checking" && <Spinner label="Checking your link…" />}

        {state.kind === "invalid" && (
          <div className="grid gap-3">
            <div role="alert" className="flex items-center gap-2 rounded-2xl bg-bad-soft px-4 py-2.5 text-sm text-bad">
              <Icon name="alert" size={16} /> {state.message}
            </div>
            <Link href="/login" className={primaryBtn}>
              Back to sign in
            </Link>
          </div>
        )}

        {state.kind === "form" && (
          <form onSubmit={submit} className="grid gap-2.5">
            <label>
              <span className="sr-only">New password</span>
              <input
                className={pillInput}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoFocus
                autoComplete="new-password"
                placeholder="New password"
              />
            </label>
            <label>
              <span className="sr-only">Confirm new password</span>
              <input
                className={pillInput}
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                autoComplete="new-password"
                placeholder="Confirm new password"
              />
            </label>
            <p className="px-1 text-xs text-muted">At least 8 characters, with upper- and lower-case letters and a number.</p>
            {error && (
              <div role="alert" className="flex items-center gap-2 rounded-2xl bg-bad-soft px-4 py-2.5 text-sm text-bad">
                <Icon name="alert" size={16} /> {error}
              </div>
            )}
            <button disabled={busy} type="submit" className={primaryBtn}>
              {busy ? "Please wait…" : "Set new password"}
            </button>
          </form>
        )}

        {state.kind === "done" && (
          <div className="grid gap-3 text-center">
            <span className="mx-auto grid size-11 place-items-center rounded-full bg-good-soft text-good">
              <Icon name="check" size={20} />
            </span>
            <p className="text-sm text-muted">
              You can now sign in as <span className="font-medium text-foreground">{state.email}</span> with your new password. The account is unlocked too.
            </p>
            <Link href="/login" className={primaryBtn}>
              Sign in
            </Link>
          </div>
        )}
      </section>
    </main>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<main className="flex-1" />}>
      <ResetForm />
    </Suspense>
  );
}

"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api, ApiError } from "@/components/api";
import { useSession } from "@/components/session";
import type { PublicUser } from "@/lib/types";

const DEMO = [
  { email: "employee@demo.com", label: "Employee", tone: "bg-butter", desc: "Chat, tickets, mailbox" },
  { email: "agent@demo.com", label: "Agent", tone: "bg-peach", desc: "Queue, takeover, copilot" },
  { email: "admin@demo.com", label: "Admin", tone: "bg-mint", desc: "Analytics, KB, users" },
];

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { reload } = useSession();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e?: React.FormEvent, creds?: { email: string; password: string }) {
    e?.preventDefault();
    setBusy(true);
    setError("");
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
    <main className="login-shell relative grid min-h-dvh w-full place-items-center px-5 py-16 text-[#fffaf0]">
      <button
        type="button"
        onClick={() => router.push("/")}
        className="absolute left-6 top-6 flex items-center gap-2 text-xs font-semibold text-[#fffaf0]/55 transition hover:text-[#fffaf0]"
      >
        <span aria-hidden>←</span> Back to IT helpdesk
      </button>

      <section className="w-full max-w-[380px]">
        <div className="mb-8 text-center">
          <span aria-hidden className="brand-slash mx-auto border-[#fffaf0]/25 bg-transparent text-[#fffaf0] shadow-[4px_4px_0_rgba(255,250,240,.18)]">
            <span>IT</span>
          </span>
          <h1 className="mt-7 text-[26px] font-black tracking-tight">{mode === "login" ? "Welcome back" : "Create an account"}</h1>
          <p className="mt-1.5 text-sm text-[#fffaf0]/45">{mode === "login" ? "Sign in to your IT helpdesk workspace." : "Set up your employee workspace."}</p>
        </div>

        <form onSubmit={submit} className="grid gap-3">
          {mode === "register" && (
            <label className="grid gap-1.5 text-xs font-semibold text-[#fffaf0]/55">
              Full name
              <input className="login-input" value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name" />
            </label>
          )}
          <label className="grid gap-1.5 text-xs font-semibold text-[#fffaf0]/55">
            Work email
            <input className="login-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" placeholder="you@company.com" />
          </label>
          <label className="grid gap-1.5 text-xs font-semibold text-[#fffaf0]/55">
            Password
            <input
              className="login-input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              placeholder={mode === "register" ? "8+ characters" : "Enter your password"}
            />
          </label>
          {error && <div className="rounded-md border border-[#eed7d2]/20 bg-[#9c4039]/25 px-3 py-2 text-sm text-[#eed7d2]">{error}</div>}
          <button
            disabled={busy}
            type="submit"
            className="mt-1 h-12 rounded-lg bg-[#e66243] text-sm font-black text-[#fffaf0] shadow-[0_8px_24px_rgba(230,98,67,.18)] transition hover:-translate-y-px hover:bg-[#ef7152] disabled:opacity-50"
          >
            {busy ? "Please wait…" : mode === "login" ? "Send me to the desk" : "Create account"}
          </button>
        </form>

        <div className="my-5 flex items-center gap-3">
          <span className="h-px flex-1 bg-[#fffaf0]/10" />
          <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#fffaf0]/35">or use a demo</span>
          <span className="h-px flex-1 bg-[#fffaf0]/10" />
        </div>

        <div className="grid grid-cols-3 gap-2">
          {DEMO.map((d) => (
            <button
              key={d.email}
              disabled={busy}
              onClick={() => submit(undefined, { email: d.email, password: "Demo@1234" })}
              className="rounded-lg border border-[#fffaf0]/10 bg-[#fffaf0]/[0.03] px-2 py-3 text-center transition hover:border-[#ffca88]/50 hover:bg-[#fffaf0]/[0.06] disabled:opacity-50"
            >
              <span className={`mx-auto grid h-7 w-7 place-items-center rounded-md text-xs font-black ${d.tone} text-[#202a28]`}>{d.label[0]}</span>
              <span className="mt-2 block text-xs font-bold">{d.label}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          className="mt-5 w-full text-center text-xs font-semibold text-[#fffaf0]/55 transition hover:text-[#ffca88]"
          onClick={() => setMode(mode === "login" ? "register" : "login")}
        >
          {mode === "login" ? "New here? Create an employee account" : "Already have an account? Sign in"}
        </button>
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

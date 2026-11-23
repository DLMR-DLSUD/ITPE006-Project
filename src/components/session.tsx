"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { api } from "./api";
import type { PublicUser, UserRole } from "@/lib/types";

interface SessionCtx {
  user: PublicUser | null;
  loading: boolean;
  reload: () => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<SessionCtx>({ user: null, loading: true, reload: async () => {}, logout: async () => {} });

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const r = await api<{ user: PublicUser }>("/api/v1/auth/me");
      setUser(r.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(reload, 0);
    return () => clearTimeout(t);
  }, [reload]);

  const logout = useCallback(async () => {
    await fetch("/api/v1/auth/logout", { method: "POST" });
    setUser(null);
    window.location.href = "/login";
  }, []);

  return <Ctx.Provider value={{ user, loading, reload, logout }}>{children}</Ctx.Provider>;
}

export const useSession = () => useContext(Ctx);

/** Client-side gate (the API enforces RBAC independently). */
export function RequireRole({ roles, children }: { roles?: UserRole[]; children: (user: PublicUser) => ReactNode }) {
  const { user, loading } = useSession();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    if (!loading && !user) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [loading, user, router, path]);

  if (loading || !user) {
    return <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 text-muted">Loading…</div>;
  }
  if (roles && !roles.includes(user.role)) {
    return (
      <div className="mx-auto w-full max-w-md flex-1 px-4 py-16 text-center">
        <p className="text-4xl" aria-hidden>
          🔒
        </p>
        <h1 className="mt-2 text-lg font-bold">No access</h1>
        <p className="text-muted">This page needs the {roles.join(" or ")} role. You&apos;re signed in as {user.role}.</p>
      </div>
    );
  }
  return <>{children(user)}</>;
}

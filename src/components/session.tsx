"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { api } from "./api";
import { Icon, Spinner } from "./ui";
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
    // full reload on purpose: clears every cached page/state from the signed-out user
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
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
    return (
      <div className="grid flex-1 place-items-center px-4 py-10">
        <Spinner />
      </div>
    );
  }
  if (roles && !roles.includes(user.role)) {
    return (
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col items-center px-4 py-16 text-center">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-salmon-tint text-salmon-ink">
          <Icon name="lock" size={22} />
        </span>
        <h1 className="mt-3 text-xl font-medium">No access</h1>
        <p className="text-muted">This page needs the {roles.join(" or ")} role. You&apos;re signed in as {user.role}.</p>
      </div>
    );
  }
  return <>{children(user)}</>;
}

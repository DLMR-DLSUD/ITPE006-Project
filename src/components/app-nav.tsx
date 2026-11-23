"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "./session";
import { cx } from "./ui";
import type { UserRole } from "@/lib/types";

const LINKS: { href: string; label: string; roles: UserRole[]; hover: string }[] = [
  { href: "/", label: "Help chat", roles: ["employee", "agent", "admin"], hover: "hover:bg-butter" },
  { href: "/tickets", label: "Tickets", roles: ["employee", "agent", "admin"], hover: "hover:bg-peach" },
  { href: "/mailbox", label: "Mailbox", roles: ["employee", "agent", "admin"], hover: "hover:bg-mint" },
  { href: "/agent", label: "Agent desk", roles: ["agent", "admin"], hover: "hover:bg-peach" },
  { href: "/admin", label: "Admin", roles: ["admin"], hover: "hover:bg-mint" },
];

const ROLE_TONE: Record<UserRole, string> = { employee: "bg-butter", agent: "bg-peach", admin: "bg-mint" };

export function AppNav() {
  const path = usePathname();
  const { user, logout } = useSession();
  if (path.startsWith("/widget") || path === "/login") return null;

  return (
    <header className="sticky top-0 z-20 border-b border-border bg-surface/95 backdrop-blur">
      <nav className="mx-auto flex max-w-7xl flex-wrap items-center gap-1 px-4 py-2.5">
        <Link href="/" className="mr-5 flex items-center gap-3 text-[15px] font-black tracking-[0.08em]">
          <span aria-hidden className="brand-slash"><span>IT</span></span>
          <span>AI-HAS <span className="hidden text-faint lg:inline">/ SERVICE DESK</span></span>
        </Link>
        {user &&
          LINKS.filter((l) => l.roles.includes(user.role)).map((l) => {
            const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                className={cx(
                  "rounded-md px-3 py-1.5 text-sm font-bold transition",
                  l.hover,
                  active ? "bg-foreground text-surface" : "text-muted hover:text-foreground",
                )}
              >
                {l.label}
              </Link>
            );
          })}
        <div className="ml-auto flex items-center gap-2">
          {user ? (
            <>
              <span className="hidden text-right text-xs leading-tight sm:block">
                <span className="block font-semibold">{user.name}</span>
                <span className={cx("inline-block rounded-full px-1.5 font-semibold text-user-ink", ROLE_TONE[user.role])}>{user.role}</span>
              </span>
              <button onClick={logout} className="rounded-full px-3 py-1.5 text-sm font-semibold text-muted hover:bg-bad-soft hover:text-bad">
                Sign out
              </button>
            </>
          ) : (
            path !== "/login" && (
              <Link href="/login" className="rounded-full bg-accent px-4 py-1.5 text-sm font-bold text-accent-ink">
                Sign in
              </Link>
            )
          )}
        </div>
      </nav>
    </header>
  );
}

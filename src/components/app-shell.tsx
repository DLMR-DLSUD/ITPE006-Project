"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import { useSession } from "./session";
import { ThemeToggle } from "./theme";
import { cx, Icon, IconButton, LogoMark, useConfirm, Wordmark, type IconName } from "./ui";
import type { Conversation, PublicUser, UserRole } from "@/lib/types";

/** Window event the chat screen fires so the rail's history refreshes. */
export const CONVERSATIONS_CHANGED = "ahas:conversations-changed";

interface ConvListItem {
  id: string;
  title: string;
  status: Conversation["status"];
  updatedAt: string;
}

const NAV: { href: string; label: string; icon: IconName; roles: UserRole[]; match: (p: string, tab: string | null) => boolean }[] = [
  { href: "/tickets", label: "My Tickets", icon: "ticket", roles: ["employee", "agent", "admin"], match: (p) => p.startsWith("/tickets") },
  { href: "/agent", label: "Agent workspace", icon: "headset", roles: ["agent", "admin"], match: (p) => p.startsWith("/agent") },
  { href: "/admin", label: "Dashboard", icon: "chart", roles: ["admin"], match: (p, t) => p.startsWith("/admin") && (!t || t === "analytics") },
  { href: "/admin?tab=kb", label: "Knowledge Base", icon: "book", roles: ["admin"], match: (p, t) => p.startsWith("/admin") && t === "kb" },
];

const ROLE_LABEL: Record<UserRole, string> = { employee: "Employee", agent: "Agent", admin: "Admin" };

const readPref = (k: string) => {
  try {
    return window.localStorage.getItem(k);
  } catch {
    return null;
  }
};
const writePref = (k: string, v: string) => {
  try {
    window.localStorage.setItem(k, v);
  } catch {
    /* storage unavailable — preference just isn't remembered */
  }
};

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  return (
    <span aria-hidden className="grid shrink-0 place-items-center rounded-full bg-salmon-light font-medium text-salmon-ink" style={{ width: size, height: size, fontSize: size * 0.38 }}>
      {initials(name)}
    </span>
  );
}

function RailFallback({ expanded }: { expanded: boolean }) {
  return <div className={cx("h-full bg-panel", expanded ? "w-[280px]" : "w-16")} />;
}

/** Rail reads ?tab= / ?c= with useSearchParams, so it always renders inside a Suspense boundary. */
function SuspendedRail(props: Parameters<typeof Rail>[0]) {
  return (
    <Suspense fallback={<RailFallback expanded={props.expanded} />}>
      <Rail {...props} />
    </Suspense>
  );
}

function Rail({ user, expanded, onToggle, onNavigate, mobile = false }: { user: PublicUser; expanded: boolean; onToggle: () => void; onNavigate?: () => void; mobile?: boolean }) {
  const path = usePathname();
  const router = useRouter();
  const params = useSearchParams();
  const tab = params.get("tab");
  const activeId = params.get("c");
  const { logout } = useSession();
  const [list, setList] = useState<ConvListItem[]>([]);
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const [wantSearch, setWantSearch] = useState(false);

  const load = useCallback(() => {
    api<{ items: ConvListItem[] }>("/api/v1/conversations?pageSize=40").then(
      (r) => setList(r.items),
      () => undefined,
    );
  }, []);

  useEffect(() => {
    const t = setTimeout(load, 0);
    const onChange = () => load();
    window.addEventListener(CONVERSATIONS_CHANGED, onChange);
    return () => {
      clearTimeout(t);
      window.removeEventListener(CONVERSATIONS_CHANGED, onChange);
    };
  }, [load]);

  useEffect(() => {
    if (expanded && wantSearch) {
      searchRef.current?.focus();
      const t = setTimeout(() => setWantSearch(false), 0);
      return () => clearTimeout(t);
    }
  }, [expanded, wantSearch]);

  const go = (href: string) => {
    router.push(href);
    onNavigate?.();
  };

  const [historyError, setHistoryError] = useState("");
  const [confirmDialog, ask] = useConfirm();
  const afterDelete = (removedActive: boolean) => {
    load();
    window.dispatchEvent(new Event(CONVERSATIONS_CHANGED));
    if (removedActive) router.replace("/");
  };
  async function deleteChat(c: ConvListItem) {
    const ok = await ask({
      title: "Delete this chat?",
      message: (
        <>
          <span className="font-medium text-foreground">“{c.title}”</span> will be removed from your history. IT keeps a copy for your tickets.
        </>
      ),
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    setHistoryError("");
    try {
      await api(`/api/v1/conversations/${c.id}`, { method: "DELETE" });
      afterDelete(activeId === c.id);
    } catch (e) {
      setHistoryError((e as Error).message);
    }
  }
  async function clearHistory() {
    const ok = await ask({
      title: "Clear your chat history?",
      message: "All your chats will be removed from your history. Chats that are currently with an IT agent are kept.",
      confirmLabel: "Clear all",
      danger: true,
    });
    if (!ok) return;
    setHistoryError("");
    try {
      const r = await api<{ deleted: number; skipped: number }>("/api/v1/conversations", { method: "DELETE" });
      if (r.skipped) setHistoryError(`${r.skipped} chat${r.skipped === 1 ? " is" : "s are"} with an IT agent and ${r.skipped === 1 ? "was" : "were"} kept.`);
      afterDelete(Boolean(activeId) && !list.some((c) => c.id === activeId && (c.status === "waiting_agent" || c.status === "agent")));
    } catch (e) {
      setHistoryError((e as Error).message);
    }
  }

  const filtered = query.trim() ? list.filter((c) => c.title.toLowerCase().includes(query.trim().toLowerCase())) : list;
  const onChat = path === "/";

  const item = (opts: { key: string; label: string; icon: IconName; active?: boolean; onClick: () => void }) => (
    <button
      key={opts.key}
      onClick={opts.onClick}
      title={expanded ? undefined : opts.label}
      aria-label={opts.label}
      aria-current={opts.active ? "page" : undefined}
      className={cx(
        "flex h-10 w-full items-center gap-3 rounded-full text-sm transition-colors",
        expanded ? "px-3" : "justify-center",
        opts.active ? "bg-salmon-light font-medium text-salmon-ink" : "text-foreground/80 hover:bg-salmon-tint/60",
      )}
    >
      <Icon name={opts.icon} size={20} className={opts.active ? "text-salmon-ink" : "text-muted"} />
      {expanded && <span className="truncate">{opts.label}</span>}
    </button>
  );

  return (
    <nav
      aria-label="Main"
      className={cx(
        "flex h-full flex-col bg-panel py-3 transition-[width] duration-200",
        expanded ? "w-[280px] px-3" : "w-16 items-center px-2",
        mobile && "slide-in-left shadow-lift",
      )}
    >
      <div className={cx("mb-3 flex items-center", expanded ? "justify-between pl-1" : "justify-center")}>
        <IconButton icon={mobile ? "x" : "menu"} label={mobile ? "Close menu" : expanded ? "Collapse menu" : "Expand menu"} onClick={onToggle} />
        {expanded && !mobile && (
          <Link href="/" onClick={onNavigate} className="mr-auto ml-2">
            <Wordmark size={20} />
          </Link>
        )}
      </div>

      <div className="w-full space-y-1">
        <button
          onClick={() => go("/")}
          title={expanded ? undefined : "New chat"}
          aria-label="New chat"
          className={cx(
            "flex h-10 items-center gap-3 rounded-full bg-surface text-sm text-foreground shadow-soft transition-colors hover:bg-salmon-tint",
            expanded ? "w-fit px-4 pr-5" : "mx-auto w-10 justify-center",
          )}
        >
          <Icon name="plus" size={20} className="text-salmon-ink" />
          {expanded && <span>New chat</span>}
        </button>
        <div className="h-2" />
        {item({
          key: "search",
          label: "Search chats",
          icon: "search",
          onClick: () => {
            if (!expanded) onToggle();
            setWantSearch(true);
          },
        })}
        {NAV.filter((n) => n.roles.includes(user.role)).map((n) => item({ key: n.href, label: n.label, icon: n.icon, active: n.match(path, tab), onClick: () => go(n.href) }))}
        {!expanded &&
          item({
            key: "history",
            label: "Chat history",
            icon: "history",
            active: onChat && Boolean(activeId),
            onClick: onToggle,
          })}
      </div>

      {expanded ? (
        <div className="mt-4 flex min-h-0 w-full flex-1 flex-col">
          <label className="relative mb-2 block">
            <span className="sr-only">Search chats</span>
            <Icon name="search" size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-placeholder" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search chats"
              className="h-9 w-full rounded-full border border-border bg-surface pl-9 pr-3 text-sm outline-none focus:border-salmon focus:ring-4 focus:ring-salmon-tint"
            />
          </label>
          <div className="flex items-center justify-between px-3 pb-1 pt-2">
            <p className="text-xs font-medium text-muted">{query ? `Results (${filtered.length})` : "Recent"}</p>
            {!query && list.length > 0 && (
              <button onClick={clearHistory} className="-mr-2 h-8 rounded-full px-2 text-xs font-medium text-muted underline-offset-4 hover:text-salmon-ink hover:underline">
                Clear all
              </button>
            )}
          </div>
          {historyError && (
            <p role="alert" className="px-3 pb-1 text-xs text-salmon-ink">
              {historyError}
            </p>
          )}
          <ul className="scrollbar-thin -mr-1 min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-1">
            {filtered.length === 0 && <li className="px-3 py-2 text-sm text-muted">{query ? "No chats match." : "No conversations yet."}</li>}
            {filtered.map((c) => {
              const active = onChat && activeId === c.id;
              const withAgent = c.status === "waiting_agent" || c.status === "agent";
              return (
                <li key={c.id} className="group relative">
                  <button
                    onClick={() => go(`/?c=${c.id}`)}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "flex h-9 w-full items-center gap-2 rounded-full px-3 text-left text-sm transition-colors",
                      !withAgent && "pr-9",
                      active ? "bg-salmon-light font-medium text-salmon-ink" : "text-foreground/80 hover:bg-salmon-tint/60",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{c.title}</span>
                    {c.status === "waiting_agent" && <span aria-label="Waiting for agent" className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" />}
                    {c.status === "agent" && <Icon name="headset" size={14} className="text-salmon-ink" />}
                  </button>
                  {/* chats with an IT agent can't be deleted until solved */}
                  {!withAgent && (
                    <button
                      onClick={() => deleteChat(c)}
                      aria-label={`Delete chat: ${c.title}`}
                      title="Delete chat"
                      className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-muted opacity-0 transition-opacity hover:bg-surface hover:text-salmon-ink focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <div className="flex-1" />
      )}

      <div className={cx("relative mt-2 w-full space-y-1 border-t border-border pt-2", !expanded && "flex flex-col items-center")}>
        {user.role === "admin" &&
          item({
            key: "settings",
            label: "Settings",
            icon: "settings",
            active: path.startsWith("/admin") && tab === "settings",
            onClick: () => go("/admin?tab=settings"),
          })}
        <button
          onClick={() => setMenu((m) => !m)}
          aria-expanded={menu}
          aria-label={`Account: ${user.name}`}
          title={expanded ? undefined : user.name}
          className={cx("flex w-full items-center gap-3 rounded-full py-1.5 text-left transition-colors hover:bg-salmon-tint/60", expanded ? "px-2" : "justify-center")}
        >
          <Avatar name={user.name} />
          {expanded && (
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{user.name}</span>
              <span className="block truncate text-xs text-muted">{user.email}</span>
            </span>
          )}
        </button>
        {menu && (
          <div className={cx("rise-in absolute bottom-14 z-50 w-60 rounded-2xl border border-border bg-surface p-2 shadow-lift", expanded ? "left-0" : "left-1")}>
            <div className="px-3 py-2">
              <p className="truncate text-sm font-medium">{user.name}</p>
              <p className="truncate text-xs text-muted">{user.email}</p>
            </div>
            <button
              onClick={() => go("/mailbox")}
              className="flex h-9 w-full items-center gap-3 rounded-full px-3 text-sm hover:bg-panel"
            >
              <Icon name="mail" size={18} className="text-muted" /> Mailbox
            </button>
            <button onClick={logout} className="flex h-9 w-full items-center gap-3 rounded-full px-3 text-sm text-bad hover:bg-bad-soft">
              <Icon name="logout" size={18} /> Sign out
            </button>
          </div>
        )}
      </div>
      {confirmDialog}
    </nav>
  );
}

const MAIL_SEEN = "ahas:mail-seen";

function Bell() {
  const path = usePathname();
  const [latest, setLatest] = useState<string | null>(null);
  const [seen, setSeen] = useState<string | null>(null);

  useEffect(() => {
    const t0 = setTimeout(() => setSeen(readPref(MAIL_SEEN)), 0);
    const load = () =>
      api<{ items: { ts: string }[] }>("/api/v1/mail?pageSize=1").then(
        (r) => setLatest(r.items[0]?.ts ?? null),
        () => undefined,
      );
    const t1 = setTimeout(load, 0);
    const t = setInterval(load, 30000);
    return () => {
      clearTimeout(t0);
      clearTimeout(t1);
      clearInterval(t);
    };
  }, []);

  useEffect(() => {
    if (path.startsWith("/mailbox") && latest) {
      writePref(MAIL_SEEN, latest);
      const t = setTimeout(() => setSeen(latest), 0);
      return () => clearTimeout(t);
    }
  }, [path, latest]);

  const unread = Boolean(latest && (!seen || latest > seen));
  return (
    <Link href="/mailbox" aria-label={unread ? "Notifications (new)" : "Notifications"} title="Notifications" className="relative grid h-10 w-10 place-items-center rounded-full text-muted transition-colors hover:bg-panel hover:text-foreground">
      <Icon name="bell" size={20} />
      {unread && <span aria-hidden className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-salmon-deep ring-2 ring-background" />}
    </Link>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { user } = useSession();
  const [expanded, setExpanded] = useState(false);
  const [drawer, setDrawer] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setExpanded(readPref("ahas:rail") === "open"), 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDrawer(false), 0);
    return () => clearTimeout(t);
  }, [path]);

  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer]);

  const bare = path.startsWith("/widget") || path === "/login" || path === "/reset-password" || path === "/welcome" || !user;
  if (bare) return <div className="flex min-h-dvh flex-1 flex-col">{children}</div>;

  const toggle = () =>
    setExpanded((e) => {
      writePref("ahas:rail", e ? "closed" : "open");
      return !e;
    });

  return (
    <div className="flex h-dvh overflow-hidden">
      <div className="hidden shrink-0 md:block">
        <SuspendedRail user={user} expanded={expanded} onToggle={toggle} />
      </div>

      {drawer && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button aria-label="Close menu" className="absolute inset-0 bg-scrim/25" onClick={() => setDrawer(false)} />
          <div className="relative h-full w-fit">
            <SuspendedRail user={user} expanded onToggle={() => setDrawer(false)} onNavigate={() => setDrawer(false)} mobile />
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 bg-background/90 px-2 backdrop-blur sm:px-4">
          <div className="md:hidden">
            <IconButton icon="menu" label="Open menu" onClick={() => setDrawer(true)} />
          </div>
          <Link href="/" className={cx("flex h-10 min-w-0 items-center", expanded && "md:hidden")}>
            <Wordmark size={20} />
          </Link>
          <div className="ml-auto flex items-center gap-1">
            <span className="mr-1 hidden h-7 items-center gap-1.5 rounded-full border border-salmon-light bg-salmon-tint/60 px-3 text-xs font-medium text-salmon-ink min-[360px]:inline-flex">
              <LogoMark size={12} />
              {ROLE_LABEL[user.role]}
            </span>
            <ThemeToggle />
            <Bell />
          </div>
        </header>
        <div className="scrollbar-thin flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

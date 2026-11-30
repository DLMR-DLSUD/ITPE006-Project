"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/components/api";
import { RequireRole } from "@/components/session";
import { Button, Card, cx, Empty, ErrorNote, Spinner, Tabs, timeAgo } from "@/components/ui";
import { splitLinks } from "@/lib/links";
import type { MailMessage, PublicUser } from "@/lib/types";

/** Mock mailbox (stands in for MailHog): password-reset links and notifications land here. */
function Mailbox({ user }: { user: PublicUser }) {
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [items, setItems] = useState<MailMessage[] | null>(null);
  const [selected, setSelected] = useState<MailMessage | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(
    () =>
      api<{ items: MailMessage[] }>(`/api/v1/mail?pageSize=50${scope === "all" ? "&scope=all" : ""}`).then(
        (r) => {
          setItems(r.items);
          setError("");
        },
        (e) => setError(e.message),
      ),
    [scope],
  );
  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 space-y-5 px-4 pb-10 pt-2 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-normal leading-tight tracking-tight sm:text-[32px]">Mailbox</h1>
          <p className="text-sm text-muted">Demo inbox for {scope === "all" ? "all users" : user.email}. Emails sent by AI-HAS (reset links, approvals) arrive here.</p>
        </div>
        <div className="flex gap-2">
          {user.role === "admin" && (
            <Tabs
              tabs={[
                { id: "mine", label: "My inbox" },
                { id: "all", label: "All mail" },
              ]}
              value={scope}
              onChange={setScope}
            />
          )}
          <Button size="sm" onClick={load}>
            ↻ Refresh
          </Button>
        </div>
      </div>
      {error && <ErrorNote error={error} onRetry={load} />}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card className="p-2">
          {!items ? (
            <div className="p-2">
              <Spinner />
            </div>
          ) : items.length === 0 ? (
            <Empty icon="📭" title="No email yet">
              Ask the assistant to reset your password to see one arrive.
            </Empty>
          ) : (
            <ul className="space-y-1">
              {items.map((m) => (
                <li key={m.id}>
                  <button
                    onClick={() => setSelected(m)}
                    className={cx("w-full rounded-2xl px-3 py-2 text-left transition hover:bg-surface-2", selected?.id === m.id && "bg-butter text-user-ink")}
                  >
                    <span className="flex justify-between gap-2 text-xs text-muted">
                      <span className="truncate">{scope === "all" ? m.to : "IT Service Desk"}</span>
                      <span className="shrink-0">{timeAgo(m.ts)}</span>
                    </span>
                    <span className="line-clamp-1 font-semibold">{m.subject}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          {selected ? (
            <article>
              <h2 className="text-lg font-medium">{selected.subject}</h2>
              <p className="mb-3 text-xs text-muted">
                From: it-servicedesk@demo.com · To: {selected.to} · {new Date(selected.ts).toLocaleString()}
              </p>
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                {splitLinks(selected.body).map((p, i) =>
                  p.href ? (
                    <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className="font-medium text-salmon-ink underline underline-offset-2 hover:no-underline">
                      {p.text}
                    </a>
                  ) : (
                    <span key={i}>{p.text}</span>
                  ),
                )}
              </p>
            </article>
          ) : (
            <Empty icon="✉️" title="Select an email" />
          )}
        </Card>
      </div>
    </main>
  );
}

export default function MailboxPage() {
  return <RequireRole>{(user) => <Mailbox user={user} />}</RequireRole>;
}

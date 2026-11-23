"use client";

import { Chat } from "@/components/chat";
import { useSession } from "@/components/session";

/** Compact chat for the embeddable floating widget (see public/widget.js). */
export default function WidgetPage() {
  const { user, loading } = useSession();
  if (loading) return <main className="grid h-dvh place-items-center text-sm text-muted">Loading…</main>;
  if (!user) {
    return (
      <main className="grid h-dvh place-items-center p-6 text-center">
        <div>
          <p className="text-3xl" aria-hidden>
            ✿
          </p>
          <p className="font-bold">IT Helpdesk</p>
          <p className="mb-3 text-sm text-muted">Sign in to chat with the assistant.</p>
          <a href="/login?next=/widget" target="_top" className="rounded-full bg-accent px-4 py-2 text-sm font-bold text-accent-ink">
            Sign in
          </a>
        </div>
      </main>
    );
  }
  return <Chat user={user} compact />;
}

"use client";

import { Chat } from "@/components/chat";
import { useSession } from "@/components/session";
import { LogoMark, Spinner } from "@/components/ui";

/** Compact chat for the embeddable floating widget (see public/widget.js). */
export default function WidgetPage() {
  const { user, loading } = useSession();
  if (loading)
    return (
      <main className="grid h-dvh place-items-center">
        <Spinner />
      </main>
    );
  if (!user) {
    return (
      <main className="ai-glow grid h-dvh place-items-center p-6 text-center">
        <div className="flex flex-col items-center">
          <LogoMark size={32} />
          <p className="mt-3 text-lg font-medium">AI-HAS IT</p>
          <p className="mb-4 text-sm text-muted">Sign in to chat with the IT assistant.</p>
          <a href="/login?next=/widget" target="_top" className="inline-flex h-10 items-center rounded-full bg-salmon px-5 text-sm font-medium text-accent-ink shadow-soft">
            Sign in
          </a>
        </div>
      </main>
    );
  }
  return <Chat user={user} compact />;
}

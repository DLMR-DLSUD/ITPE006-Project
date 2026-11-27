"use client";

import { Suspense, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Chat } from "@/components/chat";
import { RequireRole } from "@/components/session";

function ChatRoute() {
  const router = useRouter();
  const params = useSearchParams();
  const c = params.get("c");
  const onChange = useCallback((id: string | null) => router.replace(id ? `/?c=${id}` : "/", { scroll: false }), [router]);
  return <RequireRole>{(user) => <Chat user={user} conversationId={c} onConversationChange={onChange} />}</RequireRole>;
}

export default function ChatPage() {
  return (
    <Suspense fallback={<div className="flex-1" />}>
      <ChatRoute />
    </Suspense>
  );
}

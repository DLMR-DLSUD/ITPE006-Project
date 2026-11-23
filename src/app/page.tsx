"use client";

import { Chat } from "@/components/chat";
import { RequireRole } from "@/components/session";

export default function ChatPage() {
  return <RequireRole>{(user) => <Chat user={user} />}</RequireRole>;
}

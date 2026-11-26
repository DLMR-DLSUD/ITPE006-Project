"use client";

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { RequireRole } from "@/components/session";
import { Tabs, type IconName } from "@/components/ui";
import { AnalyticsTab } from "@/components/admin/analytics";
import { KnowledgeTab } from "@/components/admin/kb";
import { UsersTab } from "@/components/admin/users";
import { WebhooksTab } from "@/components/admin/webhooks";
import { SettingsTab } from "@/components/admin/settings";
import { LogsTab } from "@/components/admin/logs";
import type { PublicUser } from "@/lib/types";

const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: "analytics", label: "Dashboard", icon: "chart" },
  { id: "kb", label: "Knowledge base", icon: "book" },
  { id: "users", label: "Users", icon: "users" },
  { id: "webhooks", label: "Webhooks", icon: "link" },
  { id: "settings", label: "Settings", icon: "settings" },
  { id: "logs", label: "Logs", icon: "list" },
];
type Tab = "analytics" | "kb" | "users" | "webhooks" | "settings" | "logs";

function Admin({ user }: { user: PublicUser }) {
  const router = useRouter();
  const params = useSearchParams();
  const raw = params.get("tab");
  const tab: Tab = TABS.some((t) => t.id === raw) ? (raw as Tab) : "analytics";

  return (
    <main className="mx-auto w-full max-w-[1280px] flex-1 space-y-6 px-4 pb-10 pt-2 sm:px-6">
      <Tabs tabs={TABS} value={tab} onChange={(t) => router.replace(t === "analytics" ? "/admin" : `/admin?tab=${t}`, { scroll: false })} />
      {tab === "analytics" && <AnalyticsTab />}
      {tab === "kb" && <KnowledgeTab />}
      {tab === "users" && <UsersTab me={user} />}
      {tab === "webhooks" && <WebhooksTab />}
      {tab === "settings" && <SettingsTab />}
      {tab === "logs" && <LogsTab />}
    </main>
  );
}

export default function AdminPage() {
  return (
    <Suspense fallback={<div className="flex-1" />}>
      <RequireRole roles={["admin"]}>{(user) => <Admin user={user} />}</RequireRole>
    </Suspense>
  );
}

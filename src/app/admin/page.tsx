"use client";

import { useState } from "react";
import { RequireRole } from "@/components/session";
import { Tabs } from "@/components/ui";
import { AnalyticsTab } from "@/components/admin/analytics";
import { KnowledgeTab } from "@/components/admin/kb";
import { UsersTab } from "@/components/admin/users";
import { WebhooksTab } from "@/components/admin/webhooks";
import { SettingsTab } from "@/components/admin/settings";
import { LogsTab } from "@/components/admin/logs";
import type { PublicUser } from "@/lib/types";

type Tab = "analytics" | "kb" | "users" | "webhooks" | "settings" | "logs";

function Admin({ user }: { user: PublicUser }) {
  const [tab, setTab] = useState<Tab>("analytics");
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 space-y-4 px-4 py-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="section-label mb-1 text-[10px] text-faint">Control room / governance</p>
          <h1 className="text-2xl font-black tracking-tight">Admin console</h1>
          <p className="text-sm text-muted">Analytics &amp; LLM observability, knowledge base, users, automations and guardrails.</p>
        </div>
      </div>
      <Tabs
        tabs={[
          { id: "analytics", label: "📊 Analytics" },
          { id: "kb", label: "📚 Knowledge base" },
          { id: "users", label: "👥 Users" },
          { id: "webhooks", label: "🔗 Webhooks" },
          { id: "settings", label: "⚙️ Settings" },
          { id: "logs", label: "📜 Logs" },
        ]}
        value={tab}
        onChange={setTab}
      />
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
  return <RequireRole roles={["admin"]}>{(user) => <Admin user={user} />}</RequireRole>;
}

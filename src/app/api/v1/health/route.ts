import { read, syncStore } from "@/lib/store";
import { mongoEnabled } from "@/lib/mongo";
import { loadChunks } from "@/lib/kb";
import { jira } from "@/lib/integrations";
import { llmLabel, provider } from "@/lib/llm";

/** Liveness/readiness: store readable, KB indexed. */
export async function GET(req: Request) {
  void req.url; // request-time (not prerendered)
  try {
    await syncStore();
    const users = read((db) => Object.keys(db.users).length);
    const chunks = loadChunks().length;
    return Response.json({
      status: chunks > 0 ? "ok" : "degraded",
      checks: { store: mongoEnabled() ? "mongodb" : "file", users, kbChunks: chunks, llm: provider() ?? "local", model: llmLabel(), jira: jira.mode() },
      time: new Date().toISOString(),
    });
  } catch (err) {
    return Response.json({ status: "error", error: (err as Error).message }, { status: 503 });
  }
}

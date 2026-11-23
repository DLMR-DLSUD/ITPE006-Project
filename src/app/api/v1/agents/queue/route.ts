import { handler, requireRole } from "@/lib/auth";
import { agentQueue } from "@/lib/conversations";

/** Escalation queue: waiting conversations + the agent's active ones, sorted by priority/age with SLA due times. */
export const GET = handler(async (req) => {
  const agent = requireRole(req, "agent", "admin");
  return Response.json({ items: agentQueue(agent), serverTime: new Date().toISOString() });
});

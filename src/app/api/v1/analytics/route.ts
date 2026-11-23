import { handler, requireRole } from "@/lib/auth";
import { dateRange } from "@/lib/http";
import { getAnalytics } from "@/lib/metrics";

/** GET /api/v1/analytics?from=YYYY-MM-DD&to=YYYY-MM-DD – admin dashboard data. */
export const GET = handler(async (req) => {
  requireRole(req, "admin");
  const { from, to } = dateRange(req, 14);
  return Response.json(getAnalytics(from, to));
});

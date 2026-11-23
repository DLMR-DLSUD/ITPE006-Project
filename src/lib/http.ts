import { HttpError } from "./auth";

export function paginate<T>(items: T[], req: Request) {
  const sp = new URL(req.url).searchParams;
  const page = Math.max(1, Number(sp.get("page") ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(sp.get("pageSize") ?? 20) || 20));
  return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize };
}

export const q = (req: Request, key: string) => new URL(req.url).searchParams.get(key) ?? "";

export function str(v: unknown, field: string, { max = 2000, required = true } = {}): string {
  if (typeof v !== "string" || (required && !v.trim())) throw new HttpError(422, "validation_error", `${field} is required.`, { field });
  return v.trim().slice(0, max);
}

export function oneOf<T extends string>(v: unknown, allowed: readonly T[], field: string): T {
  if (typeof v !== "string" || !allowed.includes(v as T)) {
    throw new HttpError(422, "validation_error", `${field} must be one of: ${allowed.join(", ")}.`, { field, allowed });
  }
  return v as T;
}

/** Date range from ?from=&to= (ISO dates); defaults to the last `days` days. */
export function dateRange(req: Request, days = 14) {
  const to = q(req, "to") ? new Date(`${q(req, "to")}T23:59:59.999Z`) : new Date();
  const from = q(req, "from") ? new Date(`${q(req, "from")}T00:00:00.000Z`) : new Date(to.getTime() - (days - 1) * 86400000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw new HttpError(422, "validation_error", "Invalid date range.");
  from.setUTCHours(0, 0, 0, 0);
  return { from: from.toISOString(), to: to.toISOString() };
}

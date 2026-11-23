import { handler, requireRole } from "@/lib/auth";
import { publicUser } from "@/lib/store";

export const GET = handler(async (req) => Response.json({ user: publicUser(requireRole(req)) }));

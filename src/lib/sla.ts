import type { Priority } from "./types";

/** Target first-response time per priority, in minutes. Client-safe (no server imports). */
export const SLA_MINUTES: Record<Priority, number> = { P1: 15, P2: 60, P3: 240, P4: 480 };

// One word on how Mini is doing right now, for the status pill in the Diagnostics header. Words, not only colour.
import type { MetricsSnapshot } from "./types";

/** Busy past these: most of one core, a response delay a person would notice, or half the computer's memory. */
export const BUSY_CPU = 80;
export const BUSY_LAG_MS = 100;
export const BUSY_MEMORY_SHARE = 0.5;

export interface LoadStatus { busy: boolean; label: string; why: string }

export function loadStatus(s: Pick<MetricsSnapshot, "totals" | "health" | "host">): LoadStatus {
  const reasons: string[] = [];
  if (s.totals.cpu >= BUSY_CPU) reasons.push("the processor is working hard");
  if (s.health.eventLoopLagMs >= BUSY_LAG_MS) reasons.push("Mini is slow to respond");
  if (s.host.totalMemoryBytes > 0 && s.totals.rssBytes / s.host.totalMemoryBytes >= BUSY_MEMORY_SHARE) reasons.push("Mini uses much of this computer's memory");
  if (!reasons.length) return { busy: false, label: "Running smoothly", why: "Processor, memory and response delay are all in a normal range." };
  const why = reasons.join(", and ");
  return { busy: true, label: "Busy", why: `${why[0]!.toUpperCase()}${why.slice(1)}.` };
}

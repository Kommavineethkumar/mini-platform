// SLA countdown for agent requests waiting on an admin.
import { plural } from "./util";

export type SlaLevel = "ok" | "warn" | "overdue";
export interface Sla { level: SlaLevel; remainingMs: number; label: string }

const MIN = 60_000;

export function formatDuration(ms: number): string {
  const a = Math.abs(ms);
  if (a < MIN) return "under 1 min";
  const m = Math.floor(a / MIN);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

/** Countdown to `expiresAt`. Warns in the last 20 % of the window (at least 5 min), then counts overdue time. */
export function slaCountdown(createdAt: number, expiresAt: number, now: number = Date.now()): Sla {
  const remainingMs = expiresAt - now;
  if (remainingMs <= 0) return { level: "overdue", remainingMs, label: `Overdue ${formatDuration(remainingMs)}` };
  const window = Math.max(1, expiresAt - createdAt);
  const warnAt = Math.max(5 * MIN, window * 0.2);
  const level: SlaLevel = remainingMs <= warnAt ? "warn" : "ok";
  return { level, remainingMs, label: `${formatDuration(remainingMs)} left` };
}

/** How long something has waited, for a row: "Waiting 35 minutes", "Waiting 3 days". Nothing when nobody recorded since when. */
export function waitingWords(since: number | null | undefined, now: number = Date.now()): string {
  if (!since) return "";
  const m = Math.floor(Math.max(0, now - since) / MIN), h = Math.floor(m / 60);
  return m < 1 ? "Just asked" : `Waiting ${m < 60 ? plural(m, "minute") : h < 24 ? plural(h, "hour") : plural(Math.floor(h / 24), "day")}`;
}

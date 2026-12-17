import type { Row } from "./core";

const HOUR_MS = 3600000;
const pad = (n: number) => String(n).padStart(2, "0");
/** A local calendar day as YYYY-MM-DD. */
export const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** When a planned hour starts, in ms, or null when its date or start time is missing or unreadable. */
export function hourStart(h: Row): number | null {
  if (typeof h.date !== "string" || typeof h.startTime !== "string") return null;
  const at = new Date(`${h.date}T${h.startTime}:00`).getTime();
  return Number.isFinite(at) ? at : null;
}

export interface LiveHour { hour: Row; elapsed: number; remaining: number }

/** The planned hour running right now, with whole minutes gone and left; the latest start wins. */
export function currentHour(hours: Row[], now: number): LiveHour | null {
  let best: { hour: Row; start: number } | null = null;
  for (const hour of hours) {
    if (hour.status !== "planned") continue;
    const start = hourStart(hour);
    if (start === null || now < start || now >= start + HOUR_MS) continue;
    if (!best || start > best.start) best = { hour, start };
  }
  if (!best) return null;
  const elapsed = Math.min(60, Math.floor((now - best.start) / 60000));
  return { hour: best.hour, elapsed, remaining: 60 - elapsed };
}

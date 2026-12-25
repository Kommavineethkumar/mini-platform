// When the person was last here, in words, and the record of it that the greeting keeps. Small: it is in the first load.

/** "since Friday", in the reader's own days. */
export function sinceWords(at: number, now: number): string {
  const d = new Date(at), n = new Date(now), day = (back: number) => new Date(n.getFullYear(), n.getMonth(), n.getDate() - back);
  if (d >= day(0)) return `since ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
  if (d >= day(1)) return "since yesterday";
  return `since ${d >= day(6) ? d.toLocaleDateString(undefined, { weekday: "long" }) : d.toLocaleDateString(undefined, { day: "numeric", month: "long", ...(d.getFullYear() === n.getFullYear() ? {} : { year: "numeric" }) })}`;
}

/** In `storage.kv` (per workspace), on this device. */
export const VISIT_KEY = "dashboard.visit.v1";
/** `on`: when the Dashboard was last on screen. `past`: the last time before that day, so "since Friday" stays right all day. */
export interface Visit { v: 1; on: number; past?: number }

/** The Dashboard is on screen at `now`. */
export function visited(kept: unknown, now: number): Visit {
  const midnight = new Date(now).setHours(0, 0, 0, 0), k = (typeof kept === "object" && kept !== null ? kept : {}) as Partial<Visit>;
  // A time that is still to come was a wrong clock's.
  const before = (t: unknown): t is number => typeof t === "number" && Number.isFinite(t) && t > 0 && t < midnight;
  const past = k.v !== 1 ? undefined : before(k.on) ? k.on : before(k.past) ? k.past : undefined;
  return { v: 1, on: now, ...(past === undefined ? {} : { past }) };
}
export const askWhatChanged = (past: number | undefined, now: number): string => `Summarise what changed ${past === undefined ? "since yesterday" : sinceWords(past, now)}`;

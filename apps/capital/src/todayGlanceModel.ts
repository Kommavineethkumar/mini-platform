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

/** Where "now" falls among a day's hours in time order: the first one still to come, or null when none has passed or none is left. */
export function nowIndex(hours: readonly Row[], now: number): number | null {
  const at = hours.findIndex(h => (hourStart(h) ?? 0) > now);
  return at > 0 ? at : null;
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

export interface QuickIntention { intention: string; category: string }

/** The person's most-used intentions, ties going to the most recent, each with the category it last had. */
export function topIntentions(hours: Row[], limit = 4): QuickIntention[] {
  const seen = new Map<string, QuickIntention & { count: number; last: string }>();
  for (const h of hours) {
    const intention = typeof h.intention === "string" ? h.intention.trim().replace(/\s+/g, " ") : "";
    if (!intention) continue;
    const key = intention.toLowerCase();
    const when = `${String(h.date ?? "")}T${String(h.startTime ?? "")}`;
    const category = typeof h.category === "string" ? h.category : "";
    const was = seen.get(key);
    if (!was) seen.set(key, { intention, category, count: 1, last: when });
    else {
      was.count++;
      if (when > was.last) Object.assign(was, { intention, category, last: when });
    }
  }
  return [...seen.values()]
    .sort((a, b) => b.count - a.count || (a.last < b.last ? 1 : a.last > b.last ? -1 : 0))
    .slice(0, limit)
    .map(({ intention, category }) => ({ intention, category }));
}

/** How many hours are planned on a day, and how many of them are closed out. */
export function daySoFar(hours: Row[], day: string): { planned: number; closed: number } {
  const on = hours.filter(h => h.date === day);
  return { planned: on.length, closed: on.filter(h => h.status === "completed").length };
}

/** A plain-text summary of one day: a heading, then one line per hour in start order (time, intention, category, closed or planned). */
export function daySummary(hours: Row[], day: string): string {
  const on = hours.filter(h => h.date === day)
    .sort((a, b) => String(a.startTime ?? "").localeCompare(String(b.startTime ?? "")));
  if (on.length === 0) return "";
  const lines = on.map(h => {
    const intention = typeof h.intention === "string" ? h.intention.trim().replace(/\s+/g, " ") : "";
    const category = typeof h.category === "string" && h.category ? ` (${h.category})` : "";
    return `${String(h.startTime ?? "")} ${intention || "Untitled"}${category} - ${h.status === "completed" ? "closed" : "planned"}`;
  });
  return [`Today, ${day}`, ...lines].join("\n");
}

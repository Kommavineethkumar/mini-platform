// Putting a conversation aside (Labs, with "Conversations as briefs"): done, or later on a chosen day. Pure: what brings it back
// and which moments are offered. Kept on this device for this person, one record per conversation (useAsides.ts).
import type { Address, ChatMessage, Message } from "@mini/types";
import { dayAt, dayLabel, type DayPoint } from "./brief";

export interface Aside {
  how: "done" | "later";
  /** The newest message when it was put aside: anything newer by someone else brings it back. */
  seq: number;
  at: number;
  /** `later`: when it comes back by itself. Without it, only a new message brings it back. */
  until?: number;
}

export function readAside(value: unknown): Aside | null {
  if (typeof value !== "object" || value === null) return null;
  const { how, seq, at, until } = value as Record<string, unknown>;
  if ((how !== "done" && how !== "later") || typeof seq !== "number" || typeof at !== "number") return null;
  return { how, seq, at, ...(typeof until === "number" ? { until } : {}) };
}

/** Whether it is still away, came back because its time is up, or came back because someone wrote. */
export type Place = "away" | "due" | "in";
export function placeOf(aside: Aside | undefined, head: number, recent: readonly ChatMessage[] | undefined, me: Address, now: number): Place {
  if (!aside) return "in";
  if (head > aside.seq) {
    const since = (recent ?? []).filter((m): m is Message => !m.pending && m.seq > aside.seq);
    // One's own words do not bring it back. When not all of what came since is known, it does: better seen twice than missed.
    if (since.length < head - aside.seq || since.some((m) => m.from !== me)) return "in";
  }
  return aside.until !== undefined && now >= aside.until ? "due" : "away";
}

export interface Moment { id: string; label: string; sub?: string; until?: number }
const MORNING = 9, EVENING = 18;
const onDay = (now: number, days: number, hour: number): number => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, hour).getTime(); };

/**
 * When it can come back: the days the conversation itself names come first, since those are why it waits; then the usual ones,
 * each day once; then "when they write back".
 */
export function momentsOf(now: number, days: readonly DayPoint[], locale?: string): Moment[] {
  const today = dayAt(now), out: Moment[] = [], taken = new Set<string>();
  const time = (at: number) => new Date(at).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  const add = (m: Moment & { until: number }) => { const day = dayAt(m.until); if (!taken.has(day)) { taken.add(day); out.push(m); } };
  for (const d of days.filter((x) => x.day > today).slice(0, 2)) {
    const [y, m, n] = d.day.split("-").map(Number);
    add({ id: `day:${d.day}`, label: dayLabel(d.day, today), sub: d.line.text, until: new Date(y ?? 0, (m ?? 1) - 1, n ?? 1, MORNING).getTime() });
  }
  if (new Date(now).getHours() < EVENING - 1) add({ id: "evening", label: "This evening", sub: time(onDay(now, 0, EVENING)), until: onDay(now, 0, EVENING) });
  add({ id: "tomorrow", label: "Tomorrow", sub: time(onDay(now, 1, MORNING)), until: onDay(now, 1, MORNING) });
  const monday = (8 - new Date(now).getDay()) % 7 || 7;
  add({ id: "monday", label: "Monday", sub: dayLabel(dayAt(onDay(now, monday, MORNING)), today), until: onDay(now, monday, MORNING) });
  out.push({ id: "reply", label: "When they write back" });
  return out;
}

/** "Tomorrow", "Mon, Dec 28", or the hour when it is today; "When they write back" with no day. */
export function backWords(aside: Aside, now: number): string {
  if (aside.how === "done") return "Done";
  if (aside.until === undefined) return "When they write back";
  const day = dayAt(aside.until), today = dayAt(now);
  return day === today ? `Today, ${new Date(aside.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : dayLabel(day, today);
}

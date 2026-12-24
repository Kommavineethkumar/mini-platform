// Bring a note back later (labs): the day a note waits for, which notes are back today, and how a day is said. Pure logic over
// local days written as YYYY-MM-DD: a day is a day where the person is, never 24 hours, so a clock change or a time zone moves nothing.
import type { NoteView } from "../core";

/** One key per note, so two windows, or the Agent emptying Trash, never write over each other's notes. worker.ts drops it with its note. */
export const BACK_PREFIX = "back:";
export const backKey = (noteId: string): string => BACK_PREFIX + noteId;
/** A shared note's day, for one person in one team space. It stays on this device: the team never sees it. */
export const teamPrefix = (scopeKey: string, self: string): string => `backteam:${encodeURIComponent(scopeKey)}:${encodeURIComponent(self)}:`;

export const WHY_MOST = 120;

/** What is kept: the note, the day it comes back, a few words on why, and when that was said (which makes each write its own). */
export interface Back { id: string; day: string; why?: string; setAt: number }

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n: number) => String(n).padStart(2, "0");
export const dayOf = (d: Date): string => `${String(d.getFullYear()).padStart(4, "0")}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Noon of a day, so a clock change never moves it to the day before. */
export const dateOf = (day: string): Date => { const [y, m, d] = day.split("-").map(Number); return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1, 12); };
export const addDays = (day: string, n: number): string => { const d = dateOf(day); d.setDate(d.getDate() + n); return dayOf(d); };
export const daysBetween = (a: string, b: string): number => Math.round((dateOf(b).getTime() - dateOf(a).getTime()) / 86_400_000);
/** That day, when the calendar has it (not 31 February). */
export function realDay(y: number, m: number, d: number): string | null {
  const at = new Date(y, m - 1, d, 12);
  return y >= 1000 && y <= 9999 && at.getFullYear() === y && at.getMonth() === m - 1 && at.getDate() === d ? dayOf(at) : null;
}
/** The same day `n` months on, or that month's last day when it is shorter: 31 January and one month is 28 February. */
export function addMonths(day: string, n: number): string {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  const last = new Date(y, m + n, 0, 12);
  return dayOf(new Date(last.getFullYear(), last.getMonth(), Math.min(d, last.getDate()), 12));
}
/** The next day that is `weekday` (0 is Sunday), never today itself. */
export const nextWeekday = (today: string, weekday: number): string => addDays(today, ((weekday - dateOf(today).getDay() + 7) % 7) || 7);
/** Milliseconds until the day may be another one. */
export const untilTomorrow = (now: Date): number => new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime();

/** Words kept on one line, as short as a reason is. Cut by whole characters, so an accent or an emoji is never cut in two. */
export const cleanWhy = (why: string): string => Array.from(why.replace(/\s+/g, " ").trim()).slice(0, WHY_MOST).join("").trim();

/** What storage holds, made safe; null for anything that does not say a note and a real day. */
export function backOf(v: unknown): Back | null {
  if (!v || typeof v !== "object") return null;
  const { id, day, why, setAt } = v as Record<string, unknown>;
  if (typeof id !== "string" || !id || typeof day !== "string" || !DAY.test(day) || dayOf(dateOf(day)) !== day) return null;
  const words = typeof why === "string" ? cleanWhy(why) : "";
  return { id, day, setAt: typeof setAt === "number" ? setAt : 0, ...(words ? { why: words } : {}) };
}

export type QuickId = "tomorrow" | "weekday" | "week" | "month";
export interface QuickDay { id: QuickId; label: string; day: string }
/** Monday is the next one; on a Sunday or a Monday that day is already named by another choice, so Friday stands there. */
export function quickDays(today: string, locale?: string): QuickDay[] {
  const now = dateOf(today).getDay(), day = nextWeekday(today, now < 2 ? 5 : 1);
  return [
    { id: "tomorrow", label: "Tomorrow", day: addDays(today, 1) },
    { id: "weekday", label: dateOf(day).toLocaleDateString(locale, { weekday: "long" }), day },
    { id: "week", label: "In a week", day: addDays(today, 7) },
    { id: "month", label: "In a month", day: addMonths(today, 1) },
  ];
}

const far = (day: string, today: string) => Math.abs(daysBetween(today, day)) >= 300 && day.slice(0, 4) !== today.slice(0, 4);
/** Monday 4 January, with the year when it is far off. */
export const longDay = (day: string, today: string, locale?: string): string =>
  dateOf(day).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", ...(far(day, today) ? { year: "numeric" } : {}) });
/** Mon 4 Jan, for a row or a tile. */
export const shortDay = (day: string, today: string, locale?: string): string =>
  dateOf(day).toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short", ...(far(day, today) ? { year: "numeric" } : {}) });
/** 4 Jan, where there is room for no more, or its weekday is said already. */
export const dayMonth = (day: string, today: string, locale?: string): string =>
  dateOf(day).toLocaleDateString(locale, { day: "numeric", month: "short", ...(far(day, today) ? { year: "numeric" } : {}) });
/** The date beside a near choice: "Monday" needs no "Mon" after it. */
export const quickDate = (q: QuickDay, today: string, locale?: string): string => (q.id === "weekday" ? dayMonth : shortDay)(q.day, today, locale);
/** In a sentence, after "Back": "tomorrow", "on Monday 4 January". */
export const onDay = (day: string, today: string, locale?: string): string =>
  day === addDays(today, 1) ? "tomorrow" : `on ${longDay(day, today, locale)}`;
/** How far off, for the line under a typed day: "tomorrow", "in 8 days", "in 3 weeks". */
export function awayWords(day: string, today: string): string {
  const n = daysBetween(today, day);
  if (n === 1) return "tomorrow";
  if (n < 14 || (n < 28 && n % 7)) return `in ${n} days`;
  if (n < 70) return `in ${Math.round(n / 7)} weeks`;
  return n < 700 ? `in ${Math.round(n / 30.44)} months` : `in ${Math.round(n / 365.25)} years`;
}

/** The start of the quiet line over the open note; the why follows it after a colon. */
export function backLine(b: Pick<Back, "day">, today: string, locale?: string): string {
  return b.day > today ? `Back ${onDay(b.day, today, locale)}` : b.day === today ? "Back today" : `Back since ${daysBetween(b.day, today) === 1 ? "yesterday" : longDay(b.day, today, locale)}`;
}

/** Those whose day has come: today's first, then the ones left longest ago last, so an old one never stands before what matters today. */
export const backToday = (all: readonly Back[], today: string): Back[] =>
  all.filter((b) => b.day <= today).sort((a, b) => b.day.localeCompare(a.day) || b.setAt - a.setAt || a.id.localeCompare(b.id));
/** Those still to come, by day, soonest first. */
export const comingBack = (all: readonly Back[], today: string): Back[] =>
  all.filter((b) => b.day > today).sort((a, b) => a.day.localeCompare(b.day) || a.setAt - b.setAt || a.id.localeCompare(b.id));

export interface Section { label: string; items: NoteView[]; color?: string }
/** The list under "Back today": a note stands once, and what is left has a name to stand under. */
export function below<T extends Section>(sections: readonly T[], above: ReadonlySet<string>): T[] {
  if (!above.size) return sections as T[];
  return sections.map((s) => ({ ...s, label: s.label || "Notes", items: s.items.filter((n) => !above.has(n.id)) })).filter((s) => s.items.length > 0);
}

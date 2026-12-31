// "Recently deleted": the events, and single dates of them, that this person deleted here, kept on this device for 30 days so that they
// can be put back. What somebody else deleted is not theirs to list. Pure; useDeleted.ts keeps them and DeletedDialog.tsx draws them.
import { fromDate } from "./laterDates";
import { oneOf } from "./oneDate";
import { MINUTE, addDays, dayFromKey, dayOn, daysBetween, eventProblem, expandEvents, indexOfDay, type ScheduleEvent } from "./model";

export const DELETED_DAYS = 30;
/** Past this many the ones deleted longest ago go. */
export const DELETED_MAX = 200;
export const deletedKey = (room: string, own: boolean): string => `schedule.deleted.v1/${own ? "me" : "all"}/${room}`;

export interface Row { id: string; value: ScheduleEvent }
export interface Deleted {
  key: string;
  /** When it was deleted. */
  at: number;
  /** All of an event, one date of a repeating one, or a date and every later one. */
  what: "event" | "day" | "later";
  /** For the last two: the date, `YYYY-MM-DD`. */
  day?: string;
  /** What went: more than one for an event on several weekdays. For one date it is that date as an event by itself. */
  rows: Row[];
}

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
/** What is stored, checked, without what is older than 30 days; the newest first. */
export function readDeleted(x: unknown, now: number): Deleted[] {
  const r = rec(x), since = addDays(now, -DELETED_DAYS);
  if (r?.v !== 1 || !Array.isArray(r.deleted)) return [];
  return r.deleted.flatMap((d): Deleted[] => {
    const o = rec(d), rows = Array.isArray(o?.rows) ? o.rows.filter((w): w is Row => { const v = rec(w); return typeof v?.id === "string" && eventProblem(v.value) === null; }) : [];
    if (!o || rows.length === 0 || typeof o.key !== "string" || typeof o.at !== "number" || !(o.at >= since) || (o.what !== "event" && o.what !== "day" && o.what !== "later")) return [];
    if (o.what !== "event" && (typeof o.day !== "string" || dayFromKey(o.day) === null)) return [];
    return [{ key: o.key, at: o.at, what: o.what, ...(typeof o.day === "string" ? { day: o.day } : {}), rows }];
  }).sort((a, b) => b.at - a.at).slice(0, DELETED_MAX);
}
export const writeDeleted = (list: readonly Deleted[]): unknown => ({ v: 1, deleted: list });

/** What goes when `rows` are deleted: all of them, one date, or from a date on. Null when nothing does. */
export function whatGoes(rows: readonly Row[], what: Deleted["what"], day: string, o: { key: string; at: number }): Deleted | null {
  if (what === "event") return { ...o, what, rows: [...rows] };
  const at = dayFromKey(day);
  if (at === null) return null;
  const left = rows.flatMap(({ id, value }): Row[] => {
    const range = { start: addDays(at, -1), end: what === "day" ? addDays(at, 2) : addDays(at, 366 * 5) };
    const gone = expandEvents([{ id, value, private: false, readOnly: false }], range).filter((x) => (what === "day" ? x.day === day : x.day >= day)).sort((a, b) => a.value.start - b.value.start);
    if (what === "day") return gone.slice(0, 1).map((x) => ({ id, value: oneOf(value, x.value) }));
    // A monthly event on the 31st cannot start again in a month without one: its dates until there are kept one by one.
    const next = gone.findIndex((x) => fromDate(value, x.value) !== null), on = gone[next], rest = on ? fromDate(value, on.value) : null;
    return [...(rest ? gone.slice(0, next) : gone).map((x) => ({ id, value: oneOf(value, x.value) })), ...(rest ? [{ id, value: rest }] : [])];
  });
  return left.length ? { ...o, what, day, rows: left } : null;
}

/** Whether it is on the schedule again, by an Undo or by somebody else: then there is nothing to put back. */
export function isBack(d: Deleted, get: (id: string) => ScheduleEvent | undefined): boolean {
  return d.rows.some(({ id, value }) => {
    const now = get(id);
    if (!now) return false;
    if (d.what === "event") return true;
    return indexOfDay(now, dayOn(now, value.start)) !== null && !(now.skipped ?? []).includes(d.day ?? "") && expandEvents([{ id, value: now, private: false, readOnly: false }], { start: value.start, end: value.start + MINUTE }).length > 0;
  });
}

/** What puts it back: rows to write, each with the version it may write over (0: none is there). `newId` for what cannot have its old id. */
export function backTo(d: Deleted, get: (id: string) => { value: ScheduleEvent; seq: number } | undefined, newId: () => string): { id: string; value: ScheduleEvent; ifSeq: number }[] {
  return d.rows.map(({ id, value }) => {
    const now = get(id);
    if (d.what === "day" && now?.value.skipped?.includes(d.day ?? "")) {
      const { skipped, ...rest } = now.value, left = skipped.filter((x) => x !== d.day);
      return { id, value: { ...rest, ...(left.length ? { skipped: left } : {}) }, ifSeq: now.seq };
    }
    // An event keeps its id, and with it the answers and the points that were on it.
    return d.what === "event" && !now ? { id, value, ifSeq: 0 } : { id: newId(), value, ifSeq: 0 };
  });
}

export const daysLeft = (d: Deleted, now: number): number => Math.max(1, DELETED_DAYS - daysBetween(d.at, now));
export function agoSaid(at: number, now: number): string {
  const days = daysBetween(at, now), min = Math.floor((now - at) / MINUTE);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  return days <= 0 ? `${Math.floor(min / 60)} hr ago` : days === 1 ? "yesterday" : `${days} days ago`;
}

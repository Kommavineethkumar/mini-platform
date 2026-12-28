// Who has room, day by day: the days people are away and the time they are busy, as they share it with this team in Schedule,
// beside the tasks due. Pure: useRoomAhead.ts asks Schedule, and RoomDays.tsx draws it.
//
// Of Schedule's answer (`schedule.events.list.v1`) only names, days and times are read, never what an event is called. What only
// the reader can see, their Only me events, is left out too, so everyone's row is what the team is told.
//
// Who is away and who shares busy time comes with an id (`ids`). The people of an event are names only. So a name counts only while
// one person of the board is called that; two stretches away of one name that share a day are two people. In every other case
// nothing is said. Nor is a blank day a free one: it means that nothing is
// shared, so nothing here says "free", and nobody is ranked by it.
import { bare, daysUntil } from "./core";
import type { Person, Task } from "./core";
import { addDays, dayLabel, isDay, shortDay } from "./plan";
import { clockWords, lengthWords, minuteOf } from "./todayPicks";
import type { Span } from "./todayPicks";

export const EVENTS = "schedule.events.list.v1";
/** How far ahead it looks, today included. */
export const ROOM_DAYS = 14;
/** The most Schedule gives of each list in one answer. */
const MOST = 100;
/** The longest name Schedule gives; a longer one is cut there. */
const NAME_MAX = 64;
const DAY = 24 * 60;

export const daysAsked = (today: string): { from: string; to: string; limit: number; ids: true } => ({ from: today, to: addDays(today, ROOM_DAYS - 1), limit: MOST, ids: true });

/** Days away, both included. `cover`: who they said takes over, in Schedule's words for them. `coverId`: the same, while they are on this board. */
export interface AwaySpan { from: string; to: string; cover: string; coverId?: string }
export interface PersonAhead { away: AwaySpan[]; busy: ReadonlyMap<string, readonly Span[]> }
/** By user id. `until`: the first day whose meetings are not all known, when there were more than Schedule gives at once.
 *  `asOf`: the day this is from, when Schedule has not been open on this computer for a day or more. */
export interface Ahead { by: ReadonlyMap<string, PersonAhead>; until: string | null; asOf?: string }

const rec = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : {});
const rows = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.map(rec) : []);
const plain = (x: unknown): string => (typeof x === "string" ? x.replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, NAME_MAX).trim() : "");
const keyOf = (name: unknown): string => plain(name).normalize("NFKC").toLocaleLowerCase();
const names = (x: unknown): string[] => (Array.isArray(x) ? x.map(keyOf).filter(Boolean) : []);

/** Times that touch or overlap are one stretch. */
export function joined(spans: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.from - b.from || a.to - b.to)) {
    const last = out.at(-1);
    if (last && s.from <= last.to) last.to = Math.max(last.to, s.to); else out.push({ ...s });
  }
  return out;
}

/** Schedule keeps what a team shares on each computer, once it has been opened there. Before that it does not know, which is not "nothing shared". */
export const neverOpened = (answer: unknown): boolean => rec(answer).unopened === true;

/** What Schedule said, for the people of this board. Null when it could not say. */
export function readAhead(answer: unknown, people: readonly Pick<Person, "id" | "name">[], meId: string, today: string): Ahead | null {
  const a = rec(answer);
  if (!Array.isArray(a.events) || a.problem !== undefined || a.incomplete === true || neverOpened(a)) return null;
  const called = new Map<string, string | null>();
  for (const p of people) { const k = keyOf(p.name); if (k) called.set(k, called.has(k) && called.get(k) !== p.id ? null : p.id); }
  const board = new Map(people.map((p) => [bare(p.id), p] as const));
  /** By id where Schedule gave one: then a name decides nothing, also for somebody who is not on this board. */
  const whose = (id: unknown, name: unknown) => (typeof id === "string" && id ? board.get(bare(id))?.id : called.get(keyOf(name))) ?? null;
  const last = addDays(today, ROOM_DAYS - 1);

  const busy = new Map<string, Map<string, Span[]>>();
  const take = (id: string | null | undefined, start: unknown, end: unknown) => {
    if (!id) return;
    const days = busy.get(id) ?? new Map<string, Span[]>();
    for (let day = today; day <= last; day = addDays(day, 1)) {
      const from = minuteOf(start, day), to = minuteOf(end, day);
      // One that takes the whole day, like a holiday, names the day and does not fill it (as in Plan today).
      if (from === null || to === null || to <= from || to - from >= DAY) continue;
      days.set(day, [...(days.get(day) ?? []), { from, to }]);
    }
    if (days.size) busy.set(id, days);
  };
  const events = rows(a.events), others = rows(a.othersBusy);
  for (const e of events) {
    if (e.busy === true || e.private === true) continue;
    const not = new Set(names(rec(e.answers).cannot));
    for (const who of new Set([keyOf(e.host), ...names(e.people)])) if (who && !not.has(who)) take(called.get(who), e.start, e.end);
  }
  for (const b of others) take(whose(b.id, b.person), b.start, b.end);

  const away = new Map<string, AwaySpan[]>(), byName = new Map<string, AwaySpan[]>();
  for (const s of rows(a.away)) {
    const id = s.yours === true ? meId : whose(s.id, s.person);
    if (!id || typeof s.from !== "string" || typeof s.to !== "string" || !isDay(s.from) || !isDay(s.to) || s.to < s.from) continue;
    const coverId = whose(s.coverId, s.cover), span: AwaySpan = { from: s.from, to: s.to, cover: plain(coverId ? board.get(bare(coverId))?.name : "") || plain(s.cover), ...(coverId && coverId !== id ? { coverId } : {}) };
    away.set(id, [...(away.get(id) ?? []), span]);
    if (s.yours !== true && !s.id) byName.set(id, [...(byName.get(id) ?? []), span]);
  }

  // A list that was cut short is whole up to the day its last line starts on.
  const cut = [a.truncated === true || events.length >= MOST ? events : null, others.length >= MOST ? others : null]
    .flatMap((l) => (l ? [String(l.at(-1)?.start ?? "").slice(0, 10)] : [])).filter(isDay).sort()[0];
  const by = new Map<string, PersonAhead>();
  for (const id of new Set([...busy.keys(), ...away.keys()])) {
    const off = (away.get(id) ?? []).sort((x, y) => x.from.localeCompare(y.from));
    const named = (byName.get(id) ?? []).sort((x, y) => x.from.localeCompare(y.from)), two = named.some((s, i) => i > 0 && s.from <= (named[i - 1]?.to ?? ""));
    by.set(id, { away: two ? [] : off, busy: new Map([...(busy.get(id) ?? [])].map(([day, spans]) => [day, joined(spans)] as const)) });
  }
  const from = typeof a.asOf === "string" ? a.asOf.slice(0, 10) : "";
  return { by, until: cut ?? null, ...(isDay(from) && from < today ? { asOf: from } : {}) };
}

// ---------------------------------------------------------------- the days shown

const weekday = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();
export interface RoomDay { day: string; today: boolean; /** The first shown of a week. */ week: boolean }
/** Today and the weekdays of these two weeks, and a Saturday or Sunday only when something is on it. */
export function daysShown(today: string, tasks: readonly Pick<Task, "due">[], ahead: Ahead | null): RoomDay[] {
  const used = new Set<string>(tasks.flatMap((t) => (t.due ? [t.due] : [])));
  for (const p of ahead?.by.values() ?? []) for (const day of p.busy.keys()) used.add(day);
  const all = Array.from({ length: ROOM_DAYS }, (_, n) => addDays(today, n)).filter((day) => day === today || used.has(day) || (weekday(day) !== 0 && weekday(day) !== 6));
  return all.map((day, i) => ({ day, today: day === today, week: i > 0 && (weekday(day) || 7) < (weekday(all[i - 1] ?? day) || 7) }));
}

/** One person on one day. `unknown`: Schedule gave no meetings this far ahead. */
export interface RoomCell { away: AwaySpan | null; minutes: number; spans: readonly Span[]; due: Task[]; unknown: boolean }
export function cellOf(day: string, open: readonly Task[], id: string | null, ahead: Ahead | null): RoomCell {
  const who = id === null ? undefined : ahead?.by.get(id), spans = who?.busy.get(day) ?? [];
  return {
    away: who?.away.find((s) => s.from <= day && day <= s.to) ?? null, spans, minutes: spans.reduce((n, s) => n + s.to - s.from, 0),
    due: open.filter((t) => t.due === day), unknown: !!ahead?.until && day >= ahead.until,
  };
}

// ---------------------------------------------------------------- words

/** "45m", "3h", "2.5h": to the nearest half hour from an hour on. */
export function shortLength(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const half = Math.round(minutes / 30) / 2;
  return `${half}h`;
}
const long = (day: string): string => dayLabel(day, { weekday: "short", month: "short", day: "numeric" });
/** "Away today", "Away until Tue, Dec 29", "Away Dec 31 to Jan 4": the last day named is one they are still away. */
export function awayWords(s: AwaySpan, today: string): string {
  if (s.from <= today) return s.to <= today ? "Away today" : `Away through ${long(s.to)}`;
  return s.from === s.to ? `Away ${long(s.from)}` : `Away ${shortDay(s.from)} to ${shortDay(s.to)}`;
}
export const coverWords = (s: AwaySpan): string => (s.cover ? `${s.cover} covers` : "");
/** The next days away within reach, to say beside a name: "Away through Tue, Dec 29, Asha covers". */
export function awayLine(id: string, ahead: Ahead | null, today: string): string {
  const s = ahead?.by.get(id)?.away.find((x) => x.to >= today);
  return s ? [awayWords(s, today), coverWords(s)].filter(Boolean).join(", ") : "";
}
/** Somebody away on the day a task is due, or away now while it has no day: said where the task is handed over. */
export function awayWhenDue(id: string, due: string | null, ahead: Ahead | null, today: string): string {
  const days = ahead?.by.get(id)?.away ?? [], on = due && (daysUntil(due, today) ?? -1) >= 0 ? due : today;
  const s = days.find((x) => x.from <= on && on <= x.to);
  return s ? (on === today ? awayWords(s, today) : "Away when it is due") : awayLine(id, ahead, today);
}

/** The days away that a task falls in: on the day it is due, or today while it has none. */
const spanThen = (id: string, due: string | null, ahead: Ahead | null, today: string): AwaySpan | undefined => {
  const on = due && (daysUntil(due, today) ?? -1) >= 0 ? due : today;
  return ahead?.by.get(id)?.away.find((x) => x.from <= on && on <= x.to);
};
/** Whoever covers for them then, by user id. Nobody when that one is away as well. */
export function coverThen(id: string, due: string | null, ahead: Ahead | null, today: string): string | null {
  const to = spanThen(id, due, ahead, today)?.coverId;
  return to && !spanThen(to, due, ahead, today) ? to : null;
}
/** Away on the very day a task is due, or today while it has none, in full and with who covers. "" for anyone who is there. */
export function awayThen(id: string, due: string | null, ahead: Ahead | null, today: string): string {
  const s = spanThen(id, due, ahead, today);
  return s ? [awayWords(s, today), coverWords(s)].filter(Boolean).join(". ") : "";
}

const tasksDue = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"} due`;
export const busyTimes = (spans: readonly Span[], locale?: string): string => spans.map((s) => `${clockWords(s.from, locale)} to ${s.to >= DAY ? "midnight" : clockWords(s.to, locale)}`).join(", ");
/** The day an old answer is from: "Fri, Dec 18". */
export const asOfDay = (day: string): string => dayLabel(day, { weekday: "short", month: "short", day: "numeric" });
export const dayName = (day: string, today: string): string => `${dayLabel(day, { weekday: "long", month: "long", day: "numeric" })}${day === today ? ", today" : ""}`;
/** A cell in words, for a screen reader: "Thursday, December 24, today: busy 3 hr, 2 tasks due". */
export function cellWords(c: RoomCell, schedule: boolean): string {
  const said = [c.away ? ["away", coverWords(c.away)].filter(Boolean).join(", ") : "", c.minutes ? `busy ${lengthWords(c.minutes)}` : "", c.due.length ? tasksDue(c.due.length) : ""].filter(Boolean);
  if (c.unknown && !c.minutes) said.push("meetings not known this far ahead");
  return said.join(", ") || (schedule ? "nothing shared" : "nothing due");
}

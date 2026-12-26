// The reading log, the rules: how long the person read and which pages, by day and by PDF, and what they finished. It is kept a month to
// a key on this device, as page ranges and minutes, never words of a PDF. Pure: no DOM, no host, no clock of its own.
import { addDays, dayOfMonth, dayParts, daySerial, localDay, MONTHS, sayDate, weekdayOf } from "@mini/sdk/days";

/** What was read of one PDF on one day. `r` holds the pages as ranges, two numbers each: [1,4,9,9] is 1 to 4 and 9. */
export interface Row { p: string; t: string; n: number; ms: number; r: number[] }
export interface Done { p: string; t: string; n: number; at: number }
export interface Month { days: Record<string, Row[]>; done: Done[] }
export const EMPTY_MONTH: Month = { days: {}, done: [] };
/** Every month there is, by "2026-12". */
export type Log = ReadonlyMap<string, Month>;

export type GoalKind = "minutes" | "pages";
export interface Goal { kind: GoalKind; n: number }
export interface LogSettings { goal?: Goal; /** The person turned the log off. */ off?: true }

export const LOG_PREFIX = "mini.reader.log.v1:";
export const logPrefix = (workspace: string): string => `${LOG_PREFIX}${encodeURIComponent(workspace)}:`;
export const logSettingsKey = (workspace: string): string => `mini.reader.log.set.v1:${encodeURIComponent(workspace)}`;
/** Far more than anyone reads in a day; past it the ones read least go. */
const MAX_ROWS = 60, MAX_DONE = 200;

// ---------------------------------------------------------------- page ranges

/** Ranges put in order and joined where they touch. */
export function joined(ranges: readonly number[]): number[] {
  const pairs: [number, number][] = [];
  for (let i = 0; i + 1 < ranges.length; i += 2) pairs.push([ranges[i] as number, ranges[i + 1] as number]);
  pairs.sort((a, b) => a[0] - b[0]);
  const out: number[] = [];
  for (const [from, to] of pairs) {
    const end = out[out.length - 1];
    if (end !== undefined && from <= end + 1) out[out.length - 1] = Math.max(end, to);
    else out.push(from, to);
  }
  return out;
}
export const pagesIn = (ranges: readonly number[]): number => {
  let n = 0;
  for (let i = 0; i + 1 < ranges.length; i += 2) n += (ranges[i + 1] as number) - (ranges[i] as number) + 1;
  return n;
};

// ---------------------------------------------------------------- stored

const whole = (v: unknown, min: number): v is number => Number.isSafeInteger(v) && (v as number) >= min;
function readRow(raw: unknown): Row[] {
  const x = raw as Partial<Row> | null;
  if (!x || typeof x.p !== "string" || !x.p || !(typeof x.ms === "number" && x.ms >= 0 && x.ms <= 86_400_000)) return [];
  const r = Array.isArray(x.r) && x.r.length % 2 === 0 && x.r.every((n, i) => whole(n, 1) && (i % 2 === 0 || n >= (x.r?.[i - 1] ?? 1))) ? joined(x.r) : [];
  return [{ p: x.p, t: typeof x.t === "string" ? x.t.slice(0, 160) : "", n: whole(x.n, 1) ? x.n : 0, ms: x.ms, r }];
}
/** What was stored for a month, each row checked on its own. */
export function readMonth(raw: unknown): Month {
  const r = raw as { v?: unknown; days?: unknown; done?: unknown } | null | undefined;
  if (!r || typeof r !== "object" || r.v !== 1) return EMPTY_MONTH;
  const days: Record<string, Row[]> = {};
  for (const [day, rows] of Object.entries(r.days && typeof r.days === "object" ? r.days : {})) {
    if (!/^(0[1-9]|[12]\d|3[01])$/.test(day) || !Array.isArray(rows)) continue;
    const good = rows.flatMap(readRow);
    if (good.length) days[day] = good;
  }
  const done = (Array.isArray(r.done) ? r.done : []).flatMap((d: Partial<Done> | null): Done[] =>
    (d && typeof d.p === "string" && d.p && typeof d.at === "number" && Number.isFinite(d.at) ? [{ p: d.p, t: typeof d.t === "string" ? d.t.slice(0, 160) : "", n: whole(d.n, 1) ? d.n : 0, at: d.at }] : []));
  return { days, done };
}
export function readLogSettings(raw: unknown): LogSettings {
  const r = raw as { goal?: { kind?: unknown; n?: unknown }; off?: unknown } | null | undefined, goal = r?.goal;
  return { ...(goal && (goal.kind === "minutes" || goal.kind === "pages") && whole(goal.n, 1) ? { goal: { kind: goal.kind, n: Math.min(goal.n, GOAL_MOST) } } : {}), ...(r?.off === true ? { off: true as const } : {}) };
}
export const GOAL_MOST = 600;

/** One more stretch of reading on `day` ("2026-12-26"). */
export function withReading(m: Month, day: string, add: Row): Month {
  const at = day.slice(8), rows = m.days[at] ?? [], was = rows.find((x) => x.p === add.p);
  const row: Row = was ? { p: add.p, t: add.t || was.t, n: add.n || was.n, ms: Math.min(86_400_000, was.ms + add.ms), r: joined([...was.r, ...add.r]) } : { ...add, r: joined(add.r) };
  const next = was ? rows.map((x) => (x === was ? row : x)) : [...rows, row];
  return { ...m, days: { ...m.days, [at]: next.length > MAX_ROWS ? [...next].sort((a, b) => b.ms - a.ms).slice(0, MAX_ROWS) : next } };
}
export const withDone = (m: Month, done: Done): Month => ({ ...m, done: [done, ...m.done.filter((d) => !(d.p === done.p && localDay(d.at) === localDay(done.at)))].slice(0, MAX_DONE) });
export const withoutDone = (m: Month, path: string, at: number): Month => (m.done.some((d) => d.p === path && d.at === at) ? { ...m, done: m.done.filter((d) => !(d.p === path && d.at === at)) } : m);

// ---------------------------------------------------------------- what it comes to

/** Where a PDF is now that was at `path` when it was read: it may have been renamed since (home/home.ts). */
export type Resolve = (path: string) => string;
const same: Resolve = (p) => p;

export interface Read { path: string; title: string; pages: number; ms: number; /** Different pages read. */ read: number; r: number[]; /** The last day it was read, "2026-12-26". */ day: string }
export interface DayRead { day: string; ms: number; pages: number; docs: Read[] }

export function dayRead(log: Log, day: string, resolve: Resolve = same): DayRead {
  const by = new Map<string, Read>();
  for (const x of log.get(day.slice(0, 7))?.days[day.slice(8)] ?? []) {
    const path = resolve(x.p), was = by.get(path), r = joined([...(was?.r ?? []), ...x.r]);
    by.set(path, { path, title: x.t || was?.title || "", pages: x.n || was?.pages || 0, ms: (was?.ms ?? 0) + x.ms, r, read: pagesIn(r), day });
  }
  const docs = [...by.values()].sort((a, b) => b.ms - a.ms);
  return { day, docs, ms: docs.reduce((n, d) => n + d.ms, 0), pages: docs.reduce((n, d) => n + d.read, 0) };
}
/** The first day of the week `day` is in, for a week that starts on `first` (1 Monday to 7 Sunday). */
export const weekStart = (day: string, first: number): string => {
  // Day 0 of the count, 1 January 1970, was a Thursday (4).
  const weekday = ((((daySerial(day) + 3) % 7) + 7) % 7) + 1;
  return addDays(day, -((weekday - first + 7) % 7));
};
export const weekRead = (log: Log, start: string, resolve: Resolve = same): DayRead[] => Array.from({ length: 7 }, (_, i) => dayRead(log, addDays(start, i), resolve));

/** What was read of each PDF in all, the most time first. */
export function totals(log: Log, resolve: Resolve = same): Read[] {
  const by = new Map<string, Read>();
  for (const [month, m] of [...log].sort(([a], [b]) => (a < b ? -1 : 1))) for (const at of Object.keys(m.days).sort()) for (const d of dayRead(log, `${month}-${at}`, resolve).docs) {
    const was = by.get(d.path), r = joined([...(was?.r ?? []), ...d.r]);
    by.set(d.path, { ...d, title: d.title || was?.title || "", pages: d.pages || was?.pages || 0, ms: (was?.ms ?? 0) + d.ms, r, read: pagesIn(r) });
  }
  return [...by.values()].sort((a, b) => b.ms - a.ms);
}
/** What was finished, the latest first. */
export const finished = (log: Log, resolve: Resolve = same): Done[] => [...log.values()].flatMap((m) => m.done.map((d) => ({ ...d, p: resolve(d.p) }))).sort((a, b) => b.at - a.at);
/** The first day anything was read, or "" . */
export function firstDay(log: Log): string {
  const month = [...log].filter(([, m]) => Object.keys(m.days).length).map(([k]) => k).sort()[0];
  return month ? `${month}-${Object.keys(log.get(month)?.days ?? {}).sort()[0]}` : "";
}

/** Enough of a PDF was read for its last page to be its end, and not a look at how it ends. */
export const readEnough = (ranges: readonly number[], pages: number): boolean => pagesIn(ranges) * 2 >= pages;

export const goalDone = (goal: Goal, d: Pick<DayRead, "ms" | "pages">): number => (goal.kind === "minutes" ? Math.floor(d.ms / 60_000) : d.pages);

// ---------------------------------------------------------------- words

export const pagesWord = (n: number): string => `${n} ${n === 1 ? "page" : "pages"}`;
/** "Under a minute", "12 min", "1 h 5 min", "3 h". */
export function spentWords(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 1) return ms > 0 ? "Under a minute" : "0 min";
  const h = Math.floor(m / 60);
  return !h ? `${m} min` : m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}
/** The same for a screen reader. */
export function spokenTime(ms: number): string {
  const m = Math.round(ms / 60_000), h = Math.floor(m / 60), unit = (n: number, w: string) => `${n} ${n === 1 ? w : `${w}s`}`;
  return m < 1 ? "under a minute" : [h ? unit(h, "hour") : "", m % 60 ? unit(m % 60, "minute") : ""].filter(Boolean).join(" ");
}
export const goalWords = (g: Goal): string => (g.kind === "minutes" ? `${g.n} ${g.n === 1 ? "minute" : "minutes"}` : pagesWord(g.n));
const monthWord = (day: string): string => MONTHS[dayParts(day)[1] - 1] ?? "";
export const dayWords = (day: string, today = localDay(Date.now())): string =>
  (day === today ? "Today" : day === addDays(today, -1) ? "Yesterday" : `${weekdayOf(day)}, ${sayDate(dayOfMonth(day), monthWord(day), dayParts(day)[0] === dayParts(today)[0] ? undefined : dayParts(day)[0])}`);
/** "This week", "Last week", else its first and last day. */
export function weekWords(start: string, now: string): string {
  if (start === now) return "This week";
  if (start === addDays(now, -7)) return "Last week";
  const end = addDays(start, 6), short = (d: string) => sayDate(dayOfMonth(d), monthWord(d).slice(0, 3), dayParts(d)[0] === dayParts(now)[0] ? undefined : dayParts(d)[0]);
  return `${short(start)} to ${short(end)}`;
}
/** "December", with the year when it is another one: the heading over what was finished in it. */
export const monthWords = (day: string, today: string): string => (dayParts(day)[0] === dayParts(today)[0] ? monthWord(day) : `${monthWord(day)} ${dayParts(day)[0]}`);
export const dateWords = (at: number): string => { const day = localDay(at); return sayDate(dayOfMonth(day), monthWord(day).slice(0, 3)); };

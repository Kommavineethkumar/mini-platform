// Usual days and repeating hours: a day kept under a name and laid on other days, and one hour that comes back on chosen weekdays.
// Both end as plain hours of the plan, so closing, moving, the widgets and the history work as for any other. Pure: what fits
// where, which days an hour comes back on, and the words for it. Times are the clock's: 9:00 stays 9:00 when the clocks change.
import { categories, type Row, USUAL_CATEGORY } from "../core";
import { HOUR_MS, type DayEvent } from "../day/read";
import { spanWords } from "../day/around";
import { toMinutes } from "../dayTime";
import { addDays, clockWord, overlapsHour, plannedAt } from "../planTimes";
import { dayOf } from "../todayGlanceModel";

export const NAME_MAX = 60, WORDS_MAX = 200, OUTPUT_MAX = 500;
/** The most hours in one usual day, usual days, days laid at once, and hours one press may plan. */
export const HOURS_MOST = 16, DAYS_MOST = 40, LAY_MOST = 31, PLAN_MOST = 200;
/** How far ahead an hour can repeat. */
export const REPEAT_DAYS = 366;

/** One hour of a usual day. `id` is its own within that day. */
export interface UsualHour { id: string; startTime: string; intention: string; category: string; workMode: string; expectedOutput: string; /** The project its hours go in, when it has one. */ projectId?: string }
export type UsualDay = Row & { name: string; /** Where it stands in the list. */ place: number; hours: UsualHour[] };
/** The rule of a repeating hour. Its hours are on the plan, each with `repeatId` and `repeatDate`, the day the rule put it on. */
export type Repeat = Row & { intention: string; category: string; workMode: string; expectedOutput: string; startTime: string; /** 1 for Monday to 7 for Sunday. */ weekdays: number[]; from: string; until: string };

const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** One line of plain words. */
export const oneLine = (v: unknown, max: number): string => str(v).replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);
export const isDate = (v: unknown): v is string => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T12:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const MODES = ["human", "agent", "oversight"];

/** The project an hour is in, as something to put in another one like it; nothing when it is in none. */
export const inProject = (h?: Row | UsualHour | Record<string, unknown>): { projectId?: string } => { const id = str(h?.projectId).slice(0, 100); return id ? { projectId: id } : {}; };
/** One hour of a usual day as it can be kept, or null. A category or a mode Capital does not know becomes the common one. */
export function usualHour(v: unknown, id: string): UsualHour | null {
  const r = v && typeof v === "object" ? (v as Record<string, unknown>) : null, intention = oneLine(r?.intention, WORDS_MAX);
  if (!r || !intention || toMinutes(r.startTime) === null) return null;
  return {
    id: str(r.id).slice(0, 40) || id, startTime: str(r.startTime), intention,
    category: (categories as readonly string[]).includes(str(r.category)) ? str(r.category) : USUAL_CATEGORY,
    workMode: MODES.includes(str(r.workMode)) ? str(r.workMode) : "human", expectedOutput: str(r.expectedOutput).trim().slice(0, OUTPUT_MAX), ...inProject(r),
  };
}
/** Hours in clock order, each with an id of its own. */
export function usualHours(list: readonly unknown[]): UsualHour[] {
  const seen = new Set<string>();
  return list.flatMap((v, i) => {
    const h = usualHour(v, `h${i + 1}`);
    if (!h) return [];
    for (let n = 1; seen.has(h.id); n++) h.id = `h${i + 1}-${n}`;
    seen.add(h.id);
    return [h];
  }).sort((a, b) => a.startTime.localeCompare(b.startTime));
}
/** A stored usual day as the page can draw it; null for one that cannot be read. */
export function readDay(row: Row): UsualDay | null {
  const name = oneLine(row.name, NAME_MAX);
  return name && Array.isArray(row.hours) ? { ...row, name, place: typeof row.place === "number" ? row.place : 0, hours: usualHours(row.hours) } : null;
}
export const weekdaysOf = (v: unknown): number[] => (Array.isArray(v) ? [...new Set(v.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= 7))].sort() : []);
export function readRepeat(row: Row): Repeat | null {
  const h = usualHour(row, "h"), weekdays = weekdaysOf(row.weekdays);
  return h && weekdays.length && isDate(row.from) && isDate(row.until) ? ({ ...row, ...h, id: row.id, weekdays } as Repeat) : null;
}
export const inPlaces = (days: readonly UsualDay[]): UsualDay[] => [...days].sort((a, b) => a.place - b.place || str(a.createdAt).localeCompare(str(b.createdAt)));
export const sameName = (a: string, b: string): boolean => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
/** "Workday (copy)", "Workday (copy 2)": a name nobody has yet. */
export function copyName(name: string, days: readonly { name: string }[]): string {
  const base = name.replace(/ \(copy(?: \d+)?\)$/, "");
  for (let n = 1; ; n++) {
    const end = n === 1 ? " (copy)" : ` (copy ${n})`, next = `${base.slice(0, NAME_MAX - end.length).trimEnd()}${end}`;
    if (!days.some((d) => sameName(d.name, next))) return next;
  }
}

/** The planned and closed hours of a day as a usual day would keep them. */
export const hoursFrom = (hours: readonly Row[], date: string): UsualHour[] =>
  usualHours(hours.filter((h) => h.date === date).sort((a, b) => str(a.startTime).localeCompare(str(b.startTime))).map(({ id: _id, ...h }) => h)).slice(0, HOURS_MOST);

// ------------------------------------------------------------------ does it fit

/**
 * How an hour stands on a day: `free`; `there`, planned already; `clash` with something; `passed`; or `none`, when the clocks go
 * forward over that time, so the day does not have it.
 */
export type Fit = { kind: "free" } | { kind: "there" } | { kind: "passed" } | { kind: "none" } | { kind: "clash"; words: string; event: boolean };

/** When `time` is on `date`, in ms; null when that day has no such time. */
export function startOn(date: string, time: string): number | null {
  const min = toMinutes(time), d = new Date(`${date}T${time}:00`);
  return min !== null && Number.isFinite(d.getTime()) && d.getHours() * 60 + d.getMinutes() === min && dayOf(d) === date ? d.getTime() : null;
}

/** `hours` and `events` are what is there already. `mine`: hours that will make room themselves (the same repeat being changed). */
export function fitOf(h: { startTime: string; intention: string }, date: string, o: { hours: readonly Row[]; events?: readonly DayEvent[]; now: Date; mine?: (row: Row) => boolean }): Fit {
  const start = startOn(date, h.startTime);
  if (start === null) return { kind: "none" };
  const near = o.hours.filter((r) => (r.date === date || r.date === addDays(date, -1) || r.date === addDays(date, 1)) && !o.mine?.(r));
  if (near.some((r) => r.date === date && r.startTime === h.startTime && oneLine(r.intention, WORDS_MAX) === h.intention)) return { kind: "there" };
  // An hour of today that has begun: it can still be taken, for a day that is written down as it goes.
  if (start < Math.floor(o.now.getTime() / 60000) * 60000) return { kind: "passed" };
  const event = (o.events ?? []).find((e) => overlapsHour(start, e));
  if (event) {
    const at = (ts: number) => { const d = new Date(ts); return d.getHours() * 60 + d.getMinutes(); };
    return { kind: "clash", event: true, words: `${event.title || "Something on your schedule"}, ${spanWords(at(event.start), at(event.end))}` };
  }
  const own = plannedAt(near, start);
  return own ? { kind: "clash", event: false, words: `${oneLine(own.intention, 80) || "Another hour"}, ${clockWord(own.startTime)}` } : { kind: "free" };
}
/** Whether it is planned unless the person says otherwise. */
export const fits = (f: Fit): boolean => f.kind === "free";
/** Whether the person can choose it at all. */
export const canTake = (f: Fit): boolean => f.kind !== "there" && f.kind !== "none";
export function fitWords(f: Fit): string {
  if (f.kind === "clash") return f.words;
  return f.kind === "there" ? "Planned already" : f.kind === "passed" ? "That time has passed" : f.kind === "none" ? "The clocks go forward over this time" : "";
}

/** One hour of a usual day on one day, and how it stands there. */
export interface Laid { date: string; hour: UsualHour; fit: Fit }
export const layOn = (day: { hours: readonly UsualHour[] }, dates: readonly string[], o: Parameters<typeof fitOf>[2]): Laid[] =>
  dates.flatMap((date) => day.hours.map((hour) => ({ date, hour, fit: fitOf(hour, date, o) })));

// ------------------------------------------------------------------ which days

/** 1 for Monday to 7 for Sunday. */
export const weekdayOf = (date: string): number => new Date(`${date}T12:00:00`).getDay() || 7;
/** The days from `from` to `until`, both included, that fall on `weekdays`. */
export function repeatDates(from: string, until: string, weekdays: readonly number[]): string[] {
  const out: string[] = [];
  for (let date = from, n = 0; date <= until && n <= REPEAT_DAYS; date = addDays(date, 1), n++) if (weekdays.includes(weekdayOf(date))) out.push(date);
  return out;
}
/** The weekdays in the order a week has here. */
export const weekOrder = (first: number): number[] => Array.from({ length: 7 }, (_, i) => ((first - 1 + i) % 7) + 1);
// 2024-01-01 was a Monday.
export const weekdayName = (n: number, width: "short" | "long" = "short"): string => new Date(2024, 0, n, 12).toLocaleDateString(undefined, { weekday: width });
const and = (list: string[]): string => { try { return new Intl.ListFormat(undefined, { type: "conjunction" }).format(list); } catch { return list.join(", "); } };
/** "Every day", "Monday to Friday", "Mon, Wed, and Fri", "Every Tuesday". */
export function weekdaysWords(days: readonly number[], first = 1): string {
  const on = weekOrder(first).filter((n) => days.includes(n));
  if (on.length === 7) return "Every day";
  if (on.length === 5 && [1, 2, 3, 4, 5].every((n) => on.includes(n))) return `${weekdayName(1, "long")} to ${weekdayName(5, "long")}`;
  return on.length === 1 ? `Every ${weekdayName(on[0] ?? 1, "long")}` : and(on.map((n) => weekdayName(n)));
}

/** The hours of a repeat that are still to come, soonest first. */
export const stillToCome = (hours: readonly Row[], id: string, today: string): Row[] =>
  hours.filter((h) => h.repeatId === id && h.status === "planned" && str(h.date) >= today).sort((a, b) => `${str(a.date)}${str(a.startTime)}`.localeCompare(`${str(b.date)}${str(b.startTime)}`));
/** The day a repeat put this hour on; its own day for one from before that was kept. */
export const slotOf = (h: Row): string => str(h.repeatDate) || str(h.date);
/** Of a repeat's hours only the next one, so that a list of what is coming up is not one line many times. */
export function nextOfEach(rows: readonly Row[]): Row[] {
  const seen = new Set<unknown>();
  return rows.filter((h) => { if (!h.repeatId) return true; if (seen.has(h.repeatId)) return false; seen.add(h.repeatId); return true; });
}

export interface RepeatPatch { intention?: string; category?: string; workMode?: string; expectedOutput?: string; startTime?: string; weekdays?: number[]; until?: string }
export interface RepeatPlan { /** Days that get an hour. */ add: string[]; /** Hours that change, with what changes. */ change: { row: Row; patch: Partial<Row> }[]; /** Hours that go. */ drop: Row[]; /** Earlier hours still to come, which stay as they are. */ before: Row[] }
const FIELDS = ["intention", "category", "workMode", "expectedOutput", "startTime"] as const;

/**
 * What a change of a repeat from the day `from` on comes to. An hour the person changed by itself keeps that change, and a day
 * that was skipped stays skipped.
 */
export function planChange(rep: Repeat, hours: readonly Row[], from: string, patch: RepeatPatch, today: string): RepeatPlan {
  const weekdays = patch.weekdays ?? rep.weekdays, until = patch.until ?? rep.until;
  const mine = hours.filter((h) => h.repeatId === rep.id), open = mine.filter((h) => h.status === "planned");
  const later = open.filter((h) => slotOf(h) >= from), start = from > rep.from ? from : rep.from;
  const want = new Set(repeatDates(start, until, weekdays));
  // The very hour that was repeated stands on its own day, whatever weekdays were picked.
  const stays = (slot: string) => want.has(slot) || (slot === rep.from && slot <= until && !patch.weekdays);
  const had = new Set(repeatDates(rep.from, rep.until, rep.weekdays));
  const change = later.filter((h) => stays(slotOf(h))).flatMap((row) => {
    const next: Partial<Row> = {};
    for (const f of FIELDS) if (patch[f] !== undefined && patch[f] !== rep[f] && row[f] === rep[f]) next[f] = patch[f];
    return Object.keys(next).length ? [{ row, patch: next }] : [];
  });
  return {
    add: [...want].filter((d) => d >= today && !had.has(d) && !mine.some((h) => slotOf(h) === d)),
    change, drop: later.filter((h) => !stays(slotOf(h))), before: open.filter((h) => slotOf(h) < from && str(h.date) >= today),
  };
}

// ------------------------------------------------------------------ how a day looks

const DAY_MIN = 24 * 60;
/** The stretch a drawn day shows: 7 AM to 7 PM, wider for hours outside it. */
export function shapeSpan(hours: readonly { startTime: string }[]): { from: number; to: number } {
  const at = hours.map((h) => toMinutes(h.startTime) ?? 0);
  return { from: Math.min(7 * 60, ...at.map((m) => Math.floor(m / 60) * 60)), to: Math.min(DAY_MIN, Math.max(19 * 60, ...at.map((m) => Math.ceil((m + 60) / 60) * 60))) };
}
/** Which of the six colours a category has. */
export const colourOf = (category: unknown): number => Math.max(0, (categories as readonly string[]).indexOf(str(category)));
export const hoursWord = (n: number): string => `${n} ${n === 1 ? "hour" : "hours"}`;
/** "6 hours, 9:00 AM to 5:00 PM". */
export function dayWords(hours: readonly { startTime: string }[]): string {
  const first = hours[0], last = hours[hours.length - 1];
  if (!first || !last) return "No hours yet";
  const end = ((toMinutes(last.startTime) ?? 0) + 60) % DAY_MIN;
  return `${hoursWord(hours.length)}, ${clockWord(first.startTime)} to ${clockWord(`${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`)}`;
}
/** Two hours of one usual day that lie over each other, by their ids. */
export const overlapping = (hours: readonly UsualHour[]): Set<string> => new Set(hours.flatMap((a) =>
  hours.some((b) => b !== a && Math.abs((toMinutes(a.startTime) ?? 0) - (toMinutes(b.startTime) ?? 0)) < HOUR_MS / 60000) ? [a.id] : []));
/** The next full hour after the last one, for another line of a usual day. */
export function nextStart(hours: readonly { startTime: string }[]): string {
  const last = Math.max(8 * 60, ...hours.map((h) => toMinutes(h.startTime) ?? 0)), at = Math.min(23, Math.floor(last / 60) + 1);
  return `${String(at).padStart(2, "0")}:00`;
}

/** `{ usualDay: id }` opens a usual day to be planned, `{ usualDays: true }` the list of them. */
export function usualFromParams(params: unknown): { id: string | null } | undefined {
  const { usualDay, usualDays } = params && typeof params === "object" ? (params as Record<string, unknown>) : {};
  return typeof usualDay === "string" && usualDay ? { id: usualDay } : usualDays === true ? { id: null } : undefined;
}
/** The day such a link begins with: the next one of its name ("Monday"), else today, or tomorrow when today has hours already. */
export function dayForUsual(name: string, today: string, busy: (date: string) => boolean): string {
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const long = (date: string, locale?: string) => new Date(`${date}T12:00:00`).toLocaleDateString(locale, { weekday: "long" }).toLowerCase(), said = name.toLowerCase();
  return week.find((d) => said.includes(long(d)) || said.includes(long(d, "en"))) ?? (busy(today) ? week[1] ?? today : today);
}
/** A usual day by its name as people say it: "my usual Monday" is the one called Monday. */
export const saidUsual = (v: string): string => v.replace(/^(?:my|the|a)\s+/i, "").replace(/^usual\s+/i, "").trim();

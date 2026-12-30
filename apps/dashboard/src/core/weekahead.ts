// The week ahead (Labs, `labsWeekahead`). Pure: which days the card shows, how full each is, what is due, what does not fit, and
// the one sentence on top. weekAheadState.ts reads the apps, WeekAheadCard.tsx draws it.
//
// Rules:
//   - From Monday until Thursday noon it is the rest of this week; from then until Sunday, or once this week's working days are
//     over, the coming one.
//   - Only working hours count: the person's own (Schedule), else 8 AM to 6 PM on the weekdays where they are. Overlapping events
//     count once. Today counts from now on.
//   - Time set aside for a task is not a meeting. Schedule lists it among the events as well, so there it is taken out.
//   - "Does not fit" is said only from lengths the person gave, or when no time at all is free before the date. A task with no
//     length is only counted, and the card says so.
import { cut } from "./cut";
import type { WorkingDays } from "@mini/kit";
import { dayAfter, dayOf } from "./days";
import { BOARD_APP, boardOf, daysOff, noon, type Task } from "./settle";
import type { OpenTarget } from "./types";
import { TASKS_ASKED, problemOf, type WrapSource } from "./wrapup";

export const WEEK_KEY = "weekahead.v1";
export const SCHEDULE_APP = "dev.mini.schedule";
/** Schedule's most events in one answer. */
export const EVENTS_ASKED = 100;
/** Schedule's Fit my tasks takes this many at once (`ASK_MOST` in apps/schedule/src/fitTasks.ts). */
export const FIND_MOST = 20;
const MINUTE = 60_000, TURN_DAY = 4, TURN_HOUR = 12, COMMON = { from: 8 * 60, to: 18 * 60 };
/** A day this full, and this much fuller than the next, is named as the fullest. Under it, with little due, the week is quiet. */
const FULL_ENOUGH = 180, CLEARLY = 60, FEW_DUE = 2;
/** Less than this is no time to put a task in. */
const LEAST_FREE = 15;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 160): string => (typeof v === "string" ? cut(v.replace(/\s+/g, " ").trim(), max) : "");
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const listWords = (a: readonly string[]) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
/** "45 min", "1 hr 30 min": down to five minutes, so what is left of today does not read "3 hr 23 min". */
export function hours(minutes: number): string {
  const total = Math.floor(minutes / 5) * 5, h = Math.floor(total / 60), m = total % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}

// ---------------------------------------------------------------- which week

export interface WeekSpan { kind: "rest" | "next"; /** The Monday it belongs to: what "hide until next week" goes by. */ monday: string; first: string; last: string }
export const onDay = (day: string, by: number): string => { const d = noon(day); return dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + by, 12).getTime()); };
export const daysOf = (from: string, to: string): string[] => { const out: string[] = []; for (let d = from; d <= to && out.length < 15; d = dayAfter(noon(d).getTime())) out.push(d); return out; };

interface Span { start: number; end: number }
const atMinute = (day: string, minute: number): number => { const [y = 0, m = 1, d = 1] = day.split("-").map(Number); return new Date(y, m - 1, d, 0, minute).getTime(); };
/** The stretches worked on a day; none on a day off. */
export function workOn(day: string, working: WorkingDays, off: readonly number[]): Span[] {
  const own = working.get(day);
  const parts = own ? own.parts : off.includes(noon(day).getDay() || 7) ? [] : [COMMON];
  return parts.map((p) => ({ start: atMinute(day, p.from), end: atMinute(day, p.to) }));
}

export function weekFor(now: number, working: WorkingDays, off: readonly number[] = daysOff()): WeekSpan {
  const today = dayOf(now), at = new Date(now), weekday = at.getDay() || 7;
  const monday = onDay(today, 1 - weekday), sunday = onDay(monday, 6);
  const turned = weekday > TURN_DAY || (weekday === TURN_DAY && at.getHours() >= TURN_HOUR);
  const left = daysOf(today, sunday).some((d) => workOn(d, working, off).some((s) => s.end > now));
  if (!turned && left) return { kind: "rest", monday, first: today, last: sunday };
  const next = onDay(monday, 7);
  return { kind: "next", monday: next, first: next, last: onDay(next, 6) };
}
/** Hidden until the next week: the Monday of the week that was hidden, as it is kept. */
export const hiddenWeek = (v: unknown): string => (isObj(v) && typeof v.hidden === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.hidden) ? v.hidden : "");

// ---------------------------------------------------------------- what the apps answer

interface Event extends Span { title: string; whole: boolean }
const STAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;
function stampOf(v: unknown): number | null {
  const m = typeof v === "string" ? STAMP.exec(v) : null;
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime() : null;
}
/** `schedule.day.v1`, or `schedule.events.list.v1` of an older Schedule. Someone else's events are left out. From midnight to midnight is a whole day, as in Schedule. */
function eventsOf(out: unknown): Event[] | null {
  if (!isObj(out) || !Array.isArray(out.events)) return null;
  return out.events.slice(0, EVENTS_ASKED).filter(isObj).flatMap((e): Event[] => {
    const start = stampOf(e.start), end = stampOf(e.end);
    if (start === null || end === null || end <= start || (e.mine ?? e.yours) === false) return [];
    return [{ start, end, title: text(e.title) || "An event", whole: String(e.start).endsWith("T00:00") && String(e.end).endsWith("T00:00") }];
  });
}

interface Block extends Span { title: string; task: string }
interface Blocks { list: Block[]; /** Fit my tasks is on, with the lengths given there. Null when it is off. */ lengths: Map<string, number> | null }
const minutesOf = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 1440 ? Math.round(v) : 0);
/** `schedule.blocks.list.v1`. Null: this Schedule does not say what is set aside. */
function blocksOf(out: unknown): Blocks | null {
  if (!isObj(out) || !Array.isArray(out.blocks)) return null;
  const list = out.blocks.slice(0, 500).filter(isObj).flatMap((b): Block[] =>
    typeof b.start === "number" && typeof b.end === "number" && b.end > b.start ? [{ start: b.start, end: b.end, title: text(b.title), task: text(b.taskId, 200) }] : []);
  const fit = isObj(out.fit) && Array.isArray(out.fit.lengths) ? out.fit.lengths.filter(isObj) : null;
  return { list, lengths: fit && new Map(fit.flatMap((l): [string, number][] => { const id = text(l.task, 200), n = minutesOf(l.minutes); return id && n ? [[id, n]] : []; })) };
}
/** The lengths given in Board's "Plan today". */
function pickedLengths(out: unknown): Map<string, number> {
  return new Map((isObj(out) && Array.isArray(out.tasks) ? out.tasks.slice(0, 100) : []).filter(isObj).flatMap((t): [string, number][] => { const id = text(t.id, 200), n = minutesOf(t.minutes); return id && n ? [[id, n]] : []; }));
}
/** The events without the time set aside for tasks: each such block stands in for one event at its exact time, the one with its name if there are two. */
function meetingsOf(events: readonly Event[], blocks: readonly Block[]): Event[] {
  const left = [...events];
  for (const b of blocks) {
    const at = (named: boolean) => left.findIndex((e) => Math.abs(e.start - b.start) < MINUTE && Math.abs(e.end - b.end) < MINUTE && (!named || e.title === b.title));
    const i = at(true) >= 0 ? at(true) : at(false);
    if (i >= 0) left.splice(i, 1);
  }
  return left;
}

/** How many minutes of `inside` are covered, each counted once. */
function covered(spans: readonly Span[], inside: readonly Span[]): number {
  let sum = 0;
  for (const w of inside) {
    let at = w.start;
    for (const s of [...spans].sort((a, b) => a.start - b.start)) {
      const from = Math.max(s.start, at), to = Math.min(s.end, w.end);
      if (to > from) { sum += to - from; at = to; }
    }
  }
  return Math.round(sum / MINUTE);
}

// ---------------------------------------------------------------- the card

export interface WeekInput {
  schedule: WrapSource;
  board: WrapSource;
  /** `schedule.blocks.list.v1`, or null. */
  blocks?: unknown;
  /** `teamboard.today.list.v1`, or null. */
  picks?: unknown;
  working: WorkingDays;
}
export interface DueTask { id: string; title: string; open: OpenTarget }
/** Minutes of a day's working time: `of` is all of it that is still ahead. */
export interface Fill { of: number; meetings: number; planned: number; free: number }
/** `need`: minutes of tasks due by then, where their lengths are known; null when no time is free, whatever they take. */
export interface Tight { need: number | null; room: number; words: string }
export interface WeekDay {
  day: string; name: string; date: string;
  /** Null on a day off, once today's hours are over, and when Schedule cannot say. */
  fill: Fill | null;
  /** How full, in words. */
  words: string;
  due: DueTask[];
  /** "3 tasks due"; empty when none is. */
  dueWords: string;
  /** What is due that day does not fit before it is over: by the lengths given, or because nothing at all is free. */
  tight: Tight | null;
  open: OpenTarget | null;
}
export interface Week {
  span: WeekSpan;
  /** "Rest of this week", "This week" or "Next week", and its dates. */
  when: string;
  says: string;
  days: WeekDay[];
  /** Still open, and due before the first day shown. */
  before: { name: string; due: DueTask[]; dueWords: string } | null;
  /** The due tasks no time is set aside for, to hand to Fit my tasks. Null when there are none or it cannot be opened. */
  find: { label: string; open: OpenTarget } | null;
  /** What is counted, in one line. */
  basis: string;
  /** What could not be read, one sentence each. */
  notes: string[];
}

const weekdayOf = (day: string) => noon(day).toLocaleDateString(undefined, { weekday: "long" });
export const shortDate = (day: string) => noon(day).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const taskOpen = (id: string): OpenTarget => ({ app: BOARD_APP, view: "main", params: { task: id } });
const lineOf = (t: Task): DueTask => ({ id: t.id, title: t.title, open: taskOpen(t.id) });
/** Schedule's own ask for one day; `at` keeps a restored window from going there again. */
export const openDay = (day: string, now: number): OpenTarget => ({ app: SCHEDULE_APP, view: "main", params: { day, at: now } });
/** Schedule's Fit my tasks for these tasks. It proposes times and saves nothing until the person adds them. */
export function openFit(tasks: readonly { id: string; title: string; minutes?: number | undefined }[], now: number): OpenTarget {
  const list = tasks.slice(0, FIND_MOST).map((t) => ({ id: t.id, title: t.title.slice(0, 120), ...(t.minutes ? { minutes: t.minutes } : {}) }));
  return { app: SCHEDULE_APP, view: "main", params: { fit: JSON.stringify({ tasks: list }), at: now } };
}

/** Whether an app's answer is there to be read. */
export const usable = (s: WrapSource): boolean => s.installed && !s.hidden && !s.waiting && !s.error;
/** Why an app's part is not there, in one sentence; empty when it is, or when the app is not installed. `bad`: its answer made no sense. */
export function missingWords(s: WrapSource, name: string, bad: boolean, why = ""): string {
  if (!s.installed) return "";
  if (s.hidden) return `${name} is not shown while you are presenting.`;
  if (s.waiting) return `${name} has not answered yet.`;
  return s.error || bad ? `${name} could not be read, so its part is missing.${why ? ` ${why}` : ""}` : "";
}

export function buildWeek(input: WeekInput, now: number, off: readonly number[] = daysOff()): Week {
  const { working } = input, span = weekFor(now, working, off), today = dayOf(now);
  const notes: string[] = [], silent = (s: WrapSource, name: string, bad: boolean, why = "") => { const said = missingWords(s, name, bad, why); if (said) notes.push(said); };
  const problem = problemOf(input.schedule.out);
  const events = usable(input.schedule) && !problem ? eventsOf(input.schedule.out) : null;
  silent(input.schedule, "Schedule", events === null, problem);
  const board = usable(input.board) ? boardOf(input.board.out) : null;
  silent(input.board, "Board", board === null);
  if (events && isObj(input.schedule.out) && (input.schedule.out.truncated === true || input.schedule.out.incomplete === true)) notes.push("There are more events than could be read, so later days may be fuller than they look.");
  if (board && board.held >= TASKS_ASKED) notes.push("There are more tasks than could be read, so more may be due.");

  const blocks = events ? blocksOf(input.blocks) : null;
  const meetings = events ? meetingsOf(events, blocks?.list ?? []) : [];
  const timed = meetings.filter((e) => !e.whole), taken = [...timed, ...(blocks?.list ?? [])];

  // ---- what is due, and how long it takes where that is known
  const known = new Map([...pickedLengths(input.picks), ...(blocks?.lengths ?? [])]);
  const open = (board?.tasks ?? []).filter((t) => !t.done && !t.bot && t.due && t.due <= span.last).sort((a, b) => a.due.localeCompare(b.due));
  const aside = new Map<string, number>();
  for (const b of blocks?.list ?? []) if (b.task && b.end > now) aside.set(b.task, (aside.get(b.task) ?? 0) + (b.end - Math.max(b.start, now)) / MINUTE);
  const leftOf = (t: Task): number => Math.max(0, (known.get(t.id) ?? 0) - (aside.get(t.id) ?? 0));
  const unplanned = blocks ? open.filter((t) => !aside.has(t.id)) : [];

  // ---- the days, with what is free from now until the end of each
  const free = new Map<string, number>();
  let soFar = 0;
  const fills = new Map<string, Fill>();
  for (const day of daysOf(today, span.last)) {
    const work = workOn(day, working, off).map((s) => ({ start: Math.max(s.start, now), end: s.end })).filter((s) => s.end > s.start);
    if (events && work.length) {
      const of = covered(work, work), met = covered(timed, work), all = covered(taken, work);
      fills.set(day, { of, meetings: met, planned: all - met, free: of - all });
      soFar += of - all;
    }
    free.set(day, soFar);
  }
  const days = daysOf(span.first, span.last).flatMap((day): WeekDay[] => {
    const due = open.filter((t) => t.due === day), works = workOn(day, working, off).length > 0, fill = fills.get(day) ?? null;
    if (!works && !due.length) return [];
    const whole = meetings.filter((e) => e.whole && e.start < atMinute(day, 720) && e.end > atMinute(day, 720)).map((e) => e.title);
    const words = [
      ...(!events ? [] : !works ? ["Day off"] : !fill ? ["Working hours are over"] : fill.meetings + fill.planned === 0 ? ["Nothing booked"] : [
        ...(fill.meetings ? [`${hours(fill.meetings)} of meetings`] : []), ...(fill.planned ? [`${hours(fill.planned)} planned`] : []), fill.free < LEAST_FREE ? "nothing free" : `${hours(fill.free)} free`,
      ]),
      ...whole.slice(0, 1).map((t) => `all day: ${t}`), ...(whole.length > 1 ? [`${whole.length - 1} more all day`] : []),
    ].join(", ");
    return [{
      day, name: day === today ? "Today" : weekdayOf(day), date: shortDate(day), fill, words, due: due.map(lineOf), dueWords: due.length ? `${plural(due.length, "task")} due` : "",
      tight: events && due.length ? tightOf(due, day) : null, open: events ? openDay(day, now) : null,
    }];
  });
  function tightOf(due: readonly Task[], day: string): Tight | null {
    const room = free.get(day) ?? 0;
    if (room < LEAST_FREE && blocks && due.some((t) => !aside.has(t.id))) return { need: null, room: 0, words: "Does not fit: nothing is free before then" };
    if (!due.some((t) => leftOf(t) > 0)) return null;
    const need = open.filter((t) => t.due <= day).reduce((n, t) => n + leftOf(t), 0);
    return need > room ? { need, room, words: `Does not fit: ${hours(need)} of tasks due by then, ${hours(room)} free` } : null;
  }

  const earlier = open.filter((t) => t.due < span.first);
  const before = earlier.length ? { name: span.kind === "next" && earlier.some((t) => t.due >= today) ? `Before ${weekdayOf(span.first)}` : "Overdue", due: earlier.map(lineOf), dueWords: plural(earlier.length, "task") } : null;
  // What is due in these days first, then what is over its date, the latest first.
  const wanting = [...unplanned.filter((t) => t.due >= span.first), ...unplanned.filter((t) => t.due < span.first).reverse()].slice(0, FIND_MOST);
  const find = blocks?.lengths && wanting.length ? { label: `Find time for ${plural(wanting.length, "task")}`, open: openFit(wanting.map((t) => ({ id: t.id, title: t.title, minutes: known.get(t.id) })), now) } : null;

  const dated = days.reduce((n, d) => n + d.due.length, 0), unsized = days.flatMap((d) => d.due).filter((t) => !known.has(t.id)).length;
  const basis = [
    events ? working.size ? "Counted within your working hours." : `Counted from ${clock(COMMON.from)} to ${clock(COMMON.to)}.` : "",
    events && dated && unsized ? unsized === dated ? `${dated === 1 ? "The task has" : "The tasks have"} no length set, so only the number is counted.` : `${unsized} of ${dated} tasks ${unsized === 1 ? "has no length set and is" : "have no length set and are"} only counted.` : "",
  ].filter(Boolean).join(" ");
  const from = days[0]?.day ?? span.first, to = days.at(-1)?.day ?? span.last;
  return {
    span, when: `${span.kind === "next" ? "Next week" : span.first === span.monday ? "This week" : "Rest of this week"}, ${from === to ? shortDate(from) : `${shortDate(from)} to ${shortDate(to)}`}`,
    says: saysOf(days, span, { events: !!events, board: !!board }), days, before, find, basis, notes,
  };
}
const clock = (minute: number): string => new Date(2026, 0, 5, 0, minute).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** The one thing worth knowing: what does not fit, else the fullest day, else that it is quiet, else the week in two numbers. */
function saysOf(days: readonly WeekDay[], span: WeekSpan, have: { events: boolean; board: boolean }): string {
  const due = days.reduce((n, d) => n + d.due.length, 0), week = span.kind === "next" ? "next week" : "this week";
  if (!have.events && !have.board) return "";
  if (!have.events) {
    if (!due) return `Nothing is due ${week}.`;
    const most = [...days].sort((a, b) => b.due.length - a.due.length)[0], on = most && (most.name === "Today" ? "today" : `on ${most.name}`);
    if (most?.due.length === due) return due === 1 ? `One task is due, ${on}.` : `${due} tasks are due, all of them ${on}.`;
    return `${due} tasks are due ${week}${most && most.due.length > due / 2 ? `, most of them ${on}` : ""}.`;
  }
  const tight = days.find((d) => d.tight);
  if (tight?.tight) {
    const { need, room } = tight.tight;
    return `What is due ${tight.name === "Today" ? "today" : `by ${tight.name}`} does not fit: ${need === null ? "nothing is free before then" : `${hours(need)} of tasks, ${hours(room)} free`}.`;
  }
  const busy = (d: WeekDay) => (d.fill ? d.fill.meetings + d.fill.planned : 0);
  const about = (d: WeekDay) => listWords([...(d.fill?.meetings ? [`${hours(d.fill.meetings)} of meetings`] : []), ...(d.fill?.planned ? [`${hours(d.fill.planned)} planned`] : []), ...(d.dueWords ? [d.dueWords] : [])]);
  const [fullest, second] = days.filter((d) => d.fill).sort((a, b) => busy(b) - busy(a));
  const top = fullest ? busy(fullest) : 0;
  if (fullest && top >= FULL_ENOUGH && second && top - busy(second) >= CLEARLY) return `${fullest.name} is the fullest: ${about(fullest)}.`;
  const met = days.reduce((n, d) => n + (d.fill?.meetings ?? 0), 0), planned = days.reduce((n, d) => n + (d.fill?.planned ?? 0), 0);
  const parts = [met ? `${hours(met)} of meetings` : "no meetings", ...(planned ? [`${hours(planned)} planned`] : []), ...(have.board ? [due ? `${plural(due, "task")} due` : "nothing due"] : [])];
  const all = parts.length > 2 ? listWords(parts) : parts.join(", ");
  if (top < FULL_ENOUGH && due <= FEW_DUE) return `${span.kind === "next" || span.first === span.monday ? "A quiet week" : "The rest of the week is quiet"}: ${all}.`;
  return `${all.charAt(0).toUpperCase()}${all.slice(1)}${second ? ", with no day much fuller than the others" : ""}.`;
}

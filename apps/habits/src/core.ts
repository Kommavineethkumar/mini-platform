// What a habit is and how it is going: when it is due, what a day counts as, runs of days, and the plain sentences for them.
// Pure: no storage, no clock (the caller passes today).
import { DAY_IDS, type DayId, dateText, dayOf, longDate, mondayOf, parseDate, shortWeekday, weekdayName, weekdayOf, weekOf, wordList, yearOf } from "./days";

export const NAME_MAX = 60;
export const UNIT_MAX = 20;
/** The most a habit may ask of a day, and the most a day holds: 10,000 steps, 2,000 ml. */
export const AMOUNT_MAX = 100_000;
/** What the Minis before could read. A larger number is written as this one, with the whole of it beside it, so that they show
 *  a large aim and a done day instead of an aim of 1 and a day that is not there. */
export const OLD_AIM = 999, OLD_DAY = 9999;
export const HABITS_MAX = 100;
/** The plain starters of an empty Habits, each of them every day. */
export const STARTERS = ["Read", "Walk", "Drink water", "Tidy for ten minutes", "Go to bed on time"] as const;

/** Every day, on chosen weekdays, or a number of times in a week on any days. */
export type Every = "day" | "days" | "week";
/** How often, from a day on. A change starts on the day it is made, so the days before it keep the rule they had. */
export interface Plan { from: number; every: Every; days: number[]; times: number; amount: number; unit: string }
/** `to` is the first day it counts again; a pause that is still on has none. */
export interface Pause { from: number; to?: number }
/** The apps a habit can tick itself with: cards answered in Flashcards, a block finished in Focus, or a workout written down in Workouts. */
export const TICKERS = ["flashcards", "focus", "workouts"] as const;
export type Ticker = (typeof TICKERS)[number];
/** `name`: only decks, focus blocks or workouts that have this in their name. `since`: the day it was set, so nothing before it is counted. */
export interface TicksWith { app: Ticker; name?: string; since: number }
export interface Habit { id: string; name: string; from: number; plans: Plan[]; pauses: Pause[]; stopped?: number; ticksWith?: TicksWith; created: number }

// ---------------------------------------------------------------- stored records

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const whole = (v: unknown, min: number, max: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null);
/** A number as it is read out: "10,000". */
export const num = (n: number): string => String(n).replace(/\B(?=(\d{3})+$)/g, ",");
/** How many one press adds: one, or for a large aim a round number near a tenth of it. Nobody ticks 10,000 steps one by one. */
export function stepOf(aim: number): number {
  if (aim <= 100) return 1;
  const near = aim / 8, ten = 10 ** Math.floor(Math.log10(near));
  return ten * (near >= 5 * ten ? 5 : near >= 2.5 * ten ? 2.5 : 1);
}
/** "Add one", "Add 1,000". */
export const stepWords = (aim: number, less = false): string => { const by = stepOf(aim), n = by === 1 ? "one" : num(by); return less ? `Take ${n} away` : `Add ${n}`; };
/** One line, without control characters, at most `max` characters. */
export const oneLine = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");

/** The aim in something stored or shared: the large one, unless a Mini that does not know it has set another since. */
export const aimIn = (v: Record<string, unknown>): number => (v.amount === OLD_AIM ? whole(v.aim, OLD_AIM + 1, AMOUNT_MAX) : null) ?? whole(v.amount, 1, AMOUNT_MAX) ?? 1;
/** And how it is written. */
export const aimOut = (amount: number): { amount: number; aim?: number } => (amount > OLD_AIM ? { amount: OLD_AIM, aim: amount } : { amount });

function readPlan(v: unknown, fallback: number): Plan | null {
  if (!isRecord(v)) return null;
  const days = Array.isArray(v.days) ? [...new Set(v.days.filter((d) => whole(d, 0, 6) !== null) as number[])].sort((a, b) => a - b) : [];
  const every: Every = v.every === "days" && days.length ? "days" : v.every === "week" ? "week" : "day";
  return {
    from: parseDate(v.from) ?? fallback, every, days: every === "days" ? days : [], times: every === "week" ? whole(v.times, 1, 7) ?? 1 : 0,
    amount: aimIn(v), unit: oneLine(v.unit, UNIT_MAX),
  };
}

const readTicksWith = (v: unknown, fallback: number): TicksWith | null => {
  const app = isRecord(v) ? TICKERS.find((t) => t === v.app) : undefined, name = isRecord(v) ? oneLine(v.name, NAME_MAX) : "";
  return app ? { app, ...(name ? { name } : {}), since: parseDate((v as { since?: unknown }).since) ?? fallback } : null;
};

/** A stored habit, or null when what is stored cannot be one. */
export function readHabit(v: unknown): Habit | null {
  if (!isRecord(v)) return null;
  const id = oneLine(v.id, 60), name = oneLine(v.name, NAME_MAX), from = parseDate(v.from);
  if (!id || !name || from === null) return null;
  const plans = (Array.isArray(v.plans) ? v.plans : []).map((p) => readPlan(p, from)).filter((p) => p !== null).sort((a, b) => a.from - b.from);
  const pauses = (Array.isArray(v.pauses) ? v.pauses : []).flatMap((p): Pause[] => {
    const start = isRecord(p) ? parseDate(p.from) : null, end = isRecord(p) ? parseDate(p.to) : null;
    return start === null ? [] : [end === null ? { from: start } : { from: start, to: end }];
  });
  const stopped = parseDate(v.stopped), ticksWith = readTicksWith(v.ticksWith, from);
  return {
    id, name, from, plans: plans.length ? plans : [{ from, every: "day", days: [], times: 0, amount: 1, unit: "" }],
    pauses, ...(stopped === null ? {} : { stopped }), ...(ticksWith ? { ticksWith } : {}), created: whole(v.created, 0, Number.MAX_SAFE_INTEGER) ?? 0,
  };
}

export function storeHabit(h: Habit): Record<string, unknown> {
  return {
    v: 1, id: h.id, name: h.name, from: dateText(h.from), created: h.created,
    plans: h.plans.map((p) => ({
      from: dateText(p.from), every: p.every, ...aimOut(p.amount),
      ...(p.every === "days" ? { days: p.days } : {}), ...(p.every === "week" ? { times: p.times } : {}), ...(p.unit ? { unit: p.unit } : {}),
    })),
    pauses: h.pauses.map((p) => ({ from: dateText(p.from), ...(p.to === undefined ? {} : { to: dateText(p.to) }) })),
    ...(h.stopped === undefined ? {} : { stopped: dateText(h.stopped) }),
    ...(h.ticksWith ? { ticksWith: { ...h.ticksWith, since: dateText(h.ticksWith.since) } } : {}),
  };
}

/** One day of one habit: how many were done, and whether the person skipped it. */
export interface Mark { n: number; skip: boolean }
const NONE: Mark = { n: 0, skip: false };

/** One habit and one year: `days` by `MMDD`, and the days skipped. Stored, a day above 9999 is 9999 with the whole of it in `more`. */
export interface YearPage { v: 1; days: Record<string, number>; skipped: string[] }

export function readPage(v: unknown): YearPage {
  const days = isRecord(v) && isRecord(v.days) ? v.days : {}, more = isRecord(v) && isRecord(v.more) ? v.more : {};
  const skipped = isRecord(v) && Array.isArray(v.skipped) ? v.skipped : [];
  const good = (k: unknown): k is string => typeof k === "string" && /^\d{4}$/.test(k);
  return {
    v: 1, days: Object.fromEntries(Object.entries(days).flatMap(([k, n]) => { const read = (n === OLD_DAY ? whole(more[k], OLD_DAY + 1, AMOUNT_MAX) : null) ?? whole(n, 1, AMOUNT_MAX); return good(k) && read !== null ? [[k, read]] : []; })),
    skipped: [...new Set(skipped.filter(good))],
  };
}

/** The days as they are stored. */
export function daysOut(days: Record<string, number>): { days: Record<string, number>; more?: Record<string, number> } {
  const more = Object.fromEntries(Object.entries(days).filter(([, n]) => n > OLD_DAY));
  return { days: Object.fromEntries(Object.entries(days).map(([k, n]) => [k, Math.min(OLD_DAY, n)])), ...(Object.keys(more).length ? { more } : {}) };
}

/** A stored year whose ticks cannot be read at all. It is left as it is, and its days are shown as such, never as not done. */
export const pageUnread = (v: unknown): boolean => v !== undefined && v !== null && !(isRecord(v) && isRecord(v.days));

const pageKey = (day: number) => dateText(day).slice(5).replace("-", "");
export const markIn = (page: YearPage, day: number): Mark => ({ n: page.days[pageKey(day)] ?? 0, skip: page.skipped.includes(pageKey(day)) });

/** The page with one day changed. */
export function withMark(page: YearPage, day: number, mark: Mark): YearPage {
  const key = pageKey(day);
  const { [key]: _was, ...days } = page.days;
  if (mark.n > 0) days[key] = Math.min(AMOUNT_MAX, mark.n);
  const skipped = page.skipped.filter((k) => k !== key);
  if (mark.skip) skipped.push(key);
  return { v: 1, days, skipped: skipped.sort() };
}

/**
 * The marks of one habit, loaded a year at a time from the newest back. Asking for a day before what is loaded answers
 * "nothing" and sets `short`: the caller loads one more year and asks again, so a long history is only read when a run is that long.
 */
export class Marks {
  short = false;
  private days = new Map<number, Mark>();
  /** The years whose ticks could not be read. */
  private lost = new Set<number>();
  private start = Number.POSITIVE_INFINITY;
  /** The earliest day with anything on it, of what is loaded. */
  first: number | undefined;
  /** `week`: the day this person's weeks begin on, 1 for Monday to 7 for Sunday. `rests`: the days off that hold for this habit (daysOff.ts). */
  constructor(readonly week = 1, private readonly rests: readonly { from: number; to: number }[] = []) {}
  /** A day off the person planned: nothing is asked, and no run ends on it. */
  rest(day: number): boolean { return this.rests.some((r) => r.from <= day && day <= r.to); }

  /** Takes in one more year. Years come from the newest back, without a gap. */
  add(year: number, page: YearPage, unread = false): this {
    this.start = dayOf(year, 1, 1);
    if (unread) this.lost.add(year);
    this.short = false;
    const at = (key: string) => dayOf(year, Number(key.slice(0, 2)), Number(key.slice(2)));
    for (const key in page.days) this.set(at(key), { n: page.days[key] ?? 0, skip: false });
    for (const key of page.skipped) this.set(at(key), { n: page.days[key] ?? 0, skip: true });
    return this;
  }
  /** Every year there ever was is in: a day before them has nothing on it, and there is no more to load. */
  whole(): this { this.start = Number.NEGATIVE_INFINITY; this.short = false; return this; }
  unread(day: number): boolean { return this.lost.has(yearOf(day)); }
  private set(day: number, mark: Mark) {
    this.days.set(day, mark);
    if (this.first === undefined || day < this.first) this.first = day;
  }
  at(day: number): Mark {
    if (day < this.start) this.short = true;
    return this.days.get(day) ?? NONE;
  }
}

// ---------------------------------------------------------------- when it is due

/** The rule that held on a day. The first one also covers the days before it. */
export function planOn(h: Habit, day: number): Plan {
  for (let i = h.plans.length - 1; i > 0; i--) { const p = h.plans[i]; if (p && p.from <= day) return p; }
  return h.plans[0] as Plan;
}
export const pauseOn = (h: Habit, day: number): Pause | undefined => h.pauses.find((p) => p.from <= day && (p.to === undefined || day < p.to));
/** The pause that has not begun yet. */
export const plannedPause = (h: Habit, today: number): Pause | undefined => h.pauses.find((p) => p.from > today);
export const pausedOn = (h: Habit, day: number): boolean => pauseOn(h, day) !== undefined;
/** The first day of the break that is on. Two that follow on each other, as after Start again was taken back, are one. */
function pausedSince(h: Habit, day: number): number | undefined {
  let since: number | undefined;
  for (let p = pauseOn(h, day); p; p = pauseOn(h, p.from - 1)) since = p.from;
  return since;
}
/** Started and not stopped, whether or not the day was off. */
const keptOn = (h: Habit, day: number): boolean => day >= h.from && (h.stopped === undefined || day < h.stopped);
/** Asked for on that day at all: started, not stopped, not paused, and not a day off. */
export const trackedOn = (h: Habit, marks: Marks, day: number): boolean => keptOn(h, day) && !pausedOn(h, day) && !marks.rest(day);
export const doneOn = (h: Habit, marks: Marks, day: number): boolean => { const m = marks.at(day); return !m.skip && m.n >= planOn(h, day).amount; };

function weekCount(h: Habit, marks: Marks, from: number, until: number): number {
  let n = 0;
  for (let d = from; d <= Math.min(from + 6, until); d++) if (doneOn(h, marks, d)) n++;
  return n;
}

/** Whether today asks for it. A habit with a number of times a week stops asking once the other days have reached it. */
export function dueToday(h: Habit, marks: Marks, today: number): boolean {
  if (!trackedOn(h, marks, today)) return false;
  const p = planOn(h, today);
  if (p.every === "days") return p.days.includes(weekdayOf(today));
  return p.every === "day" || weekCount(h, marks, weekOf(today, marks.week), today - 1) < p.times;
}

/**
 * What a day counts as. `open`: today, due and not done yet. `notdone`: it was due and was not done. `off`: nothing was asked,
 * because the habit was not due, had not started or had ended. `dayoff`: a day off the person planned. `unread`: there may be a tick, and it could not be read.
 */
export type DayState = "done" | "partly" | "open" | "notdone" | "skipped" | "paused" | "dayoff" | "off" | "unread";

export function stateOn(h: Habit, marks: Marks, day: number, today: number): DayState {
  const mark = marks.at(day), plan = planOn(h, day);
  if (mark.skip) return "skipped";
  if (mark.n >= plan.amount) return "done";
  if (mark.n > 0) return "partly";
  if (pausedOn(h, day)) return "paused";
  if (keptOn(h, day) && marks.rest(day)) return "dayoff";
  if (!trackedOn(h, marks, day)) return "off";
  if (marks.unread(day)) return "unread";
  if (day === today) return dueToday(h, marks, today) ? "open" : "off";
  if (plan.every === "week") return "off";
  return plan.every === "day" || plan.days.includes(weekdayOf(day)) ? "notdone" : "off";
}

// ---------------------------------------------------------------- runs

/** `days` for every day, `times` for chosen weekdays, `weeks` for a number of times a week. */
export type RunUnit = "days" | "times" | "weeks";
export interface Run { count: number; unit: RunUnit }
const unitOf = (p: Plan): RunUnit => (p.every === "day" ? "days" : p.every === "days" ? "times" : "weeks");

/** Lengths worth a word, for a run of days and for one of weeks. */
const LONG_RUNS: Record<"days" | "weeks", readonly number[]> = { days: [7, 14, 21, 30, 50, 75, 100, 150, 200, 250, 300, 365, 500, 730, 1000, 1500, 2000, 3000], weeks: [4, 8, 12, 26, 39, 52, 78, 104, 156, 208, 260, 520] };
const lengths = (unit: RunUnit) => LONG_RUNS[unit === "weeks" ? "weeks" : "days"];
/** The next length a run is on its way to, and the one it passed last. */
export function nextLength({ count, unit }: Run): { from: number; to: number } | null {
  const to = lengths(unit).find((n) => n > count);
  return to === undefined ? null : { from: lengths(unit).filter((n) => n <= count).at(-1) ?? 0, to };
}
export const isLongRun = ({ count, unit }: Run): boolean => lengths(unit).includes(count);

/** What one day or one week does to a run: adds to it, leaves it as it is, or ends it. */
type Step = "adds" | "keeps" | "ends";

function dayStep(h: Habit, marks: Marks, day: number, today: number): Step {
  if (planOn(h, day).every === "week") return "ends";
  const s = stateOn(h, marks, day, today);
  if (s === "done") return "adds";
  if (day < h.from) return "ends";
  if (s === "notdone" || s === "unread") return "ends";
  // Some of the amount on a day that asked for all of it: a run ends there, but not before today is over.
  if (s === "partly" && day !== today && trackedOn(h, marks, day) && planned(planOn(h, day), day)) return "ends";
  return "keeps";
}
export const planned = (p: Plan, day: number): boolean => p.every === "day" || (p.every === "days" && p.days.includes(weekdayOf(day)));

function weekStep(h: Habit, marks: Marks, from: number, today: number): Step {
  const last = Math.min(from + 6, today), plan = planOn(h, last);
  if (plan.every !== "week") return "ends";
  if (weekCount(h, marks, from, today) >= plan.times) return "adds";
  if (from + 6 >= today) return "keeps";
  if (last < h.from) return "ends";
  // A week with a day off in it (skipped, paused, before the start, or under another rule) is never held against the person.
  for (let d = from; d <= last; d++) if (marks.at(d).skip || !trackedOn(h, marks, d) || planOn(h, d).every !== "week") return "keeps";
  return "ends";
}

/** What a day does to a run, or the week that begins on it for a habit with a number of times a week now. */
export const dayStepOf = (h: Habit, marks: Marks, day: number, today: number): Step => (planOn(h, today).every === "week" ? weekStep(h, marks, day, today) : dayStep(h, marks, day, today));

/** Where the weeks of a run begin. Weeks were once counted from Monday for everyone, so a run that is longer that way keeps its length. */
export const weekStarts = (day: number, week: number): number[] => (week === 1 ? [mondayOf(day)] : [weekOf(day, week), mondayOf(day)]);

/** The run of days that reaches up to `day`, today or one before it. For a habit counted by the week it is none. */
export function runUpTo(h: Habit, marks: Marks, day: number, today: number): number {
  for (let d = day, count = 0; ; d--) {
    const step = marks.short ? "ends" : dayStep(h, marks, d, today);
    if (step === "ends") return count;
    if (step === "adds") count++;
  }
}

/** The day that ended a run of `least` or more in the last few days, with how long it was. One such day can be put right; two in a row are a new start. */
export interface Broken { day: number; run: Run }
const MEND_DAYS = 3;
export function brokenRun(h: Habit, marks: Marks, today: number, least = 3): Broken | null {
  if (planOn(h, today).every === "week" || h.stopped !== undefined || pausedOn(h, today)) return null;
  for (let d = today - 1; d >= Math.max(h.from, today - MEND_DAYS); d--) {
    if (dayStep(h, marks, d, today) !== "ends") continue;
    const state = stateOn(h, marks, d, today), count = state === "notdone" || state === "partly" ? runUpTo(h, marks, d - 1, today) : 0;
    return count >= least ? { day: d, run: { count, unit: unitOf(planOn(h, today)) } } : null;
  }
  return null;
}

/** The run that is on now. Days not due, skipped days, days off and pauses do not end it, and neither does today while it is not over. */
export function runNow(h: Habit, marks: Marks, today: number): Run {
  const unit = unitOf(planOn(h, today));
  const weeks = unit === "weeks";
  let most = 0;
  for (const start of weeks ? weekStarts(today, marks.week) : [today]) {
    let count = 0;
    for (let d = start; !marks.short; d -= weeks ? 7 : 1) {
      const step = weeks ? weekStep(h, marks, d, today) : dayStep(h, marks, d, today);
      if (step === "ends") break;
      if (step === "adds") count++;
    }
    most = Math.max(most, count);
  }
  return { count: most, unit };
}

/** The longest run so far, counted the way the habit is counted now. `marks` must hold every year. */
export function bestRun(h: Habit, marks: Marks, today: number): Run {
  const unit = unitOf(planOn(h, today));
  const weeks = unit === "weeks", start = Math.min(h.from, marks.first ?? today, today);
  let best = 0;
  for (const from of weeks ? weekStarts(start, marks.week) : [start]) {
    let count = 0;
    for (let d = from; d <= today; d += weeks ? 7 : 1) {
      const step = weeks ? weekStep(h, marks, d, today) : dayStep(h, marks, d, today);
      if (step === "ends") count = 0;
      else if (step === "adds") best = Math.max(best, ++count);
    }
  }
  return { count: best, unit };
}

const RUN_ONE: Record<RunUnit, string> = { days: "day", times: "time", weeks: "week" };
/** "12 days in a row", "1 day", "" for none. */
export function runText({ count, unit }: Run): string {
  if (count < 1) return "";
  return count === 1 ? `1 ${RUN_ONE[unit]}` : `${count} ${unit} in a row`;
}

/** How the last 30 days went: done, of the days that counted. A habit with a number of times a week has no `of`, since no one day asked. */
export interface Last30 { done: number; of?: number }
export function last30(h: Habit, marks: Marks, today: number): Last30 {
  const newest = h.stopped === undefined ? today : Math.min(today, h.stopped - 1);
  // A day that is not over is only counted once it is done, so the number does not dip every morning.
  const end = newest === today && !doneOn(h, marks, today) ? today - 1 : newest;
  let done = 0, of = 0;
  for (let d = end - 29; d <= end; d++) {
    const s = stateOn(h, marks, d, today);
    if (s === "done") { done++; of++; } else if (s === "notdone" || (s === "partly" && trackedOn(h, marks, d) && planned(planOn(h, d), d))) of++;
  }
  return planOn(h, today).every === "week" ? { done } : { done, of };
}
const last30Text = (l: Last30): string => (!l.of ? `${l.done} ${l.done === 1 ? "day" : "days"}` : `${l.done} of ${l.of}`);

// ---------------------------------------------------------------- in words

/** "Every day", "Mon, Wed and Fri", "3 times a week, 20 minutes". */
export function howOften(p: Plan): string {
  let often = "Every day";
  if (p.every === "week") often = p.times === 1 ? "Once a week" : p.times === 2 ? "Twice a week" : `${p.times} times a week`;
  if (p.every === "days") {
    const set = p.days.join("");
    often = set === "01234" ? "Monday to Friday" : set === "56" ? "Saturday and Sunday" : p.days.length === 7 ? "Every day" : p.days.length === 1 ? `Every ${weekdayName(p.days[0] ?? 0)}` : wordList(p.days.map(shortWeekday));
  }
  return p.amount > 1 || p.unit ? `${often}, ${num(p.amount)} ${p.unit || (p.amount === 1 ? "time" : "times")}` : often;
}

/** "Ticks itself when you finish a focus block with “Write” in its name." */
export function ticksText({ app, name }: Pick<TicksWith, "app" | "name">): string {
  const when = app === "workouts" ? `you write down a workout${name ? ` with “${name}” in it` : ""}` : app === "focus" ? `you finish a focus block${name ? ` with “${name}” in its name` : ""}` : `you answer cards in ${name ? `a deck with “${name}” in its name` : "Flashcards"}`;
  return `Ticks itself when ${when}.`;
}

/** "Next on Friday", for a habit on chosen weekdays that is not due today. */
function nextDue(p: Plan, today: number): string {
  if (p.every !== "days") return "";
  for (let i = 1; i <= 7; i++) if (p.days.includes(weekdayOf(today + i))) return i === 1 ? "Next tomorrow" : `Next on ${weekdayName(weekdayOf(today + i))}`;
  return "";
}

/** A day that asked for nothing. With a number of times a week no day is due, so a free day is simply one it was not done on. */
const offWords = (habit: Pick<HabitView, "every" | "from">, date: string): string => (habit.every === "week" && date >= habit.from ? "not done" : "not due");

/** A day in words, for its mark's name: "Tuesday 22 December: 5 of 8 glasses". */
export function dayWords(day: { date: string; state: DayState; amount: number }, habit: Pick<HabitView, "amount" | "unit" | "every" | "from">, today: number): string {
  const n = parseDate(day.date) ?? today;
  const amount = `${num(day.amount)} of ${num(habit.amount)}${habit.unit ? ` ${habit.unit}` : ""}`;
  const words: Record<DayState, string> = { done: "done", partly: amount, open: "not done yet", notdone: "not done", skipped: "skipped", paused: "paused", dayoff: "a day off", off: offWords(habit, day.date), unread: "could not be read" };
  return `${longDate(n, today)}: ${words[day.state]}`;
}

// ---------------------------------------------------------------- what the actions answer

export interface DayView { date: string; state: DayState; amount: number }
/** One habit as every action answers it. Everything a reader needs is said in words too, so nobody has to work it out again. */
export interface HabitView {
  id: string; name: string;
  every: Every; days: DayId[]; times: number; amount: number; unit: string; from: string;
  /** "Every day, 8 glasses" */
  howOften: string;
  status: "active" | "paused" | "stopped" | "later";
  today: { due: boolean; state: DayState; amount: number };
  week: { done: number; of: number };
  run: Run & { text: string };
  last30: Last30 & { text: string };
  /** The last 7 days, today last. */
  recent: DayView[];
  /** The first day it counts again, for a pause that has an end. */
  pausedUntil?: string;
  /** A pause that begins on a later day, and the first day it counts again where it has an end. */
  nextPause?: { from: string; until?: string };
  /** The app it ticks itself with, and in words when. */
  ticksWith?: { app: Ticker; name?: string; text: string };
  /** One line on where it stands today: "5 of 8 glasses · 12 days in a row". */
  note: string;
}

export const dayView = (h: Habit, marks: Marks, day: number, today: number): DayView => ({ date: dateText(day), state: stateOn(h, marks, day, today), amount: marks.at(day).n });

function noteFor(v: Omit<HabitView, "note">, h: Habit, plan: Plan, today: number): string {
  const on = (words: string, day: number | undefined) => (day === undefined || day === today ? `${words.split(" ")[0]} today` : `${words} ${longDate(day, today)}`);
  if (v.status === "stopped") return on("Stopped on", h.stopped);
  if (v.status === "paused" && v.pausedUntil) return `Paused until ${longDate(parseDate(v.pausedUntil) ?? today, today)}`;
  if (v.status === "paused") return on("Paused since", pausedSince(h, today));
  if (v.status === "later") return on("Starts on", h.from);
  if (v.today.state === "unread") return `The ticks of ${yearOf(today)} could not be read`;
  const now = v.today.state === "skipped" ? "Skipped today" : v.today.state === "dayoff" ? "Day off today"
    : plan.every === "week" ? `${v.week.done} of ${plan.times} this week`
    : !v.today.due && v.today.state === "off" ? nextDue(plan, today) : "";
  const amount = plan.amount > 1 && v.today.state !== "skipped" && (v.today.due || v.today.amount > 0) ? `${num(v.today.amount)} of ${num(plan.amount)}${plan.unit ? ` ${plan.unit}` : ""}` : "";
  const line = [amount, now, v.run.count > 1 ? v.run.text : ""].filter(Boolean).join(" · ") || v.howOften;
  return v.nextPause ? `${line} · ${nextPauseText(v.nextPause, today, false).replace(/^P/, "p")}` : line;
}

/** "Paused from Friday 20 March until Friday 27 March" */
export function nextPauseText(p: NonNullable<HabitView["nextPause"]>, today: number, whole = true): string {
  const day = (v: string) => longDate(parseDate(v) ?? today, today);
  return `Paused from ${day(p.from)}${whole && p.until ? ` until ${day(p.until)}` : ""}`;
}

export function habitView(h: Habit, marks: Marks, today: number): HabitView {
  const plan = planOn(h, today), run = runNow(h, marks, today), month = last30(h, marks, today);
  const status = h.stopped !== undefined ? "stopped" : pausedOn(h, today) ? "paused" : today < h.from ? "later" : "active";
  const until = status === "paused" ? pauseOn(h, today)?.to : undefined;
  const next = status === "stopped" ? undefined : plannedPause(h, today);
  const view: Omit<HabitView, "note"> = {
    id: h.id, name: h.name, every: plan.every, days: plan.days.map((d) => DAY_IDS[d] as DayId), times: plan.times, amount: plan.amount, unit: plan.unit,
    from: dateText(h.from), howOften: howOften(plan), status,
    today: { due: dueToday(h, marks, today), state: stateOn(h, marks, today, today), amount: marks.at(today).n },
    week: { done: weekCount(h, marks, weekOf(today, marks.week), today), of: plan.every === "week" ? plan.times : plan.every === "days" ? plan.days.length : 7 },
    run: { ...run, text: runText(run) }, last30: { ...month, text: last30Text(month) },
    recent: Array.from({ length: 7 }, (_, i) => dayView(h, marks, today - 6 + i, today)),
    ...(until === undefined ? {} : { pausedUntil: dateText(until) }),
    ...(next ? { nextPause: { from: dateText(next.from), ...(next.to === undefined ? {} : { until: dateText(next.to) }) } } : {}),
    ...(h.ticksWith ? { ticksWith: { app: h.ticksWith.app, ...(h.ticksWith.name ? { name: h.ticksWith.name } : {}), text: ticksText(h.ticksWith) } } : {}),
  };
  return { ...view, note: noteFor(view, h, plan, today) };
}

/** Today on the habit's own page, where the run has a place of its own. */
export function todayWords(h: HabitView): string {
  if (h.status !== "active" || h.today.state === "unread") return h.note;
  const { state, amount } = h.today;
  const words: Record<DayState, string> = { done: "Done today", partly: `${num(amount)} of ${num(h.amount)}${h.unit ? ` ${h.unit}` : ""} today`, open: h.amount > 1 ? `0 of ${num(h.amount)}${h.unit ? ` ${h.unit}` : ""} today` : "Not done yet today", notdone: "Not done today", skipped: "Skipped today", paused: "Paused", dayoff: "Day off today", off: "Not due today", unread: h.note };
  if (h.every === "week" && state === "off") return `${h.week.done} of ${h.week.of} this week`;
  return h.every === "week" ? `${words[state]} · ${h.week.done} of ${h.week.of} this week` : words[state];
}

/** Where today stands, over the habits that are due. A skipped one asks for nothing, so it is counted apart. */
export interface Tally { done: number; total: number; skipped: number; text: string }
export function tally(habits: readonly Pick<HabitView, "today">[]): Tally {
  const due = habits.filter((h) => h.today.due);
  const skipped = due.filter((h) => h.today.state === "skipped").length, done = due.filter((h) => h.today.state === "done").length;
  const unread = due.filter((h) => h.today.state === "unread").length, total = due.length - skipped - unread;
  const text = [total ? `${done} of ${total} done` : skipped ? "" : unread ? "Ticks could not be read" : habits.some((h) => h.today.state === "dayoff") ? "A day off today" : "Nothing due today", skipped ? `${skipped} skipped` : ""].filter(Boolean).join(", ");
  return { done, total, skipped, text };
}

/** Due today and not done or skipped yet. */
export const isLeft = (h: Pick<HabitView, "today">): boolean => h.today.due && (h.today.state === "open" || h.today.state === "partly");
/** The evening reminder. It can be seen by others, so it names nothing. */
export function reminderText(habits: readonly Pick<HabitView, "today">[]): string | null {
  const left = habits.filter(isLeft).length;
  return left ? `${left} ${left === 1 ? "habit" : "habits"} left today` : null;
}

/** The view of a habit just after a press, until the worker has answered. */
export function pressed(h: HabitView, amount: number): HabitView {
  const n = Math.max(0, amount), state: DayState = n >= h.amount ? "done" : n > 0 ? "partly" : h.today.due ? "open" : "off";
  return { ...h, today: { ...h.today, amount: n, state } };
}

export interface HistoryView { habit: HabitView; best: Run & { text: string }; from: string; to: string; days: DayView[]; more: boolean; text: string }

/** Whole weeks up to today, with the best run and one sentence that says what the picture shows. `marks` must hold every year. */
export function historyView(h: Habit, marks: Marks, today: number, weeks: number): HistoryView {
  const start = weekOf(today, marks.week) - 7 * (weeks - 1), best = bestRun(h, marks, today);
  const days = Array.from({ length: today - start + 1 }, (_, i) => dayView(h, marks, start + i, today));
  const count = (s: DayState) => days.filter((d) => d.state === s).length;
  const says = (n: number, what: string) => (n ? `${what} on ${n} ${n === 1 ? "day" : "days"}` : "");
  const parts = [says(count("done"), "done"), says(count("partly"), "partly done"), says(count("skipped"), "skipped"), says(count("dayoff"), "off"), says(count("notdone"), "not done")].filter(Boolean);
  const text = `${weeks === 1 ? "This week" : `In the last ${weeks} weeks`}: ${wordList(parts) || "nothing marked yet"}.`;
  return {
    habit: habitView(h, marks, today), best: { ...best, text: runText(best) }, from: dateText(start), to: dateText(today), days,
    more: Math.min(h.from, marks.first ?? today) < start, text,
  };
}

/** The days worth drawing: without the empty weeks before the habit began, and never fewer than four weeks. */
export function sinceStart(h: Pick<HistoryView, "days" | "habit">): DayView[] {
  const first = h.days.findIndex((d) => d.date >= h.habit.from || d.amount > 0 || d.state === "skipped"), least = Math.max(0, Math.ceil(h.days.length / 7) - 4);
  return h.days.slice(7 * Math.min(least, Math.floor(Math.max(0, first) / 7)));
}

export const firstYear = (h: Habit, today: number): number => Math.min(yearOf(h.from), yearOf(today));

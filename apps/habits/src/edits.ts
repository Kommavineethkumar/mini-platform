// What a person or the Agent may ask for, checked, and what it does to a habit. Every refusal is a plain sentence that says what
// to do. Pure: the worker reads and writes.
import { AMOUNT_MAX, type Every, type Habit, type HabitView, type Mark, NAME_MAX, num, oneLine, type Pause, type Plan, planOn, pausedOn, pauseOn, plannedPause, stepOf, type Ticker, TICKERS, type TicksWith, UNIT_MAX } from "./core";
import { isStill } from "@mini/sdk/undo";
import { DAY_IDS, dateText, longDate, parseDate, wordList } from "./days";

const problem = (code: string, message: string): Error => Object.assign(new Error(message), { code });
export const invalid = (message: string): Error => problem("invalid_input", message);
export const notFound = (message: string): Error => problem("not_found", message);
export const forbidden = (message: string): Error => problem("forbidden", message);
export const conflict = (message: string): Error => problem("conflict", message);

/** The details of a habit as an action takes them. What is left out keeps its value, or the plain default for a new one. */
export interface Details { name?: string; every?: Every; days?: string[]; times?: number; amount?: number; unit?: string; from?: string; ticksWith?: { app: Ticker | "none"; name?: string } }
export interface Which { id?: string; name?: string }

/** How far back a habit may start, and a day may be marked. */
export const YEARS_BACK = 10;

export function cleanName(v: unknown): string {
  const name = oneLine(v, Number.MAX_SAFE_INTEGER);
  if (!name) throw invalid("Give the habit a name, such as Read or Walk.");
  if ([...name].length > NAME_MAX) throw invalid(`Keep the name to ${NAME_MAX} characters.`);
  return name;
}

function cleanDays(v: unknown): number[] {
  const list = Array.isArray(v) ? v : [];
  const days = list.map((d) => DAY_IDS.findIndex((id) => typeof d === "string" && d.trim().toLowerCase().startsWith(id)));
  if (days.includes(-1)) throw invalid("Name the days as mon, tue, wed, thu, fri, sat or sun.");
  if (!days.length) throw invalid("Choose at least one day of the week.");
  return [...new Set(days)].sort((a, b) => a - b);
}

const wholeNumber = (v: unknown, min: number, max: number, sentence: string): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw invalid(sentence);
  return v;
};

/** How often, from what was asked. Days or a number of times say which kind it is, so `every` may be left out with them. */
function cleanPlan(input: Details, was: Plan | undefined, from: number): Plan {
  const every = input.every ?? (input.days !== undefined ? "days" : input.times !== undefined ? "week" : was?.every ?? "day");
  if (every !== "day" && every !== "days" && every !== "week") throw invalid("Say how often as day (every day), days (chosen weekdays) or week (a number of times a week).");
  const days = every === "days" ? cleanDays(input.days ?? was?.days.map((d) => DAY_IDS[d])) : [];
  const times = every === "week" ? wholeNumber(input.times ?? (was?.times || 3), 1, 7, "Choose between 1 and 7 times a week.") : 0;
  const amount = wholeNumber(input.amount ?? was?.amount ?? 1, 1, AMOUNT_MAX, `The amount for a day is a whole number between 1 and ${num(AMOUNT_MAX)}.`);
  const unit = input.unit === undefined ? was?.unit ?? "" : oneLine(input.unit, Number.MAX_SAFE_INTEGER);
  if ([...unit].length > UNIT_MAX) throw invalid(`Keep what you count to ${UNIT_MAX} characters, such as glasses or minutes.`);
  return days.length === 7 ? { from, every: "day", days: [], times: 0, amount, unit } : { from, every, days, times, amount, unit };
}

function cleanFrom(v: unknown, today: number): number {
  const from = parseDate(v);
  if (from === null) throw invalid("Give the start date as year, month and day, such as 2026-01-31.");
  if (from < today - 366 * YEARS_BACK) throw invalid(`Choose a start date in the last ${YEARS_BACK} years.`);
  if (from > today + 366) throw invalid("Choose a start date within a year from now.");
  return from;
}

/** The app a habit ticks itself with, from what was asked. The same choice again keeps the day it was made. */
function cleanTicksWith(v: Details["ticksWith"], was: TicksWith | undefined, today: number): { ticksWith?: TicksWith } {
  if (v === undefined) return was ? { ticksWith: was } : {};
  if (v?.app === "none") return {};
  const app = TICKERS.find((t) => t === v?.app), name = oneLine(v?.name, Number.MAX_SAFE_INTEGER);
  if (!app) throw invalid("A habit can tick itself with flashcards, focus or workouts. Say none to tick it yourself.");
  if (app === "workouts" && name) throw invalid("Habits only hears on which days you worked out, so with workouts there is no name to go by. Leave the name out.");
  if ([...name].length > NAME_MAX) throw invalid(`Keep what the name has in it to ${NAME_MAX} characters.`);
  return { ticksWith: was?.app === app && (was.name ?? "") === name ? was : { app, ...(name ? { name } : {}), since: today } };
}

/** What a form changed of `was`, the habit as it was when it opened: the rest may have been changed somewhere else since. How often goes as a whole. */
export function editedIn(form: Details, was: Pick<HabitView, "name" | "every" | "days" | "times" | "amount" | "unit" | "from" | "ticksWith">): Details {
  const { name, every, days, times, amount, unit, from, ticksWith } = form, by = every === "days" ? [...(days ?? [])].sort().join() === [...was.days].sort().join() : every !== "week" || times === was.times;
  return {
    ...(name === was.name ? {} : { name }), ...(every === was.every && by ? {} : { every, ...(days ? { days } : {}), ...(times === undefined ? {} : { times }) }), ...(amount === was.amount ? {} : { amount }), ...(unit === was.unit ? {} : { unit }), ...(from === was.from ? {} : { from }),
    ...((ticksWith?.app ?? "none") === (was.ticksWith?.app ?? "none") && (ticksWith?.name ?? "") === (was.ticksWith?.name ?? "") ? {} : { ticksWith: ticksWith ?? { app: "none" as const } }),
  };
}

export function newHabit(input: Details, id: string, today: number, now: number): Habit {
  const name = cleanName(input.name), from = input.from === undefined ? today : cleanFrom(input.from, today);
  return { id, name, from, plans: [cleanPlan(input, undefined, from)], pauses: [], ...cleanTicksWith(input.ticksWith, undefined, today), created: now };
}

const samePlan = (a: Plan, b: Plan) => a.every === b.every && a.times === b.times && a.amount === b.amount && a.unit === b.unit && a.days.join() === b.days.join();

/** A change of details. A new rule holds from today, so the days before it are still judged by the one they had. */
export function edited(h: Habit, input: Details, today: number): Habit {
  const name = input.name === undefined ? h.name : cleanName(input.name);
  const from = input.from === undefined || parseDate(input.from) === h.from ? h.from : cleanFrom(input.from, today);
  const last = h.plans[h.plans.length - 1] as Plan;
  const plan = cleanPlan(input, last, Math.max(today, from));
  let plans = h.plans;
  if (!samePlan(plan, last)) {
    const kept = plans.filter((p) => p.from < plan.from);
    // A habit that starts today or later has no days under the old rule.
    plans = from >= today || !kept.length ? [plan] : [...kept, plan];
  }
  const { ticksWith, ...rest } = h;
  return { ...rest, name, from, plans, ...cleanTicksWith(input.ticksWith, ticksWith, today) };
}

/** Off from today until it is taken up again. */
export function paused(h: Habit, on: boolean, today: number): Habit {
  // Started again before a planned pause began: the pause is called off.
  if (!on && !pausedOn(h, today)) return plannedPause(h, today) ? { ...h, pauses: h.pauses.filter((p) => p.from <= today) } : h;
  if (on && pausedOn(h, today)) return h;
  if (on) return { ...h, pauses: [...h.pauses.filter((p) => p.from < today), { from: today }] };
  // A pause that began today leaves nothing behind.
  return { ...h, pauses: h.pauses.flatMap((p) => (p.to !== undefined && p.to <= today ? [p] : p.from > today ? [p] : p.from === today ? [] : [{ from: p.from, to: today }])) };
}

/** A day a pause begins or ends on, which is still to come. */
function dayToCome(v: unknown, today: number): number {
  const day = parseDate(v);
  if (day === null) throw invalid("Give the day as year, month and day, such as 2026-01-31.");
  if (day <= today) throw invalid("Choose a day that is still to come.");
  if (day > today + 366) throw invalid("Choose a day within a year.");
  return day;
}

/** Off from today, or from when it was paused already, up to `until`, the first day it counts again. A planned pause that begins after that stays. */
export function pausedUntil(h: Habit, until: unknown, today: number): Habit {
  const to = dayToCome(until, today), now = pauseOn(h, today);
  return { ...h, pauses: [...h.pauses.filter((p) => p !== now && (p.from < today || p.from >= to)), { from: now?.from ?? today, to }].sort((a, b) => a.from - b.from) };
}

/** Off from a later day, up to `until` or until it is started again. One pause is planned at a time: a new one takes its place. */
export function pausedFrom(h: Habit, first: unknown, until: unknown, today: number): Habit {
  if (parseDate(first) === today) return until === undefined ? paused(h, true, today) : pausedUntil(h, until, today);
  const from = dayToCome(first, today), to = until === undefined ? undefined : dayToCome(until, today);
  if (to !== undefined && to <= from) throw invalid("The day it counts again comes after the first day off.");
  if (h.stopped !== undefined) throw invalid(`“${h.name}” is stopped, so there is nothing to pause.`);
  if (pauseOn(h, from) && pausedOn(h, today)) throw invalid(`“${h.name}” is paused then already. Start it again first, or give only the day it counts again.`);
  return { ...h, pauses: [...h.pauses.filter((p) => p.from <= today), { from, ...(to === undefined ? {} : { to }) }] };
}

/** No longer tracked, with everything kept; taken up again, the time between counts as a pause, so a run is still there. */
export function stopped(h: Habit, on: boolean, today: number): Habit {
  if (on === (h.stopped !== undefined)) return h;
  if (on) return { ...h, stopped: today };
  const { stopped: since, ...rest } = h;
  if (since === undefined) return h;
  // Taken up again on the same day: as if it was never stopped, still paused if it was.
  if (since === today) return rest;
  // One that was planned for a day still to come has not begun, and stays planned.
  const open = h.pauses.find((p) => p.to === undefined && p.from <= today);
  const from = Math.min(open?.from ?? since, since);
  const ended = h.pauses.filter((p) => p !== open);
  return { ...rest, pauses: [...ended, { from, to: today }].sort((a, b) => a.from - b.from) };
}

/** The one habit meant. An exact name wins over a part of one; when several fit, the answer names them. */
export function findHabit(habits: readonly Habit[], which: Which): Habit {
  if (typeof which.id === "string" && which.id) {
    const h = habits.find((x) => x.id === which.id);
    if (!h) throw notFound("That habit is not there any more.");
    return h;
  }
  const asked = oneLine(which.name, 200).toLowerCase();
  if (!asked) throw invalid("Say which habit, by its name or its id.");
  const exact = habits.filter((h) => h.name.toLowerCase() === asked);
  // One still tracked comes before a stopped one of the same name.
  const same = exact.length > 1 ? exact.filter((h) => h.stopped === undefined) : exact;
  const fits = same.length ? same : exact.length ? exact : habits.filter((h) => h.name.toLowerCase().includes(asked));
  const [only, second] = fits;
  if (!only) throw notFound(habits.length ? `No habit is called “${oneLine(which.name, NAME_MAX)}”. You have ${wordList(habits.slice(0, 10).map((h) => h.name))}.` : "You have no habits yet. Add one first.");
  if (second) {
    throw invalid(exact.length ? `Several habits are called ${only.name}. Say which one by its id.` : `“${oneLine(which.name, NAME_MAX)}” fits ${wordList(fits.slice(0, 10).map((h) => h.name))}. Say which one.`);
  }
  return only;
}

/** Two habits with one name could not be told apart, so a name is used once. */
export function checkNameFree(habits: readonly Habit[], h: Habit): void {
  const same = habits.find((x) => x.id !== h.id && x.name.toLowerCase() === h.name.toLowerCase());
  if (same) throw conflict(same.stopped === undefined ? `You already have a habit called ${same.name}. Give this one another name.` : `You stopped tracking ${same.name}. Start it again from Stopped habits, or give this one another name.`);
}

/** The day a tick or a skip is for: today, or one that has been. */
export function cleanDay(v: unknown, today: number): number {
  if (v === undefined) return today;
  const day = parseDate(v);
  if (day === null) throw invalid("Give the day as year, month and day, such as 2026-01-31.");
  if (day > today) throw invalid("That day has not come yet. Choose today or a day before it.");
  if (day < today - 366 * YEARS_BACK) throw invalid(`Choose a day in the last ${YEARS_BACK} years.`);
  return day;
}

export interface TickInput { done?: boolean; amount?: number; add?: number; /** With `add`: the day was skipped before, and is again unless it is done. Only a way back asks for it. */ skip?: boolean }

/**
 * The day after a tick. With nothing said, a habit that counts an amount goes up by one step (stepOf) and any other is done. Whatever is ticked
 * is no longer skipped.
 */
export function ticked(h: Habit, day: number, was: Mark, input: TickInput): Mark {
  if (h.stopped !== undefined && day >= h.stopped) throw conflict(`You stopped tracking ${h.name}. Start it again to tick it.`);
  const goal = planOn(h, day).amount;
  if (input.done === false) return { n: 0, skip: false };
  if (typeof input.amount === "number" && input.amount > AMOUNT_MAX) throw invalid(`The amount for a day is at most ${num(AMOUNT_MAX)}.`);
  if (input.amount !== undefined) return { n: wholeNumber(input.amount, 0, AMOUNT_MAX, "The amount is a whole number, 0 or more."), skip: false };
  if (input.add !== undefined) {
    const n = Math.min(AMOUNT_MAX, Math.max(0, was.n + wholeNumber(input.add, -AMOUNT_MAX, AMOUNT_MAX, `The number to add is a whole number of at most ${num(AMOUNT_MAX)}.`)));
    return { n, skip: input.skip === true && n < goal };
  }
  if (input.done === true || goal === 1) return { n: Math.max(was.n, goal), skip: false };
  return { n: Math.min(AMOUNT_MAX, was.n + stepOf(goal)), skip: false };
}

/** The day skipped, or no longer. Part of an amount stays, so taking the skip back shows it again; a tick is replaced. */
export function skipped(h: Habit, day: number, was: Mark, on: boolean, today: number): Mark {
  if (!on) return { ...was, skip: false };
  if (day < h.from) throw invalid(`${h.name} started on ${longDate(h.from, today)}, so there is nothing to skip before it.`);
  if (h.stopped !== undefined && day >= h.stopped) throw conflict(`You stopped tracking ${h.name}. Start it again first.`);
  return { n: was.n >= planOn(h, day).amount ? 0 : was.n, skip: true };
}

/** How to take a change back (CONTRACT, "Undo from the bar"): one of Habits' own actions with its input. */
export interface Undo { action: string; input: Record<string, unknown>; title: string }
/**
 * The way back from a tick or a skip, from what was marked before: a skip takes the place of a tick, and part of an amount is not
 * nothing. What was counted is taken off again, so what was added since stays. Null when it was so already.
 */
export function backTo(h: Habit, date: string, was: Mark, now: Mark, counted: boolean): Undo | null {
  if (was.n === now.n && was.skip === now.skip) return null;
  const on = { id: h.id, date }, title = `Put “${h.name}” back as it was`;
  if (was.skip !== now.skip && (was.skip || was.n === now.n)) return { action: "habits.skip.v1", input: { ...on, skip: was.skip }, title };
  return { action: "habits.tick.v1", input: { ...on, ...(counted ? { add: was.n - now.n } : { amount: was.n }) }, title };
}

/** What a change of a habit may say, besides which one: its details, and whether it is paused or tracked. */
export interface Change extends Details { paused?: boolean; pausedUntil?: string; pausedFrom?: string | null; stopped?: boolean }

export function changed(h: Habit, input: Change, today: number): Habit {
  const { paused: pause, pausedUntil: until, pausedFrom: first, stopped: stop, ...details } = input;
  let next = Object.keys(details).length ? edited(h, details, today) : h;
  if (typeof stop === "boolean") next = stopped(next, stop, today);
  if (typeof pause === "boolean") next = paused(next, pause, today);
  if (first === null) next = { ...next, pauses: next.pauses.filter((p) => p.from <= today) };
  if (first != null) next = pausedFrom(next, first, until, today);
  else if (until !== undefined) next = pausedUntil(next, until, today);
  return next;
}

/** What a person would see of a habit: a rule or a pause kept in two pieces is one, and since when an app ticks it is not shown. */
function seen(h: Habit): string {
  const plans = h.plans.filter((p, i) => !i || !samePlan(p, h.plans[i - 1] as Plan)).map((p, i) => ({ ...p, from: i ? p.from : h.from }));
  const pauses: Pause[] = [];
  for (const p of [...h.pauses].sort((a, b) => a.from - b.from)) {
    const last = pauses[pauses.length - 1];
    if (last?.to !== undefined && last.to >= p.from) pauses[pauses.length - 1] = { from: last.from, ...(p.to === undefined ? {} : { to: p.to }) };
    else pauses.push({ ...p });
  }
  return JSON.stringify([h.name, h.from, plans.map((p) => [p.from, p.every, p.days, p.times, p.amount, p.unit]), pauses.map((p) => [p.from, p.to]), h.stopped, h.ticksWith?.app, h.ticksWith?.name]);
}

/** The parts of a habit that a change is about, each as it stands now. */
export function heldBy(h: Habit): Record<string, unknown> {
  const p = h.plans[h.plans.length - 1] as Plan;
  return { name: h.name, from: h.from, plan: [p.every, p.days, p.times, p.amount, p.unit], ticksWith: [h.ticksWith?.app, h.ticksWith?.name], stopped: h.stopped !== undefined, pauses: h.pauses.map((x) => [x.from, x.to]) };
}

/** The pause of `h` as a change gives it, from today or from the day it begins. */
const pauseAsked = (p: Pause, today: number, now: Habit): Change => {
  const until = p.to === undefined ? {} : { pausedUntil: dateText(p.to) };
  if (p.from > today) return { pausedFrom: dateText(p.from), ...until };
  return p.to === undefined ? (pausedOn(now, today) ? { paused: false, pausedFrom: dateText(today) } : { paused: true }) : until;
};

/**
 * The way back from a change of a habit. It is tried first, so it is only offered when it does put the habit back: undefined when one
 * more change cannot. Null when it was so already.
 */
export function changedBack(was: Habit, now: Habit, today: number): Undo | null | undefined {
  if (seen(was) === seen(now)) return null;
  const old = heldBy(was), expected = Object.fromEntries(Object.entries(heldBy(now)).filter(([k, v]) => !isStill({ [k]: v }, old)));
  const input: Change = {}, plan = was.plans[was.plans.length - 1] as Plan, nowPlan = now.plans[now.plans.length - 1] as Plan;
  if (was.name !== now.name) input.name = was.name;
  if (was.from !== now.from) input.from = dateText(was.from);
  if (!samePlan(plan, nowPlan)) Object.assign(input, { every: plan.every, ...(plan.every === "days" ? { days: plan.days.map((d) => DAY_IDS[d]) } : plan.every === "week" ? { times: plan.times } : {}), amount: plan.amount, unit: plan.unit });
  if (was.ticksWith?.app !== now.ticksWith?.app || was.ticksWith?.name !== now.ticksWith?.name) input.ticksWith = was.ticksWith ? { app: was.ticksWith.app, ...(was.ticksWith.name ? { name: was.ticksWith.name } : {}) } : { app: "none" };
  if ((was.stopped === undefined) !== (now.stopped === undefined)) input.stopped = was.stopped !== undefined;
  const pause = pauseOn(was, today), later = plannedPause(was, today);
  const pauses: Change[] = [{}, ...(pause ? [pauseAsked(pause, today, now)] : []), ...(later ? [pauseAsked(later, today, now), { paused: false, ...pauseAsked(later, today, now) }] : []), { paused: false }, { pausedFrom: null }, ...(pause ? [{ ...pauseAsked(pause, today, now), pausedFrom: null }] : [])];
  for (const p of pauses) {
    const asked = { ...input, ...p };
    try {
      const back = changed(now, asked, today);
      // Stopped again, it is stopped from today: the days between were days off either way.
      if (seen(back) === seen(was) || (input.stopped === true && back.name === was.name)) return { action: "habits.update.v1", input: { id: was.id, ...asked, expected }, title: `Put “${was.name}” back as it was` };
    } catch { /* not one that is taken */ }
  }
  return undefined;
}

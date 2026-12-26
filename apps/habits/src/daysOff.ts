// Days off that a person plans: a holiday, a trip, a week in bed. For all habits or a few, for one day or many, ahead or after the
// fact. Nothing is asked on them and no run ends there. Pure: the worker reads and writes.
import { isStill } from "@mini/sdk/undo";
import { type Habit, NAME_MAX, oneLine } from "./core";
import { dateText, longDate, parseDate, wordList } from "./days";
import { conflict, findHabit, invalid, notFound, type Undo } from "./edits";

/** `from` and `to` are both days off. `habits` is left out for all of them, those added later included. */
export interface DaysOff { id: string; from: number; to: number; name: string; habits?: string[] }
/** What an action takes. `habits`: names or ids. */
export interface DaysOffInput { id?: string; from?: string; to?: string; name?: string; habits?: string[]; /** What the change that this takes back left. */ expected?: Record<string, unknown> }
export interface DaysOffView { id: string; from: string; to: string; days: number; name: string; habits: { id: string; name: string }[]; all: boolean; when: "now" | "ahead" | "past"; text: string }

export const DAYS_OFF_MAX = 200, LENGTH_MAX = 92, BACK_MAX = 366, AHEAD_MAX = 366;

const isRow = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export function readDaysOff(v: unknown): DaysOff | null {
  if (!isRow(v)) return null;
  const id = oneLine(v.id, 60), from = parseDate(v.from), to = parseDate(v.to), habits = Array.isArray(v.habits) ? v.habits.filter((h): h is string => typeof h === "string" && !!h) : undefined;
  if (!id || from === null || to === null || to < from || (Array.isArray(v.habits) && !habits?.length)) return null;
  return { id, from, to, name: oneLine(v.name, NAME_MAX), ...(habits ? { habits } : {}) };
}
export const storeDaysOff = (d: DaysOff): Record<string, unknown> => ({ id: d.id, from: dateText(d.from), to: dateText(d.to), ...(d.name ? { name: d.name } : {}), ...(d.habits ? { habits: d.habits } : {}) });

const entries = (stored: unknown): unknown[] => (isRow(stored) && Array.isArray(stored.list) ? stored.list : []);
export const daysOffIn = (stored: unknown): DaysOff[] => entries(stored).map(readDaysOff).filter((d) => d !== null).sort((a, b) => a.from - b.from || a.to - b.to);
/** The record with `next` in place of what can be read. What cannot be read stays as it is. */
export function daysOffOver(stored: unknown, next: readonly DaysOff[]): Record<string, unknown> {
  if (stored !== undefined && stored !== null && !(isRow(stored) && Array.isArray(stored.list))) throw conflict("Your days off could not be read. Nothing was changed, and what was kept is still there.");
  return { ...(isRow(stored) ? stored : {}), v: 1, list: [...next.map(storeDaysOff), ...entries(stored).filter((e) => !readDaysOff(e))] };
}

/** The days off that hold for one habit. */
export const restsOf = (list: readonly DaysOff[], id: string): DaysOff[] => list.filter((d) => !d.habits || d.habits.includes(id));

/** "Trip, Friday 1 January to Monday 4 January" */
export function daysOffText(d: Pick<DaysOff, "from" | "to" | "name">, today: number): string {
  const when = d.from === d.to ? longDate(d.from, today) : `${longDate(d.from, today)} to ${longDate(d.to, today)}`;
  return d.name ? `${d.name}, ${when}` : when;
}

/** A line for the top of the first screen: days off that are on, or begin within two weeks. Null for none. */
export function soonText(list: readonly Pick<DaysOffView, "from" | "to" | "when" | "all">[], today: number): string | null {
  const day = (v: string) => longDate(parseDate(v) ?? today, today), next = list.find((d) => d.when !== "past");
  if (!next || (parseDate(next.from) ?? today) > today + 14) return null;
  if (next.when === "now") return next.to === dateText(today) ? null : `Days off until ${day(next.to)}`;
  return next.from === next.to ? `Day off on ${day(next.from)}` : `Days off from ${day(next.from)}`;
}

export function daysOffView(d: DaysOff, habits: readonly Pick<Habit, "id" | "name">[], today: number): DaysOffView {
  const some = habits.filter((h) => !d.habits || d.habits.includes(h.id)).map(({ id, name }) => ({ id, name }));
  return {
    id: d.id, from: dateText(d.from), to: dateText(d.to), days: d.to - d.from + 1, name: d.name, habits: some, all: !d.habits,
    when: d.to < today ? "past" : d.from > today ? "ahead" : "now", text: `${daysOffText(d, today)}, for ${d.habits ? wordList(some.map((h) => h.name)) || "habits that are gone" : "all habits"}`,
  };
}

function cleanDate(v: unknown, what: string): number {
  const day = parseDate(v);
  if (day === null) throw invalid(`Give the ${what} as year, month and day, such as 2026-01-31.`);
  return day;
}

/** New days off, or `was` with what the input changes. */
export function planDaysOff(input: DaysOffInput, was: DaysOff | undefined, habits: readonly Habit[], id: string, today: number): DaysOff {
  const from = input.from === undefined ? was?.from ?? today : cleanDate(input.from, "first day off"), to = input.to === undefined ? Math.max(from, was?.to ?? from) : cleanDate(input.to, "last day off");
  if (to < from) throw invalid("The last day off comes after the first one, or is the same day.");
  if (from < today - BACK_MAX) throw invalid("Choose a first day off in the last year.");
  if (to > today + AHEAD_MAX) throw invalid("Choose days off within a year from now.");
  if (to - from + 1 > LENGTH_MAX) throw invalid(`Days off can be up to ${LENGTH_MAX} days long. For longer, pause the habits instead.`);
  const name = input.name === undefined ? was?.name ?? "" : oneLine(input.name, Number.MAX_SAFE_INTEGER);
  if ([...name].length > NAME_MAX) throw invalid(`Keep what it is for to ${NAME_MAX} characters.`);
  if (input.habits !== undefined && !Array.isArray(input.habits)) throw invalid("Give the habits as a list of names or ids, or leave them out for all habits.");
  // An empty list is all of them: days off for nothing would be no days off.
  const some = input.habits === undefined ? was?.habits : input.habits.length ? [...new Set(input.habits.map((h) => (was?.habits?.includes(h) ? h : habits.find((x) => x.id === h)?.id ?? findHabit(habits, { name: h }).id)))] : undefined;
  return { id: was?.id ?? id, from, to, name, ...(some ? { habits: some } : {}) };
}

const held = (d: DaysOff) => ({ from: dateText(d.from), to: dateText(d.to), name: d.name, habits: d.habits ?? [] });
const same = (a: DaysOff, b: DaysOff) => JSON.stringify(held(a)) === JSON.stringify(held(b));

/** The list after a change, with what was set and the way back. */
export function setDaysOff(list: readonly DaysOff[], input: DaysOffInput, habits: readonly Habit[], newId: string, today: number): { list: DaysOff[]; set: DaysOff; undo: Undo | null } {
  const was = input.id === undefined ? undefined : list.find((d) => d.id === input.id);
  if (input.id !== undefined && !was) throw notFound("Those days off are not there any more.");
  if (was && !isStill(input.expected, held(was))) throw conflict("Those days off were changed again since, so they were left as they are.");
  const set = planDaysOff(input, was, habits, newId, today), known = was ? undefined : list.find((d) => same(d, set));
  // Asked for twice, they are there once.
  if (known || (was && same(was, set))) return { list: [...list], set: known ?? set, undo: null };
  if (!was && list.length >= DAYS_OFF_MAX) throw conflict(`Habits keeps up to ${DAYS_OFF_MAX} days off. Remove some first.`);
  return {
    list: was ? list.map((d) => (d === was ? set : d)) : [...list, set], set,
    undo: was ? { action: "habits.daysoff.set.v1", input: { id: was.id, ...held(was), expected: held(set) }, title: "Put the days off back as they were" } : { action: "habits.daysoff.remove.v1", input: { id: set.id }, title: `Remove the days off “${daysOffText(set, today)}”` },
  };
}

export function removeDaysOff(list: readonly DaysOff[], id: unknown, habits: readonly Pick<Habit, "id">[], today: number): { list: DaysOff[]; gone: DaysOff; undo: Undo | null } {
  const gone = list.find((d) => d.id === id);
  if (!gone) throw notFound("Those days off are not there any more.");
  // Those deleted since cannot be named again. When none is left, there is nothing to bring the days off back for.
  const some = gone.habits?.filter((h) => habits.some((x) => x.id === h));
  return { list: list.filter((d) => d !== gone), gone, undo: some && !some.length ? null : { action: "habits.daysoff.set.v1", input: { ...held(gone), habits: some ?? [] }, title: `Bring back the days off “${daysOffText(gone, today)}”` } };
}

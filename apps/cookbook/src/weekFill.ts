// Planning the empty days of one's own week around what else is on: which dish goes on which day, and what is said about it. A busy
// evening gets a dish that is quick enough or stays empty, what is planned already stays as it is, and a dish that names a food
// the person said to leave out is never picked. Pure.
import { dayInWords } from "./days";
import { type DishRow, flat, minutesText } from "./dish";
import type { MealOut } from "./plan";
import { counted, listed } from "./sentences";

/** How long a dinner may take on a busy evening when nobody said. */
export const BUSY_MINUTES = 30;
/** How far back a dish counts as cooked lately. */
export const PAST_DAYS = 28;
/** Names given in one answer; the rest are counted. */
export const NAMES_MAX = 20;

/** Tags of what is no dinner by itself. */
const NO_DINNER = new Set(["dessert", "sweet", "cake", "baking", "breakfast", "snack", "drink", "side", "side dish", "sauce", "dip", "chutney", "pickle"]);
export const isDinner = (r: Pick<DishRow, "tags">): boolean => !r.tags.some((t) => NO_DINNER.has(flat(t).trim()) || NO_DINNER.has(flat(t).trim().replace(/s$/, "")));

/** What was cooked longest ago comes first, and before it what was not planned lately at all. */
export const inTurn = (rows: readonly DishRow[], last: ReadonlyMap<string, string>): DishRow[] => {
  const day = (r: DishRow): string => last.get(r.id) ?? "", name = (r: DishRow): string => flat(r.name);
  return [...rows].sort((a, b) => (day(a) !== day(b) ? (day(a) < day(b) ? -1 : 1) : name(a) < name(b) ? -1 : 1));
};

export interface Empty { date: string; when: string; why: string }
export interface Choice { picks: { date: string; dish: string }[]; empty: Empty[] }
/** A dish for each day, each dish once. The days with the least time choose first, so that a quick dish is not used up on a free evening. */
export function choose(days: readonly string[], busy: ReadonlyMap<string, number>, rows: readonly DishRow[], today: string): Choice {
  const free = [...rows], time = (d: string): number => busy.get(d) ?? Number.POSITIVE_INFINITY, picks: Choice["picks"] = [], empty: Empty[] = [];
  for (const date of [...days].sort((a, b) => (time(a) === time(b) ? (a < b ? -1 : 1) : time(a) - time(b)))) {
    const most = busy.get(date), at = free.findIndex((r) => most === undefined || (r.minutes !== null && r.minutes <= most));
    const [r] = at < 0 ? [] : free.splice(at, 1);
    if (r) { picks.push({ date, dish: r.id }); continue; }
    const untimed = most === undefined ? 0 : free.filter((x) => x.minutes === null).length;
    empty.push({ date, when: dayInWords(date, today), why: most === undefined ? "There is no other dish to pick." : `No other dish is known to take ${minutesText(most)} or less.${untimed ? ` ${counted(untimed, "dish has", "dishes have")} no time written down.` : ""}` });
  }
  const byDay = (a: { date: string }, b: { date: string }): number => (a.date < b.date ? -1 : 1);
  return { picks: picks.sort(byDay), empty: empty.sort(byDay) };
}

export interface FilledMeal extends Pick<MealOut, "id" | "date" | "name" | "dish" | "servings" | "minutes"> { when: string }
export interface KeptMeal { date: string; when: string; name: string; minutes: number | null; /** Foods to leave out that it names. */ names: string[]; /** It takes longer than there is time for that evening. */ tooLong: boolean }
export interface Filled {
  planned: FilledMeal[]; kept: KeptMeal[]; empty: Empty[];
  /** What was looked for. */ avoid: string[]; leftOut: { name: string; names: string[] }[];
  /** Dishes without ingredients: nobody can tell what is in them. */ unchecked: string[];
}

const some = (names: readonly string[], max = 4): string => (names.length > max ? `${names.slice(0, max).join(", ")} and ${names.length - max} more` : listed(names));
/** All of it in a few sentences. What the person has to look at themselves is never cut out. */
export function filledText(f: Filled, shopping: string): string {
  const warn = f.kept.filter((k) => k.names.length), long = f.kept.filter((k) => k.tooLong);
  return [
    f.planned.length ? `Planned ${f.planned.map((m) => `${m.name} (${m.when})`).join(", ")}.` : "No dinner was planned.",
    f.kept.length ? `Kept what was there: ${some(f.kept.map((k) => `${k.name} (${k.when})`), 7)}.` : "",
    ...warn.map((k) => `Look at ${k.name} (${k.when}): it names ${listed(k.names)}.`),
    ...long.map((k) => `${k.name} takes ${minutesText(k.minutes ?? 0)}, and ${k.when} is a busy evening.`),
    ...f.empty.map((e) => `Nothing for ${e.when}: ${e.why.charAt(0).toLowerCase()}${e.why.slice(1)}`),
    f.leftOut.length ? `Not picked, because of ${listed([...new Set(f.leftOut.flatMap((d) => d.names))])}: ${some(f.leftOut.map((d) => d.name))}.` : "",
    f.unchecked.length ? `Not picked, because no ingredients are written down: ${some(f.unchecked)}.` : "",
    shopping,
    f.avoid.length && f.planned.length ? `Mini looked for ${listed(f.avoid)} by name and can miss some, so check the labels.` : "",
  ].filter(Boolean).join(" ");
}

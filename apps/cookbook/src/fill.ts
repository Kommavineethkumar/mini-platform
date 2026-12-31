// Which of the team's dishes to suggest for the days of the shared week that have nothing yet: the rules, without a page or a room.
// It only suggests. Someone looks at it, takes another dish or leaves a day out, and then plans them.
import { dayInWords } from "./days";
import type { Dinner, PlannedWeek } from "./dinners";
import { flat, minutesText } from "./dish";
import { clashes, type Eater } from "./notEaten";
import type { TeamRow } from "./teamDishes";

export interface Idea { id: string; name: string; serves: number; /** Why it is here: who would like it, or when it was last planned. */ why: string }
/** `apart`: how many dishes were left out because someone here does not eat something in them. */
export interface Ideas { ideas: Idea[]; apart: number }

/** The days from today on that nobody planned anything for. */
export const emptyDays = (week: Pick<PlannedWeek, "days">, today: string): string[] => week.days.filter((d) => d.date >= today && !d.meals.length).map((d) => d.date);

/** The day each dish was last planned for, also when it was planned from someone's own cookbook under the same name. */
function lastDays(rows: readonly TeamRow[], dinners: readonly Dinner[]): Map<string, string> {
  const byId = new Map<string, string>(), byName = new Map<string, string>(), later = (m: Map<string, string>, k: string, day: string): void => { if (day > (m.get(k) ?? "")) m.set(k, day); };
  for (const d of dinners) { if (d.from) later(byId, d.from, d.date); later(byName, flat(d.name), d.date); }
  const last = new Map(rows.map((r) => [r.id, byId.get(r.id) ?? ""]));
  for (const r of rows) later(last, r.id, byName.get(flat(r.name)) ?? "");
  return last;
}
/** Those that are not planned already. */
const open = (rows: readonly TeamRow[], last: ReadonlyMap<string, string>, today: string): TeamRow[] => rows.filter((r) => (last.get(r.id) ?? "") < today);
/** Is there anything to suggest? Without looking into the dishes, so that a page can ask while it draws. */
export const canFill = (rows: readonly TeamRow[], dinners: readonly Dinner[], today: string): boolean => open(rows, lastDays(rows, dinners), today).length > 0;

/** What most people would like comes first, then what was not planned for the longest time. */
export function ideasFor(rows: readonly TeamRow[], dinners: readonly Dinner[], eaters: readonly Eater[], today: string): Ideas {
  const last = lastDays(rows, dinners), free = open(rows, last, today), fits = free.filter((r) => !clashes(eaters, r).length), day = (r: TeamRow): string => last.get(r.id) ?? "";
  const sorted = [...fits].sort((a, b) => b.wishes.length - a.wishes.length || (day(a) < day(b) ? -1 : day(a) > day(b) ? 1 : flat(a.name) < flat(b.name) ? -1 : 1));
  return {
    apart: free.length - fits.length,
    ideas: sorted.map((r) => ({ id: r.id, name: r.name, serves: r.serves, why: [r.wishText || (day(r) ? `Last planned ${dayInWords(day(r), today)}` : "Not planned yet"), r.minutes ? minutesText(r.minutes) : ""].filter(Boolean).join(" · ") })),
  };
}

/** A dish for each day: the one that was chosen for it, else the next that no other day has. Days after the last dish stay empty. */
export function fill(days: readonly string[], ideas: readonly Idea[], chosen: Readonly<Record<string, string>>): { date: string; idea: Idea }[] {
  const byId = new Map(ideas.map((i) => [i.id, i])), taken = new Set(days.map((d) => chosen[d]).filter((id): id is string => !!id && byId.has(id)));
  return days.flatMap((date) => {
    const own = byId.get(chosen[date] ?? ""), idea = own ?? ideas.find((i) => !taken.has(i.id));
    if (!idea) return [];
    taken.add(idea.id);
    return [{ date, idea }];
  });
}
/** The dish after this one that no day has yet, from the start again after the last. */
export function another(ideas: readonly Idea[], now: string, taken: ReadonlySet<string>): string | undefined {
  const at = ideas.findIndex((i) => i.id === now);
  return [...ideas.slice(at + 1), ...ideas.slice(0, Math.max(at, 0))].find((i) => !taken.has(i.id))?.id;
}

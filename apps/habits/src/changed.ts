// Who shared a habit does it another way now: another name, other days, more or less of it. The others are told once, and each says
// whether their own follows. Nobody's habit changes by itself. Pure.
import type { HabitView } from "./core";
import { type Group, type Link, oftenOf, type SharedHabit, sharedOf } from "./together";

/** `who`: undefined when it was the person, on another computer. `name`, `often`: what is new, where the person's own is not so. */
export interface Change { who?: string; own: HabitView; name?: string; often?: string }

const how = (h: SharedHabit): string => JSON.stringify([h.every, h.every === "days" ? [...h.days].sort() : [], h.every === "week" ? h.times : 0, h.amount, h.unit]);

/** What changed since the person last knew it, less what their own is like already. */
export function changeOf(link: Pick<Link, "made" | "seen">, own: HabitView, group: Pick<Group, "habit" | "from" | "people">): Change | undefined {
  const { seen, made } = link, { habit } = group, mine = sharedOf(own);
  if (made || !seen || own.status === "stopped") return undefined;
  const name = habit.name !== seen.name && habit.name !== mine.name, often = how(habit) !== how(seen) && how(habit) !== how(mine);
  if (!name && !often) return undefined;
  const from = group.people.find((p) => p.id === group.from);
  return { own, ...(from?.me ? {} : { who: from?.name ?? "Someone" }), ...(name ? { name: habit.name } : {}), ...(often ? { often: oftenOf(habit) } : {}) };
}

/** True when there is something new to know the habit by, and nothing in it to ask about. */
export const seenNext = (link: Pick<Link, "made" | "seen">, own: HabitView, habit: SharedHabit): boolean =>
  !link.made && (!link.seen || ((link.seen.name !== habit.name || how(link.seen) !== how(habit)) && !changeOf(link, own, { habit, from: "", people: [] })));

/** Within a sentence: "every day", "3 times a week", "Monday to Friday". */
const within = (often: string): string => often.replace(/^(Every|Once|Twice)\b/, (w) => w.toLowerCase());

export function changedWords({ who, own, name, often }: Change): { theirs: string; yours: string } {
  const does = [name && `${who ? "calls" : "call"} it ${name}`, often && `${who ? "keeps" : "keep"} it ${within(often)}`].filter(Boolean).join(" and ");
  return { theirs: `${who ?? "You"} now ${does}${who ? "" : ", on another computer"}.`, yours: often ? `Yours is ${within(own.howOften)}.` : "" };
}
/** For its line in the list. */
export const changedNote = ({ who, often }: Change): string => `${who ?? "you"} changed ${often ? "how often it is" : "its name"}${who ? "" : " on another computer"}`;

/** What to save so that what changed is as in `from`, and nothing else is touched. */
export function detailsOf(change: Change, from: SharedHabit) {
  const { every, days, times, amount, unit } = from;
  return { ...(change.name === undefined ? {} : { name: from.name }), ...(change.often === undefined ? {} : { every, amount, unit, ...(every === "days" ? { days: [...days] } : {}), ...(every === "week" ? { times } : {}) }) };
}

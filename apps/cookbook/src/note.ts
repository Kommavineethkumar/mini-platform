// The week and the shopping list as a note, for Notes. Pure.
import { dayAndMonth, rangeWords } from "./days";
import { cookingText, type Planned, type PlannedWeek } from "./dinners";
import type { ListOut } from "./worker";

/** "Dal (for 4; Asha cooks, ready about 7:30 PM)". By name, also whose note it is: others may read it. */
const inNote = ({ name, servings, cooks }: Planned): string => { const all = [servings ? `for ${servings}` : "", cooks ? cookingText({ cooks: cooks.people, ready: cooks.ready }, "") : ""].filter(Boolean).join("; "); return all ? `${name} (${all})` : name; };
/** The first line of a note is its title. Days with nothing planned are left out. */
export const weekNote = (w: PlannedWeek): string => [
  `Dinners, ${rangeWords(w.from, w.to, w.today)}`, "",
  ...w.days.filter((d) => d.meals.length).map((d) => `- ${d.weekday} ${dayAndMonth(d.date, w.today)}: ${d.meals.map(inNote).join(", ")}`),
].join("\n");

/** What is still to buy, in its groups, as boxes that can be ticked in the note. */
export const listNote = (l: ListOut, today: string): string => [
  `Shopping list, ${dayAndMonth(today, today)}`,
  ...l.groups.flatMap((g) => {
    const open = g.items.filter((i) => !i.ticked);
    return open.length ? ["", g.name, "", ...open.map((i) => `- [ ] ${i.name}${i.amount ? `, ${i.amount}` : ""}`)] : [];
  }),
].join("\n");

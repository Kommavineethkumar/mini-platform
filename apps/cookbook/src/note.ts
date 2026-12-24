// The week and the shopping list as a note, for Notes. Pure.
import { dayAndMonth, rangeWords } from "./days";
import type { ListOut, WeekOut } from "./worker";

/** The first line of a note is its title. Days with nothing planned are left out. */
export const weekNote = (w: WeekOut): string => [
  `Dinners, ${rangeWords(w.from, w.to, w.today)}`, "",
  ...w.days.filter((d) => d.meals.length).map((d) => `- ${d.weekday} ${dayAndMonth(d.date, w.today)}: ${d.meals.map((m) => `${m.name}${m.servings ? ` (for ${m.servings})` : ""}`).join(", ")}`),
].join("\n");

/** What is still to buy, in its groups, as boxes that can be ticked in the note. */
export const listNote = (l: ListOut, today: string): string => [
  `Shopping list, ${dayAndMonth(today, today)}`,
  ...l.groups.flatMap((g) => {
    const open = g.items.filter((i) => !i.ticked);
    return open.length ? ["", g.name, "", ...open.map((i) => `- [ ] ${i.name}${i.amount ? `, ${i.amount}` : ""}`)] : [];
  }),
].join("\n");

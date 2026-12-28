// The week and the shopping list as a note, for Notes, and the week as a message. Pure.
import { dayAndMonth, rangeWords } from "./days";
import { cookingText, type Planned, type PlannedWeek } from "./dinners";
import type { ListOut } from "./worker";

/** "Dal (for 4; Asha cooks, ready about 7:30 PM; Ben brings salad)". By name, also whose note it is: others may read it. */
const inNote = ({ name, servings, cooks, brings }: Planned): string => { const all = [servings ? `for ${servings}` : "", cooks ? cookingText({ cooks: cooks.people, ready: cooks.ready }, "") : "", brings?.named].filter(Boolean).join("; "); return all ? `${name} (${all})` : name; };
/** "Thursday 24 December: Dal (for 4), Leftovers". Days with nothing planned are left out. */
const dayLines = (w: PlannedWeek): string[] => w.days.filter((d) => d.meals.length).map((d) => `${d.weekday} ${dayAndMonth(d.date, w.today)}: ${d.meals.map(inNote).join(", ")}`);
/** The first line of a note is its title. */
export const weekNote = (w: PlannedWeek): string => [
  `Dinners, ${rangeWords(w.from, w.to, w.today)}`, "",
  ...dayLines(w).map((l) => `- ${l}`),
].join("\n");
/** For a message to someone who does not use Mini. `place`: whose week it is, when it is a team's. */
export const weekText = (w: PlannedWeek, place?: string): string => [`Dinners${place ? ` in ${place}` : ""}, ${rangeWords(w.from, w.to, w.today)}`, "", ...dayLines(w)].join("\n");

/** What is still to buy, in its groups, as boxes that can be ticked in the note. */
export const listNote = (l: { groups: readonly { name: string; items: ListOut["groups"][number]["items"] }[] }, today: string): string => [
  `Shopping list, ${dayAndMonth(today, today)}`,
  ...l.groups.flatMap((g) => {
    const open = g.items.filter((i) => !i.ticked);
    return open.length ? ["", g.name, "", ...open.map((i) => `- [ ] ${i.name}${i.amount ? `, ${i.amount}` : ""}`)] : [];
  }),
].join("\n");

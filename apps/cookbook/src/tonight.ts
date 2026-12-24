// What the morning reminder says of tonight: what the person planned for themselves, the shared dinner they cook, and one that nobody
// cooks yet. Someone else's cooking is no reason for a notice, nor is a dinner this person said they are not in for. Pure.
import { dayInWords } from "./days";
import { cooksText, type Dinner, type DinnersValue, isEatingOut, mine, readDinners } from "./dinners";
import { listed } from "./sentences";
import type { Copy } from "./teamCopy";

/** Names in one sentence; more are counted. */
const NAMED = 3;
/** What Mini takes in one notice is 500. */
const TEXT_MAX = 400;
const names = (all: readonly { name: string }[]): string => listed(all.length > NAMED ? [...all.slice(0, NAMED - 1).map((d) => d.name), `${all.length - NAMED + 1} more`] : all.map((d) => d.name));

/** One sentence for each, and what the notice opens: the shared dinner, or the week. Null when tonight asks nothing of this person. */
export function tonightText(own: readonly { name: string }[], teams: readonly Copy<DinnersValue>[], today: string): { text: string; open: Record<string, string> } | null {
  const tonight = teams.flatMap((c) => readDinners(c.entries).filter((d) => d.date === today).map((d) => ({ ...d, me: c.me, day: c.day })));
  const cook = tonight.filter((d) => mine(d, d.me)), [first] = cook;
  // Whoever cooks tonight already is not asked to cook something else as well.
  const free = cook.length ? [] : tonight.filter((d) => !d.cooks.length && !isEatingOut(d.name) && !d.eats.no.some((p) => p.id === d.me));
  // It is read without the team, so a list that was not open today may have someone by now.
  const read = free.reduce((day, d) => (d.day < day ? d.day : day), today);
  const said = [
    first && `${cook.length === 1 ? cooksText(first.cooks, first.me) : "You cook"} tonight: ${names(cook)}`,
    own.length && `${cook.length ? "In your own week" : "Tonight"}: ${names(own)}`,
    free.length && `Nobody cooks tonight yet${read === today ? "" : `, as of ${dayInWords(read, today)}`}: ${names(free)}`,
  ].filter((s) => typeof s === "string");
  if (!said.length) return null;
  const text = said.join(". "), one = (l: readonly Dinner[]): string => (l.length === 1 && l[0]?.dish ? `dinner:${l[0].id}` : "dinners");
  return { text: text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text, open: cook.length ? { shared: one(cook) } : own.length ? { tab: "week" } : { shared: "dinners" } };
}

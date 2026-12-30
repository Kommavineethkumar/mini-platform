// What the morning reminder says of tonight: what the person planned for themselves, the shared dinner they cook, what they said
// they bring to one, and one that nobody cooks yet. Someone else's cooking is no reason for a notice, nor is a dinner this person said they are not in for. Pure.
import { dayInWords } from "./days";
import { cutTo } from "./dish";
import { cooksText, type Dinner, type DinnersValue, isEatingOut, mine, readDinners, readyText } from "./dinners";
import { listed } from "./sentences";
import type { Copy } from "@mini/sdk/teamCopy";

/** Names in one sentence; more are counted. */
const NAMED = 3;
/** What Mini takes in one notice is 500. */
const TEXT_MAX = 400;
const names = (all: readonly { name: string }[]): string => listed(all.length > NAMED ? [...all.slice(0, NAMED - 1).map((d) => d.name), `${all.length - NAMED + 1} more`] : all.map((d) => d.name));

/** One sentence for each, and what the notice opens: the shared dinner, or the week. Null when tonight asks nothing of this person. */
export function tonightText(own: readonly { name: string }[], teams: readonly Copy<DinnersValue>[], today: string): { text: string; open: Record<string, string> } | null {
  const tonight = teams.flatMap((c) => readDinners(c.entries).filter((d) => d.date === today).map((d) => ({ ...d, me: c.me, day: c.day, looks: c.looks })));
  const cook = tonight.filter((d) => mine(d, d.me)), [first] = cook;
  const brings = tonight.flatMap((d) => d.brings.filter((b) => b.id === d.me).map((b) => ({ d, name: `${b.what} to ${d.name}` })));
  // Whoever cooks tonight already is not asked to cook something else as well.
  // Someone who may only look can not say that they do.
  const free = cook.length ? [] : tonight.filter((d) => !d.looks && !d.cooks.length && !isEatingOut(d.name) && !d.eats.no.some((p) => p.id === d.me));
  // It is read without the team, so a list that was not open today may have someone by now.
  const [read = today] = [today, ...free.map((d) => d.day)].sort();
  const said = [
    first && `${cook.length === 1 ? cooksText(first.cooks, first.me) : "You cook"} tonight: ${names(cook)}`,
    brings.length && `You bring ${names(brings)}${first ? "" : " tonight"}`,
    // Only of one dinner: with several it would not be clear which.
    !first && brings.length === 1 && brings[0]?.d.ready && `It is ${readyText(brings[0].d.ready)}`,
    own.length && `${cook.length || brings.length ? "In your own week" : "Tonight"}: ${names(own)}`,
    free.length && `Nobody cooks tonight yet${read === today ? "" : `, as of ${dayInWords(read, today)}`}: ${names(free)}`,
  ].filter((s) => typeof s === "string");
  if (!said.length) return null;
  const text = said.join(". "), one = (l: readonly Dinner[]): string => (l.length === 1 && l[0]?.dish ? `dinner:${l[0].id}` : "dinners");
  return { text: text.length > TEXT_MAX ? `${cutTo(text, TEXT_MAX - 1)}…` : text, open: cook.length ? { shared: one(cook) } : brings.length ? { shared: one(brings.map((b) => b.d)) } : own.length ? { tab: "week" } : { shared: "dinners" } };
}

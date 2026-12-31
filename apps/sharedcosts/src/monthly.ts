// Costs that come every month, like the rent. Such a cost says on which day it comes, and the next one is made from it when the person
// says so: nothing is written down by itself. The next one's id follows from the first one's and the month, so when two people add it at
// the same moment there is still one. Pure.
import type { EntryOut, GroupFull } from "./answers";
import { addDays, isMonth, monthOf } from "./days";
import { andWords, type Cost, type Entry, isPayment, type Person, type Split } from "./group";

const after = (month: string): string => monthOf(addDays(`${month}-28`, 7));
const lengthOf = (month: string): number => Number(addDays(`${after(month)}-01`, -1).slice(8));
/** The day it comes in a month: the 31st is the last day of a shorter one. */
const dayIn = (month: string, day: number): string => `${month}-${String(Math.min(day, lengthOf(month))).padStart(2, "0")}`;

/** The day a cost of `date` comes on from now on. One that came on the 28th only because February has no 31st still comes on the 31st. */
export const comesOn = (date: string, was?: number): number => (was && dayIn(monthOf(date), was) === date ? was : Number(date.slice(8)));

/** Which cost it goes back to, and the month it stands for: also one that was moved a few days into another. */
function place(c: Pick<Cost, "id" | "date">): { first: string; month: string } {
  const [, first = c.id, own = ""] = /^(.+)-(\d{6})$/.exec(c.id) ?? [], month = `${own.slice(0, 4)}-${own.slice(4)}`;
  return isMonth(month) ? { first, month } : { first: c.id, month: monthOf(c.date) };
}

/** Those in a cost who have left the group: `out` are not in the next one, which is split equally between the others. `still` are, because
 *  they paid or have a part of their own, and who takes that over is not for us to guess. */
export interface Left { out: string[]; still: string[] }
export function leftIn(split: Split | undefined, paid: readonly string[], of: readonly string[], hasLeft: (person: string) => boolean): Left {
  const its = [...new Set([...paid, ...of])].filter(hasLeft);
  return split === "equally" && !paid.some(hasLeft) && !of.every(hasLeft) ? { out: its, still: [] } : { out: [], still: its };
}
export const leftOf = (c: Pick<Cost, "split" | "paid" | "of">, people: readonly Pick<Person, "id" | "hasLeft">[]): Left => leftIn(c.split, c.paid.map(([p]) => p), c.of.map(([p]) => p), (id) => people.some((p) => p.id === id && p.hasLeft));
/** The same on the screen, by name. */
export const leftFrom = (g: Pick<GroupFull, "people">, e: EntryOut): Left => leftIn(e.split, (e.paid ?? []).map((p) => p.person), (e.shares ?? []).map((s) => s.person), (name) => g.people.some((p) => p.name === name && p.hasLeft));
/** Said once the next one is added, with their names. */
export const leftWords = ({ out, still }: Left): string => out.length ? `It is split without ${andWords(out)}, who ${out.length === 1 ? "has" : "have"} left.`
  : still.length ? `${andWords(still)} ${still.length === 1 ? "has left and is" : "have left and are"} still in it: change it if that is not right.` : "";

/** The cost that follows one that comes every month, whoever it is written down by, or null when nothing follows. `people`: the group's. */
export function nextOf({ question: _question, spent: _spent, by: _by, ...c }: Cost, people: readonly Pick<Person, "id" | "hasLeft">[]): Omit<Cost, "at"> | null {
  if (!c.monthly) return null;
  const { first, month } = place(c), next = after(month), { out } = leftOf(c, people);
  return { ...c, of: c.of.filter(([p]) => !out.includes(p)), id: `${first}-${next.replace("-", "")}`, date: dayIn(next, c.monthly) };
}

/** When the next one comes, for each cost that comes every month and is the last of its kind so far, by the cost's id. */
export function comingUp(entries: readonly Entry[]): Map<string, string> {
  const last = new Map<string, { month: string; cost: Cost }>(), out = new Map<string, string>();
  for (const cost of entries) {
    if (isPayment(cost)) continue;
    const { first, month } = place(cost), had = last.get(first);
    if (!had || had.month < month) last.set(first, { month, cost });
  }
  for (const { cost } of last.values()) { const next = nextOf(cost, []); if (next) out.set(cost.id, next.date); }
  return out;
}

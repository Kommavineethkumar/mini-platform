// Costs that come every month, like the rent. Such a cost says on which day it comes, and the next one is made from it when the person
// says so: nothing is written down by itself. The next one's id follows from the first one's and the month, so when two people add it at
// the same moment there is still one. Pure.
import { addDays, isMonth, monthOf } from "./days";
import { type Cost, type Entry, isPayment } from "./group";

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

/** The cost that follows one that comes every month, whoever it is written down by, or null when nothing follows. */
export function nextOf({ question: _question, spent: _spent, by: _by, ...c }: Cost): Omit<Cost, "at"> | null {
  if (!c.monthly) return null;
  const { first, month } = place(c), next = after(month);
  return { ...c, id: `${first}-${next.replace("-", "")}`, date: dayIn(next, c.monthly) };
}

/** When the next one comes, for each cost that comes every month and is the last of its kind so far, by the cost's id. */
export function comingUp(entries: readonly Entry[]): Map<string, string> {
  const last = new Map<string, { month: string; cost: Cost }>(), out = new Map<string, string>();
  for (const cost of entries) {
    if (isPayment(cost)) continue;
    const { first, month } = place(cost), had = last.get(first);
    if (!had || had.month < month) last.set(first, { month, cost });
  }
  for (const { cost } of last.values()) { const next = nextOf(cost); if (next) out.set(cost.id, next.date); }
  return out;
}

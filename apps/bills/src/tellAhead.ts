// "Tell me ahead": how long before a payment the morning reminder says that it is coming, and which ones it has said. Pure.
//
// The person chooses for a bill, or leaves it. Left alone, one that is paid by itself and comes only every half year or less often is
// told a week ahead: nobody remembers the day of an insurance, and once the money is gone it is too late to do anything about it. One
// paid by hand waits in sight until it is paid, and one with a last day to cancel or a free trial is told before that, so those are not
// told a second time unless somebody asks. Each payment is told once: `told` says which.
import { type Bill, byHand, isCancelled, nextPayment, type Term, termNow, toPay } from "./core";
import { addDays, isDay, type Unit } from "./days";

export const TELL_CHOICES: readonly (readonly [number, string])[] = [[0, "Not ahead"], [1, "1 day before"], [3, "3 days before"], [7, "1 week before"], [14, "2 weeks before"], [30, "1 month before"]];
export const tellWords = (days: number): string => TELL_CHOICES.find(([n]) => n === days)?.[1] ?? `${days} days before`;
const USUAL_DAYS = 7;
/** Half a year, in each unit. */
const RARE: Record<Unit, number> = { day: 180, week: 26, month: 6, year: 1 };

/** What holds while nobody chose. */
export const usualTell = (b: Pick<Term, "every" | "unit" | "once"> & { byHand: boolean; decides: boolean }): number =>
  (!b.once && !b.byHand && !b.decides && b.every >= RARE[b.unit] ? USUAL_DAYS : 0);
/** How many days ahead this bill is told; 0 for not at all. */
export function tellDays(b: Bill, today: string): number {
  if (b.tell !== undefined) return b.tell;
  const at = nextPayment(b, today);
  return at ? usualTell({ ...termNow(b, at.date), byHand: byHand(b, at.date), decides: b.cancelDays !== undefined || (b.trial !== undefined && b.trial >= at.date) }) : 0;
}

/** By bill, the payment that was told last. */
export type Told = Record<string, string>;
export function readTold(v: unknown): Told {
  const bills = typeof v === "object" && v !== null ? (v as { bills?: unknown }).bills : undefined;
  return typeof bills === "object" && bills !== null ? Object.fromEntries(Object.entries(bills).filter((e): e is [string, string] => isDay(e[1]))) : {};
}
export interface Coming { id: string; date: string }
/** The payments whose time to be told has come, less those that were. One whose morning was missed, with Mini closed, is still told.
 *  While an earlier payment of the bill waits to be marked paid, the morning speaks of that one, and this one keeps its turn. */
export const comingUp = (bills: readonly Bill[], told: Told, today: string): Coming[] => bills.flatMap((b) => {
  const days = isCancelled(b) || toPay(b, today).length ? 0 : tellDays(b, today), at = days ? nextPayment(b, today) : undefined;
  return at && addDays(at.date, -days) <= today && told[b.id] !== at.date ? [{ id: b.id, date: at.date }] : [];
});
/** With these told as well, and without payments that are over. */
export const nowTold = (told: Told, said: readonly Coming[], today: string) =>
  ({ v: 1, bills: { ...Object.fromEntries(Object.entries(told).filter(([, date]) => date >= today)), ...Object.fromEntries(said.map((c) => [c.id, c.date])) } });

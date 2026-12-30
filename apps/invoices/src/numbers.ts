// Invoice numbers. The person writes one as they like it (2026-001, INV-012, R/7) and the app counts on from there: the last
// group of digits goes up by one and keeps its width. A year in it moves on with the calendar, and counting then starts
// again at 1. No number is ever given twice. Pure.

export const NUMBER_MAX = 40;
const COUNTER = /(\d+)(\D*)$/;
/** A year that stands by itself, before the counter. */
const YEAR = /(?<!\d)(20\d\d)(?!\d)(?=.*\d)/;

/** The same number however it is typed: "inv-012 " is "INV-012". */
export const numberKey = (number: string): string => number.trim().toLowerCase();
export const canCount = (number: string): boolean => COUNTER.test(number);

/** The number after this one: "2026-009" is followed by "2026-010". */
export const after = (number: string): string =>
  number.replace(COUNTER, (_all, digits: string, rest: string) => `${String(BigInt(digits) + 1n).padStart(digits.length, "0")}${rest}`);

/** `next` in this year: with an earlier year in it, the year moves on and counting starts again. */
export function inYear(next: string, year: number): string {
  const was = YEAR.exec(next)?.[1];
  if (was === undefined || Number(was) >= year) return next;
  return next.replace(YEAR, String(year)).replace(COUNTER, (_all, digits: string, rest: string) => `${"1".padStart(digits.length, "0")}${rest}`);
}

/** `next`, or the first after it that nothing has. `used` holds keys (`numberKey`). */
export function freeFrom(next: string, used: ReadonlySet<string>): string {
  let n = next;
  while (used.has(numberKey(n))) n = after(n);
  return n;
}

/** What a number looks like without its counter, and the counter: two numbers of one row have the same look. */
const partsOf = (number: string): { look: string; count: bigint } => { const digits = COUNTER.exec(number)?.[1] ?? "0"; return { look: numberKey(number.replace(COUNTER, (_a, _d, rest: string) => `#${rest}`)), count: BigInt(digits) }; };

/**
 * What the next one gets in `year`: `next`, or the first after it that nothing has. When the year in it moved on, counting goes on
 * from the highest number of the new year, so a gap in it is not filled.
 */
export function upcoming(next: string, year: number, used: ReadonlySet<string>): string {
  const start = inYear(next, year);
  if (start === next) return freeFrom(next, used);
  const { look, count } = partsOf(start);
  let most = count - 1n;
  for (const u of used) { const one = canCount(u) ? partsOf(u) : null; if (one && one.look === look && one.count > most) most = one.count; }
  return freeFrom(start.replace(COUNTER, (_all, digits: string, rest: string) => `${String(most + 1n).padStart(digits.length, "0")}${rest}`), used);
}

/** What comes after `given` was used: one further in the same row, else `next` as it was. The very first invoice sets the row. */
export function nextAfter(given: string, next: string, first: boolean): string {
  if (!canCount(given)) return next;
  const g = partsOf(given), n = partsOf(next);
  return first || (g.look === n.look && g.count >= n.count) ? after(given) : next;
}

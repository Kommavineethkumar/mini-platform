// Invoice numbers. The person writes one as they like it (2026-001, INV-012, R/7) and the app counts on from there: the last
// group of digits goes up by one and keeps its width. A year in it moves on with the calendar (one that goes over two, like
// 2026-27, in April), and counting then starts again at 1. No number is ever given twice. Pure.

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

/** A year that goes over two, before the counter: "2026-27", "2026/2027". */
const OVER_TWO = /(?<!\d)(20\d\d)(\s?[-–/_]\s?)(\d{4}|\d\d)(?!\d)(?=.*\d)/;
/** Where such a year starts in July. Elsewhere it starts in April, as in India. */
const FROM_JULY: ReadonlySet<string> = new Set(["AUD", "BDT", "EGP", "PKR"]);
/** `next` on this day: a year in it moves on as `inYear` says, and one that goes over two when the next such year starts. */
export function onDay(next: string, day: string, currency: string): string {
  const year = Number(day.slice(0, 4)), two = OVER_TWO.exec(next), was = Number(two?.[1]), last = two?.[3] ?? "";
  if (!two || Number(last) !== (was + 1) % 10 ** last.length) return inYear(next, year);
  const starts = Number(day.slice(5, 7)) >= (FROM_JULY.has(currency) ? 7 : 4) ? year : year - 1;
  if (was >= starts) return next;
  return next.replace(OVER_TWO, `${starts}${two[2]}${String(starts + 1).slice(-last.length)}`).replace(COUNTER, (_all, digits: string, rest: string) => `${"1".padStart(digits.length, "0")}${rest}`);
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
 * What the next one gets on `day`: `next`, or the first after it that nothing has. When the year in it moved on, counting goes on
 * from the highest number of the new year, so a gap in it is not filled.
 */
export function upcoming(next: string, day: string, currency: string, used: ReadonlySet<string>): string {
  const start = onDay(next, day, currency);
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

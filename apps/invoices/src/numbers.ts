// Invoice numbers. The person writes one as they like it (2026-001, INV-012, R/7) and the app counts on from there: the last
// group of digits goes up by one and keeps its width. A year in it moves on with the calendar (one that goes over two, like
// 2026-27, in April), and counting then starts again at 1. With the year at the end (7/2026) the number before it counts. No number is ever given twice. Pure.

export const NUMBER_MAX = 40;
const LAST = /^(.*?)(\d+)(\D*)$/s;
/** A year at the end, with the counter as the only number before it: "7/2026", "INV/012/2026-27". */
const YEAR_LAST = /^(\D*)(\d{1,6})(\D{1,3})(20[2-9]\d(?:([-–/_])(\d{4}|\d\d))?\D*)$/;
/** A year that stands by itself. */
const YEAR = /(?<!\d)(20\d\d)(?!\d)/;

const follows = (year: string, other: string): boolean => Number(other) === (Number(year) + 1) % 10 ** other.length;
/** Where the counter stands: what is before it, its digits, and what is after it. */
function counterOf(number: string): { before: string; digits: string; rest: string } | null {
  const y = YEAR_LAST.exec(number), [, start = "", its = "", gap = "", year = "", between, other] = y ?? [];
  // "2026-27" is number 27 of 2026, and "5-2026-27" one more than "5-2026-26".
  if (y && !(its.length === 4 && YEAR.test(its)) && (other === undefined || (gap !== between && follows(year.slice(0, 4), other)))) return { before: start, digits: its, rest: gap + year };
  const [, before, digits, rest] = LAST.exec(number) ?? [];
  return before === undefined || digits === undefined || rest === undefined ? null : { before, digits, rest };
}
/** The number with another count, as wide as it was. */
function recounted(number: string, to: (was: bigint) => bigint): string {
  const c = counterOf(number);
  return c ? `${c.before}${String(to(BigInt(c.digits))).padStart(c.digits.length, "0")}${c.rest}` : number;
}
/** Whether the year at this place is one: it is not the counter itself. */
const isCount = (number: string, at: number): boolean => { const c = counterOf(number); return !!c && at === c.before.length; };

/** The same number however it is typed: "inv-012 " is "INV-012". */
export const numberKey = (number: string): string => number.trim().toLowerCase();
export const canCount = (number: string): boolean => /\d/.test(number);

/** The number after this one: "2026-009" is followed by "2026-010". */
export const after = (number: string): string => recounted(number, (n) => n + 1n);

/** `next` in this year: with an earlier year in it, the year moves on and counting starts again. */
export function inYear(next: string, year: number): string {
  const was = YEAR.exec(next);
  if (!was || isCount(next, was.index) || Number(was[1]) >= year) return next;
  return recounted(next.replace(YEAR, String(year)), () => 1n);
}

/** A year that goes over two: "2026-27", "2026/2027". */
const OVER_TWO = /(?<!\d)(20\d\d)(\s?[-–/_]\s?)(\d{4}|\d\d)(?!\d)/;
/** Where such a year starts in July. Elsewhere it starts in April, as in India. */
const FROM_JULY: ReadonlySet<string> = new Set(["AUD", "BDT", "EGP", "PKR"]);
/** `next` on this day: a year in it moves on as `inYear` says, and one that goes over two when the next such year starts. */
export function onDay(next: string, day: string, currency: string): string {
  const year = Number(day.slice(0, 4)), two = OVER_TWO.exec(next), was = Number(two?.[1]), last = two?.[3] ?? "";
  if (!two || !follows(two[1] ?? "", last) || isCount(next, two.index + two[0].length - last.length)) return inYear(next, year);
  const starts = Number(day.slice(5, 7)) >= (FROM_JULY.has(currency) ? 7 : 4) ? year : year - 1;
  if (was >= starts) return next;
  return recounted(next.replace(OVER_TWO, `${starts}${two[2]}${String(starts + 1).slice(-last.length)}`), () => 1n);
}

/** `next`, or the first after it that nothing has. `used` holds keys (`numberKey`). */
export function freeFrom(next: string, used: ReadonlySet<string>): string {
  let n = next;
  while (used.has(numberKey(n))) n = after(n);
  return n;
}

/** What a number looks like without its counter, and the counter: two numbers of one row have the same look. */
const partsOf = (number: string): { look: string; count: bigint } => { const c = counterOf(number); return { look: numberKey(c ? `${c.before}#${c.rest}` : number), count: BigInt(c?.digits ?? 0) }; };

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
  return freeFrom(recounted(start, () => most + 1n), used);
}

/**
 * What one of an earlier `day` gets, made on `today`: a draft of 31 December that is made in January still goes on from the numbers of its
 * own year, also once the new year has begun to count. Without any number of that year it is one of today's.
 */
export function upcomingOn(next: string, day: string, today: string, currency: string, used: ReadonlySet<string>): string {
  const now = upcoming(next, today, currency, used);
  if (day >= today || onDay(next, day, currency) !== next) return now;
  // Not moved on yet: `next` is of that year, or has none.
  if (onDay(next, today, currency) !== next) return freeFrom(next, used);
  const two = OVER_TWO.exec(next), last = two?.[3] ?? "", one = YEAR.exec(next), year = Number(day.slice(0, 4)), overTwo = !!two && follows(two[1] ?? "", last) && !isCount(next, two.index + two[0].length - last.length);
  const starts = overTwo && Number(day.slice(5, 7)) < (FROM_JULY.has(currency) ? 7 : 4) ? year - 1 : year;
  if (!one || isCount(next, one.index) || Number(one[1]) <= starts) return now;
  const was = overTwo ? next.replace(OVER_TWO, `${starts}${two?.[2]}${String(starts + 1).slice(-last.length)}`) : next.replace(YEAR, String(starts)), { look } = partsOf(was);
  let most: bigint | null = null;
  for (const u of used) { const p = canCount(u) ? partsOf(u) : null; if (p?.look === look && (most === null || p.count > most)) most = p.count; }
  const highest = most;
  return highest === null ? now : freeFrom(recounted(was, () => highest + 1n), used);
}

/** What comes after `given` was used: one further in the same row, else `next` as it was. The very first invoice sets the row. */
export function nextAfter(given: string, next: string, first: boolean): string {
  if (!canCount(given)) return next;
  const g = partsOf(given), n = partsOf(next);
  return first || (g.look === n.look && g.count >= n.count) ? after(given) : next;
}

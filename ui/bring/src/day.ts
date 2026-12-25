// Calendar days as other tools write them in a file. A day is `YYYY-MM-DD`. "03/12/2026" can be read two ways, so which number
// is the day is a question for the whole column: any number above 12 settles it, and otherwise the person is asked. Pure.

export const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const two = (n: number): string => String(n).padStart(2, "0");

/** A day that exists, from 1900 to 2199, or null. */
export function makeDay(year: number, month: number, day: number): string | null {
  if (!(year >= 1900 && year < 2200 && month >= 1 && month <= 12 && day >= 1)) return null;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate() ? `${year}-${two(month)}-${two(day)}` : null;
}

type Parts = { day: string | null } | { a: number; b: number; year: number };

function partsOf(text: string): Parts | null {
  // A time after the day says nothing about the day.
  const t = text.trim().slice(0, 60).replace(/[T ,]+\d{1,2}:\d\d.*$/, "").trim();
  // Two digits: a warranty can end in the next years, everything else has been.
  const full = (y: string): number => (y.length === 2 ? (Number(y) >= 70 ? 1900 : 2000) + Number(y) : Number(y));
  const month = (w: string): number => MONTHS.indexOf(w.slice(0, 3).toLowerCase()) + 1;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t) ?? /^((?:19|20)\d\d)(\d\d)(\d\d)$/.exec(t);
  if (m) return { day: makeDay(Number(m[1]), Number(m[2]), Number(m[3])) };
  m = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d\d)$/.exec(t);
  if (m) {
    const a = Number(m[1]), b = Number(m[3]), year = full(m[4] ?? "");
    // With points between, the day comes first wherever it is written.
    return m[2] === "." ? { day: makeDay(year, b, a) } : { a, b, year };
  }
  m = /^(?:[A-Za-z]{3,9},? )?(\d{1,2})(?:st|nd|rd|th)?[-/ ]([A-Za-z]{3,9})\.?,?[-/ ](\d{4}|\d\d)$/.exec(t);
  if (m) return { day: makeDay(full(m[3] ?? ""), month(m[2] ?? ""), Number(m[1])) };
  m = /^(?:[A-Za-z]{3,9}, )?([A-Za-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/.exec(t);
  if (m) return { day: makeDay(Number(m[3]), month(m[1] ?? ""), Number(m[2])) };
  return null;
}

/** The day this text names, or null when it is not one. `dayFirst` only matters for days like 03/12/2026. */
export function readDay(text: string, dayFirst: boolean): string | null {
  const p = partsOf(text);
  if (!p) return null;
  return "day" in p ? p.day : dayFirst ? makeDay(p.year, p.b, p.a) : makeDay(p.year, p.a, p.b);
}

export interface DayOrder {
  /** True or false when the column itself settles it, null when it does not. */
  dayFirst: boolean | null;
  /** Set when the person should be asked: a day in the column that reads as two different days. */
  unclear?: string;
}

/** Which number is the day in a column of days. */
export function dayOrder(texts: readonly string[]): DayOrder {
  let first = false, second = false, unclear: string | undefined;
  for (const text of texts) {
    const p = partsOf(text);
    if (!p || "day" in p) continue;
    if (p.a > 12) first = true;
    if (p.b > 12) second = true;
    if (p.a !== p.b) unclear ??= text.trim();
  }
  if (first !== second) return { dayFirst: first };
  return unclear === undefined ? { dayFirst: null } : { dayFirst: null, unclear };
}

// Days as other tools write them in a table: 2026-12-24, 24/12/2026, 24.12.26, 24 Dec 2026, Dec 24, 2026, and the same with a
// time after it. `03/12/2026` fits two days, so it is read for a whole column at once: one cell over 12 settles all of them, and
// when none does the caller asks the person. English month names only. Pure.

export interface DayPlace { year: number; month: number; day: number }

const two = (n: number): string => String(n).padStart(2, "0");

/** The day as "2026-12-24", or null when the calendar has no such day. */
export function dayOf(year: number, month: number, day: number): string | null {
  if (!(year >= 1900 && year <= 2199 && month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCMonth() === month - 1 ? `${year}-${two(month)}-${two(day)}` : null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const FULL = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
function monthOf(word: string): number {
  const w = word.toLowerCase().replace(/\.$/, "");
  const at = MONTHS.indexOf(w === "sept" ? "sep" : w);
  return (at >= 0 ? at : FULL.indexOf(w)) + 1;
}

/** A day, or two numbers that fit both ways round, or null when the cell is not a day at all. */
type Read = { date: string | null } | { a: number; b: number; year: number } | null;

/** Two digits: 99 has been, as in day.ts. */
const century = (y: string): number => (y.length === 2 ? (Number(y) >= 70 ? 1900 : 2000) + Number(y) : Number(y));

function readCell(cell: string): Read {
  // A day with its time is short, and a long cell would make the patterns below slow.
  if (cell.length > 60) return null;
  const t = cell.trim().replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+/i, "").replace(/(?:[T\s,]+)\d{1,2}:\d\d.*$/, "").trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t) ?? /^((?:19|20)\d\d)(\d\d)(\d\d)$/.exec(t);
  if (m) return { date: dayOf(Number(m[1]), Number(m[2]), Number(m[3])) };
  m = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d\d)$/.exec(t);
  if (m) {
    const a = Number(m[1]), b = Number(m[3]), year = century(m[4] ?? "");
    // With points between, the day comes first wherever it is written.
    return m[2] === "." ? { date: dayOf(year, b, a) } : { a, b, year };
  }
  m = /^(\d{1,2})(?:st|nd|rd|th)?[-/ ]([a-z]{3,9})\.?,?[-/ ](\d{4}|\d\d)$/i.exec(t);
  if (m && monthOf(m[2] ?? "")) return { date: dayOf(century(m[3] ?? ""), monthOf(m[2] ?? ""), Number(m[1])) };
  m = /^([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/i.exec(t);
  if (m && monthOf(m[1] ?? "")) return { date: dayOf(Number(m[3]), monthOf(m[1] ?? ""), Number(m[2])) };
  return null;
}

/** Whether a cell is written as a day, even one the calendar does not have. */
export const looksLikeDay = (cell: string): boolean => readCell(cell) !== null;

export interface DayColumn {
  /** One for each cell: "2026-12-24", or null when it is not a day. */
  days: (string | null)[];
  /** How two numbers were read. */
  dayFirst: boolean;
  /** A cell that fits both ways when nothing in the column settles it, so the person can be asked. */
  unclear?: { text: string; date: string };
}

/**
 * The days in one column. `dayFirst` is the person's answer; without it the column decides, then `usual` (a guess from where the
 * person is).
 */
export function readDays(cells: readonly string[], dayFirst?: boolean, usual = true): DayColumn {
  const read = cells.map(readCell);
  let firstMust = 0, secondMust = 0, open: { text: string; at: number } | undefined;
  read.forEach((r, i) => {
    if (!r || !("a" in r)) return;
    if (r.a > 12 && r.b <= 12) firstMust++;
    else if (r.b > 12 && r.a <= 12) secondMust++;
    else if (r.a !== r.b && r.a <= 12 && r.b <= 12) open ??= { text: (cells[i] ?? "").trim(), at: i };
  });
  const settled = firstMust !== secondMust;
  const way = dayFirst ?? (settled ? firstMust > secondMust : usual);
  const days = read.map((r) => {
    if (!r) return null;
    if (!("a" in r)) return r.date;
    return way ? dayOf(r.year, r.b, r.a) : dayOf(r.year, r.a, r.b);
  });
  const date = open ? days[open.at] : undefined;
  return { days, dayFirst: way, ...(open && !settled && date ? { unclear: { text: open.text, date } } : {}) };
}

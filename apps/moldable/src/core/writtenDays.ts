// Days as people write them in a sheet, "31/01/2026" or "1/31/2026": which figure is the day is read from the whole column, since
// "03/04/2026" alone does not say. Pure.
const WRITTEN = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})(?:,? +(\d{1,2}):(\d{2})(?::\d{2})?(?: ?([ap])m)?)?$/i;
const two = (n: number) => String(n).padStart(2, "0");

/** 03/04/2026 where this person lives: is the 3 the day? */
function localDayFirst(): boolean {
  const parts = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "numeric" }).formatToParts(new Date(2026, 1, 3)).map((p) => p.type);
  return parts.indexOf("day") < parts.indexOf("month");
}

/** Reads the days of a column as "2026-01-31 09:30", which goes in the order of time. Null unless every value is one, all in the same order. */
export function writtenDays(values: readonly unknown[]): ((value: unknown) => string) | null {
  let dayFirst = false, monthFirst = false;
  for (const v of values) {
    const m = typeof v === "string" ? WRITTEN.exec(v.trim()) : null;
    if (!m) return null;
    const a = Number(m[1]), b = Number(m[3]);
    if (!a || !b || Math.min(a, b) > 12 || Math.max(a, b) > 31) return null;
    if (a > 12 || m[2] === ".") dayFirst = true;
    if (b > 12) monthFirst = true;
  }
  if (!values.length || (dayFirst && monthFirst)) return null;
  const first = dayFirst || (!monthFirst && localDayFirst());
  return (value) => {
    const m = WRITTEN.exec(String(value).trim());
    if (!m) return "";
    const [day, month] = first ? [m[1], m[3]] : [m[3], m[1]];
    const hour = m[7] ? (Number(m[5]) % 12) + (m[7].toLowerCase() === "p" ? 12 : 0) : Number(m[5] ?? 0);
    return `${m[4]}-${two(Number(month))}-${two(Number(day))} ${two(hour)}:${m[6] ?? "00"}`;
  };
}

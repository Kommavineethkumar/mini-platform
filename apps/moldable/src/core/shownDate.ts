// A date in a table, as a person reads it. A script's dates and the ones a service sends come as "2026-01-05T18:30:00.000Z": the
// day is buried between a T, a clock at nought and a Z, and in a zone ahead of London a day made here even says the day before.
// A cell shows the day, and the time only when there is one; the whole value stays in Raw, in what is copied and as the cell's tooltip.

const EXACT = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}):(\d{2})(?:\.\d{1,6})?Z$/;
const two = (n: number) => String(n).padStart(2, "0");

/** "2026-01-05" or "2026-01-05 18:30" for such a moment, in this device's zone; null for any other text. Year first, as in the script. */
export function shownDate(cell: string): string | null {
  const m = EXACT.exec(cell);
  if (!m) return null;
  const at = new Date(cell);
  if (Number.isNaN(at.getTime())) return null;
  // A day sent as midnight in London is that day everywhere.
  if (m[2] === "00:00" && m[3] === "00") return m[1] as string;
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return at.getHours() + at.getMinutes() + at.getSeconds() === 0 ? day : `${day} ${two(at.getHours())}:${two(at.getMinutes())}`;
}

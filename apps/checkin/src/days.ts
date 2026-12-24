// Plain words for a day, by the person's own calendar (local midnight, so a clock change never moves a day).

/** Local calendar day as a whole number. */
export function localDay(at: number): number {
  const d = new Date(at);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
}

/** The day a moment falls on where the person is, as `YYYY-MM-DD`: the way the Board writes a due date. */
export function dayString(at: number): string {
  const d = new Date(at), two = (n: number) => String(n).padStart(2, "0");
  return `${String(d.getFullYear()).padStart(4, "0")}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** A `YYYY-MM-DD` day some days later (or earlier), by the calendar. */
export function plusDays(day: string, n: number): string {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** When a `YYYY-MM-DD` day starts where the person is. */
export function dayStart(day: string): number {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
}

/** A date like "3 Nov", with the year when it is not this year (or always, for text that is kept). */
export function dateWords(at: number, now: number, year = new Date(at).getFullYear() !== new Date(now).getFullYear()): string {
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) });
}

/** "today", "yesterday", "Monday" within the last week, then the date. */
export function dayWords(at: number, now: number): string {
  const ago = localDay(now) - localDay(at);
  if (ago === 0) return "today";
  if (ago === 1) return "yesterday";
  if (ago > 1 && ago < 7) return new Date(at).toLocaleDateString(undefined, { weekday: "long" });
  return dateWords(at, now);
}

/** The same day in a sentence: "yesterday", "on Monday", "on 3 Nov". */
export function onDay(at: number, now: number): string {
  const day = dayWords(at, now);
  return day === "today" || day === "yesterday" ? day : `on ${day}`;
}

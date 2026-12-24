// Plain words for a day, by the person's own calendar (local midnight, so a clock change never moves a day).

/** Local calendar day as a whole number. */
export function localDay(at: number): number {
  const d = new Date(at);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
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

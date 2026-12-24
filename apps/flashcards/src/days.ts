// Calendar days and the words for them. A day is a whole number: the days since 1 January 1970 of the person's own local date.
// It is made from the local year, month and day, so adding 1 is always the next calendar day, also when a clock change makes
// that day 23 or 25 hours long.

const DAY_MS = 86_400_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** The local calendar day a moment falls on. */
export function dayOf(ms: number): number {
  const d = new Date(ms);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
}

/** "2026-12-24" */
export const dateText = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** When the next local day begins. */
export function nextMidnight(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
}

/** `count` with the right form of the word: "1 card", "12 cards", "1,204 cards". */
export function counted(count: number, one: string, many = `${one}s`): string {
  return `${grouped(count)} ${count === 1 ? one : many}`;
}

/** A whole number with a comma between thousands. The worker has no `Intl`, so it is written here. */
export function grouped(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** How far off, on an answer button and in a list: "in 6 min", "tomorrow", "in 12 days", "in 5 months", "in 2 years". */
export function inMinutes(minutes: number): string {
  return `in ${Math.max(1, Math.round(minutes))} min`;
}
export function inDays(days: number): string {
  if (days <= 0) return "now";
  if (days === 1) return "tomorrow";
  if (days < 100) return `in ${days} days`;
  if (days < 700) return `in ${Math.round(days / 30.44)} months`;
  const years = Math.round((days / 365.25) * 2) / 2;
  return `in ${years} years`;
}

/** The same for a sentence, where the coming week is easier by its name: "tomorrow", "on Friday", "in 12 days". */
export function onDay(day: number, today: number): string {
  const away = day - today;
  // 1 January 1970 was a Thursday.
  return away >= 2 && away <= 6 ? `on ${WEEKDAYS[(((day + 4) % 7) + 7) % 7]}` : inDays(away);
}

/** The same words at the start of a line or in a cell of their own. */
export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

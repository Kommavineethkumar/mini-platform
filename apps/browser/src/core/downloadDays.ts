// The Downloads list's day groups ("Today", "Yesterday", a date) and the size of a finished file.
import { sizeStep } from "./sizeStep";

const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** The day a download started, as a heading: "Today", "Yesterday", or a short date (with the year when it is not this year). */
export function downloadDay(at: number, now: number): string {
  const day = startOfDay(at);
  const today = startOfDay(now);
  if (day === today) return "Today";
  const yesterday = new Date(today); yesterday.setDate(yesterday.getDate() - 1);
  if (day === yesterday.getTime()) return "Yesterday";
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/** Rows grouped by day, in list order; one group needs no heading, so callers may leave it out. */
export function groupByDay<T extends { startedAt: number }>(list: T[], now: number): { day: string; rows: T[] }[] {
  const groups: { day: string; rows: T[] }[] = [];
  for (const row of list) {
    const day = downloadDay(row.startedAt, now);
    const last = groups[groups.length - 1];
    if (last?.day === day) last.rows.push(row);
    else groups.push({ day, rows: [row] });
  }
  return groups;
}

/** A file size people read at a glance: 940 B, 12 KB, 2.4 MB, 1.1 GB. */
export function fileSize(n: number | undefined, step: number = sizeStep()): string | undefined {
  if (n === undefined || !Number.isFinite(n) || n <= 0) return undefined;
  if (n < step) return `${Math.round(n)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / step;
  let i = 0;
  while (v >= step - 0.5 && i < units.length - 1) { v /= step; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** How long a finished file wears its "New" badge in the list. */
export const FRESH_FOR_MS = 5 * 60_000;

/** A file that finished in the last few minutes (and was not blocked) is new. */
export function isFreshDownload(d: { state: string; endedAt?: number; blocked?: boolean }, now: number): boolean {
  return d.state === "completed" && !d.blocked && d.endedAt !== undefined && now - d.endedAt >= 0 && now - d.endedAt < FRESH_FOR_MS;
}

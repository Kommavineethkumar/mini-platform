// An engine pack goes stale: the host does not start one that is more than some weeks behind Chrome's security updates (CONTRACT
// § 3.6, ER1), and names the last day it does (`startsUntil`). Settings says so on the engine's row, which few people open, so the
// Browser says it too, on a page that runs in that engine: once with three weeks to go and once in the last week. After the day
// the page itself says why it did not open (PageNotes.tsx FailedNote), so nothing is said here. Pure: no DOM, no host calls.
import { shortName, type EngineInfo } from "./model";

const DAY = 86_400_000;
/** Days to go at which it is said first, and said again. */
export const SOON_DAYS = 20, LAST_DAYS = 6;

export interface AgeNotice { /** What is kept when the person closes it: this version, this telling. */ key: string; text: string }

/** Year, month and day of a `YYYY-MM-DD`; undefined for anything that is not one. */
function parts(date: string | undefined): [number, number, number] | undefined {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const [y = 0, m = 0, d = 0] = date.split("-").map(Number);
  return [y, m, d];
}

/** Whole days from today to `date` (`YYYY-MM-DD`), by the calendar here; undefined for anything that is not a day. */
export function daysTo(date: string | undefined, now: number): number | undefined {
  const at = parts(date), today = new Date(now);
  return at && Math.round((Date.UTC(at[0], at[1] - 1, at[2]) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / DAY);
}

export function ageNotice(e: EngineInfo | undefined, now: number, closed: readonly string[], locale?: string): AgeNotice | undefined {
  const last = e && !e.builtIn && e.installed ? parts(e.startsUntil) : undefined, left = daysTo(e?.startsUntil, now);
  if (!e || !last || left === undefined || left < 0 || left > SOON_DAYS) return undefined;
  const key = `${e.id}@${e.version ?? ""}:${left > LAST_DAYS ? "soon" : "last"}`;
  if (closed.includes(key)) return undefined;
  const day = left === 0 ? "the end of today" : left === 1 ? "the end of tomorrow" : new Date(last[0], last[1] - 1, last[2]).toLocaleDateString(locale, { day: "numeric", month: "long" });
  return { key, text: `${shortName(e)} needs an update by ${day}. This version is behind on security fixes, so Mini will not start it after that. Look for a newer one in Settings › Browser engine.` };
}

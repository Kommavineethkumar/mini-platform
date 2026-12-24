import { WITH_ANSWERS, type Health, type Update } from "./core";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

/** Plain words for how long ago a check-in was posted, like "5 min ago" or "Yesterday". */
export function timeAgo(at: string | number, now = Date.now()): string {
  const then = new Date(at).getTime();
  if (!Number.isFinite(then)) return "";
  const diff = now - then;
  if (diff < MINUTE) return "Just now";
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} min ago`;
  if (diff < DAY) { const h = Math.floor(diff / HOUR); return `${h} ${h === 1 ? "hour" : "hours"} ago`; }
  const days = dayNumber(now) - dayNumber(then);
  if (days <= 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(then).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(new Date(then).getFullYear() !== new Date(now).getFullYear() ? { year: "numeric" } : {}) });
}

/** Local calendar day as a whole number, so a streak follows the person's own midnight. */
function dayNumber(t: number): number {
  const d = new Date(t);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
}

/** Days in a row with at least one check-in, ending today (or yesterday, so the streak holds until today's is posted). */
export function streak(feed: readonly Pick<Update, "createdAt">[], now = Date.now()): number {
  const days = new Set(feed.map(u => new Date(u.createdAt).getTime()).filter(Number.isFinite).map(dayNumber));
  let day = dayNumber(now);
  if (!days.has(day)) day--;
  let n = 0;
  while (days.has(day)) { n++; day--; }
  return n;
}

/** The health chips over the list: each kind with how many there are, worst first. None when every check-in says the same. */
export function healthCounts(feed: readonly Pick<Update, "health">[]): { health: Health; count: number }[] {
  const counts = (["off_track", "at_risk", "on_track"] as const).map(health => ({ health, count: feed.filter(u => u.health === health).length })).filter(c => c.count > 0);
  return counts.length > 1 ? counts : [];
}

/** Whether a check-in matches a search: every word must appear in its text, author or title. */
export function matches(u: Update, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  // The line a check-in with answers begins with is in every one of them.
  const hay = [u.body.startsWith(WITH_ANSWERS) ? u.body.slice(WITH_ANSWERS.length) : u.body, u.author?.name, u.title].filter(Boolean).join(" ").toLowerCase();
  return words.every(w => hay.includes(w));
}

// The countdown tile: one figure, its unit and one muted line. Pure. Counts to a day the person picked, or to an event pinned from
// Schedule; whole days until the day itself, then hours and minutes. A picked day that is over counts up; an event that is over says so.
import { dayNumber, dayShown, daysLeft } from "./dates";

const MIN = 60_000;

/** The day a stored tile counts to, read again from scratch; null while none is picked. Its name is the tile's own title. */
export function dayOfTile(input: Record<string, unknown> | undefined): string | null {
  const day = input?.day;
  return typeof day === "string" && dayNumber(day) !== null ? day : null;
}

export interface Figure {
  /** "12", or a word where a number says less ("Today", "Now"). */
  big: string;
  /** "days", "hours to go". Absent beside a word. */
  unit?: string;
  /** The muted line: which day, and at what time. */
  line: string;
  /** It is over: the tile offers to take itself off. */
  over?: boolean;
  /** Today or on now: the figure takes the accent. */
  near?: boolean;
}
const n = (v: number): string => v.toLocaleString();
const days = (v: number): string => (v === 1 ? "day" : "days");

/** A picked day: "12 days", "Today", "3 days since". */
export function dayFigure(day: string, now: number): Figure {
  const left = daysLeft(day, now) ?? 0, line = dayShown(day, now);
  if (left === 0) return { big: "Today", line, near: true };
  return left > 0 ? { big: n(left), unit: `${days(left)} to go`, line } : { big: n(-left), unit: `${days(-left)} since`, line, over: true };
}

const clock = (t: number): string => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const dayOf = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** An event: "2 days to go", "3 hours to go" on the day, "Now" while it is on, "Over" after it. */
export function eventFigure(e: { start: number; end: number; allDay?: boolean }, now: number): Figure {
  const day = dayOf(e.start), left = daysLeft(day, now) ?? 0;
  const whole = e.allDay || (e.end - e.start >= 23 * 60 * MIN && new Date(e.start).getHours() === 0 && new Date(e.start).getMinutes() === 0);
  const line = whole ? dayShown(day, now) : `${dayShown(day, now)}, ${clock(e.start)}`;
  if (e.start <= now && now < e.end) return { big: whole ? "Today" : "Now", line: whole ? line : `Until ${dayOf(e.end) === day ? "" : `${dayShown(dayOf(e.end), now)}, `}${clock(e.end)}`, near: true };
  if (e.end <= now) return { big: "Over", line: `It was ${left === 0 ? "today" : left === -1 ? "yesterday" : `on ${dayShown(day, now)}`}${whole ? "" : `, ${clock(e.start)}`}`, over: true };
  if (left > 0) return { big: n(left), unit: `${days(left)} to go`, line };
  const mins = Math.ceil((e.start - now) / MIN);
  return mins < 90 ? { big: n(mins), unit: "min to go", line: `Today, ${clock(e.start)}`, near: true } : { big: n(Math.round(mins / 60)), unit: "hours to go", line: `Today, ${clock(e.start)}`, near: true };
}

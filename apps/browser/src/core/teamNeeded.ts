// The day a page on the team's reading list is needed by. Who adds a page may say one, and until then it stands first on the list of
// everybody who has not read it. Pure. The day is a calendar day ("2026-12-26") and not a moment, so it is the same Friday for a
// teammate in another time zone. Nobody is reminded or counted: who has read a page is still said only by their own press.
import { isNew, type TeamRow } from "./teamPages";

const DAY_MS = 86_400_000;
/** A day further away than this is a slip of the year. */
export const NEEDED_MAX_DAYS = 366;
/** A page nobody took off the list stops standing first this long after its day. */
const LATE_DAYS = 7;

const number = (day: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])], at = Date.UTC(y, mo - 1, d), back = new Date(at);
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d ? at / DAY_MS : null;
};
export const isDay = (v: unknown): v is string => typeof v === "string" && number(v) !== null;
/** How many days from now, in the reader's own days: 0 today, below 0 when it is over. */
function left(day: string, now: number): number {
  const t = new Date(now);
  return (number(day) ?? 0) - Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()) / DAY_MS;
}

/** "today", "by tomorrow", "by Friday", "by 6 January", and "by Monday" or "by 14 December" for one that is over. */
function when(day: string, now: number): string {
  const n = left(day, now);
  if (n === 0) return "today";
  if (n === 1) return "by tomorrow";
  if (n === -1) return "yesterday";
  // Noon where the reader is: no clock change is ever at noon.
  const at = new Date((number(day) ?? 0) * DAY_MS), here = new Date(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(), 12);
  // A day of last week by its name would read as the one to come.
  if (n > 1 && n < 7) return `by ${here.toLocaleDateString(undefined, { weekday: "long" })}`;
  return `by ${here.toLocaleDateString(undefined, { day: "numeric", month: "long", ...(here.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) })}`;
}
/** "Needed by Friday", "Was needed yesterday". */
export const neededWords = (day: string, now: number): string => `${left(day, now) < 0 ? "Was needed" : "Needed"} ${when(day, now)}`;
/** Today or over: said in the colour of what wants a look. */
export const neededNow = (day: string, now: number): boolean => left(day, now) <= 0;

/** Its day still counts for this person: they have it to read, or it is theirs and they wait for the others. */
export const isNeeded = (r: TeamRow, now: number): r is TeamRow & { needed: string } =>
  r.needed !== undefined && (r.mine || !r.read) && left(r.needed, now) >= -LATE_DAYS;
/** What this person is still to read by a day, the soonest first. */
export const toReadBy = (rows: readonly TeamRow[], now: number): (TeamRow & { needed: string })[] =>
  rows.filter((r): r is TeamRow & { needed: string } => isNew(r) && isNeeded(r, now)).sort((a, b) => (a.needed < b.needed ? -1 : a.needed > b.needed ? 1 : b.at - a.at));
/** The list as this person sees it: what they are to read by a day on top, everything else as it was. */
export function neededFirst(rows: readonly TeamRow[], now: number): readonly TeamRow[] {
  const first = toReadBy(rows, now), ids = new Set(first.map((r) => r.id));
  return first.length ? [...first, ...rows.filter((r) => !ids.has(r.id))] : rows;
}

/** What is wrong with the day somebody picked, or "". A day the page had already is let be. */
export function neededProblem(day: string, was: string | undefined, now: number): string {
  if (!day || day === was) return "";
  if (!isDay(day)) return "Pick a day.";
  const n = left(day, now);
  if (n < 0) return "Pick today or a later day.";
  return n > NEEDED_MAX_DAYS ? "Pick a day within a year." : "";
}

// Snooze a tab until a time the person picks (flow TAB-08, "Pick a time…" beside the four snooze choices). Pure logic, no
// signals and no DOM: the picker's starting value, reading the date and time fields back into a moment, refusing a moment
// that has passed (or is more than a year away, which the Browser would not keep), and saying the moment in the person's
// own clock and time zone. The panel is frame/sidebar/SnoozePicker.tsx; the snooze itself goes through the same
// `sidebar.snooze {id, until}` command the four choices use.
//
// Times are local (Date), like the clock the person sees.

const pad = (n: number) => String(n).padStart(2, "0");

/** A snooze must end at least this far ahead (the Browser drops one that ends within a second, and a minute is the field's step). */
export const PICK_MIN_AHEAD_MS = 60_000;
/** And at most this far ahead: the Browser keeps a snooze for up to 366 days; a year leaves room for a clock change. */
export const PICK_MAX_AHEAD_MS = 365 * 24 * 3_600_000;

/** `2026-12-09`: the date field's value for a moment, in local time. */
export function dateValue(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** `09:30`: the time field's value for a moment, in local time (24-hour text; the field draws it in the person's clock). */
export function timeValue(t: number): string {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Where the picker starts: tomorrow at 9:00, the next morning (a time the person then moves). */
export function defaultPick(now: number): { date: string; time: string } {
  const d = new Date(now);
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9, 0, 0, 0).getTime();
  return { date: dateValue(t), time: timeValue(t) };
}

/** The date and time fields read back as one local moment, or null when either is empty or not a real date and time. */
export function parsePick(date: string, time: string): number | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  const tm = /^(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(time.trim());
  if (!dm || !tm) return null;
  const [y, mo, da] = [Number(dm[1]), Number(dm[2]), Number(dm[3])];
  const [h, mi] = [Number(tm[1]), Number(tm[2])];
  if (mo < 1 || mo > 12 || da < 1 || da > 31 || h > 23 || mi > 59) return null;
  const d = new Date(y, mo - 1, da, h, mi, 0, 0);
  // February 30 rolls into March: not a date the person meant. (An hour a clock change skips rolls forward by the hour;
  // that moment is real, and the panel says it back, so it stands.)
  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== da) return null;
  return d.getTime();
}

export type PickCheck = { ok: true; until: number } | { ok: false; why: "empty" | "past" | "soon" | "far"; line: string };

/** Whether a picked moment can be a snooze, and if not, the plain line that says why. */
export function checkPick(date: string, time: string, now: number): PickCheck {
  const until = parsePick(date, time);
  if (until === null) return { ok: false, why: "empty", line: "Choose a date and a time." };
  if (until <= now) return { ok: false, why: "past", line: "That time has already passed. Pick a later one." };
  if (until < now + PICK_MIN_AHEAD_MS) return { ok: false, why: "soon", line: "Choose a time at least a minute from now." };
  if (until > now + PICK_MAX_AHEAD_MS) return { ok: false, why: "far", line: "Pick a time within a year." };
  return { ok: true, until };
}

/** The person's time zone, as the system names it (`Asia/Kolkata`), or "" when the runtime cannot say. */
export function zoneName(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone ?? ""; } catch { return ""; }
}

/** The moment in the person's own words, clock and zone: `Friday, December 12, 9:00 AM GMT+5:30` (locale-dependent). */
export function pickWords(until: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(until);
  } catch {
    return new Date(until).toString();
  }
}

/** How long until it comes back, in rough words: `in 45 min`, `in 3 hours`, `in 2 days`. */
export function pickAhead(until: number, now: number): string {
  const min = Math.round((until - now) / 60_000);
  if (min < 60) return `in ${Math.max(1, min)} min`;
  const hours = Math.round(min / 60);
  if (hours < 36) return `in ${hours} ${hours === 1 ? "hour" : "hours"}`;
  const days = Math.round(hours / 24);
  return `in ${days} ${days === 1 ? "day" : "days"}`;
}

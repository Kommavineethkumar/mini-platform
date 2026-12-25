// The snooze picker's logic (snoozeForm.tsx), pure: the starting value, reading the date and time fields back into a moment, refusing
// one that has passed (or is more than a year away, which the Browser would not keep), what "Repeat" offers for a date, and saying the
// moment in the person's own clock and time zone. The sidebar's picker and the Browser's own both use it.
//
// A page can also stay away until it changes. Then the date and time are the latest it stays away, and it may have none.
//
// Times are local (Date), like the clock the person sees.
import { isWeekdays, latestAhead, nextRepeat, readRepeat, repeatSaid, type SnoozeRepeat } from "@mini/types/snoozeRepeat";
import { WEEKDAYS, daysSaid } from "@mini/types/reminderDays";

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

export type PickCheck = { ok: true; until: number } | { ok: false; why: "empty" | "past" | "soon" | "far" | "days"; line: string };

/** Whether a picked moment can be a snooze, and if not, the plain line that says why. */
export function checkPick(date: string, time: string, now: number): PickCheck {
  const until = parsePick(date, time);
  if (until === null) return { ok: false, why: "empty", line: "Choose a date and a time." };
  if (until <= now) return { ok: false, why: "past", line: "That time has already passed. Pick a later one." };
  if (until < now + PICK_MIN_AHEAD_MS) return { ok: false, why: "soon", line: "Choose a time at least a minute from now." };
  if (until > now + PICK_MAX_AHEAD_MS) return { ok: false, why: "far", line: "Pick a time within a year." };
  return { ok: true, until };
}

/** The moment in the person's own words and clock: `Friday, December 12 at 9:00 AM` (locale-dependent). */
export function pickWords(until: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(until);
  } catch {
    return new Date(until).toString();
  }
}

/**
 * The same said beside the fields it was picked in, which show the date already: the day by its name and how far off it is.
 * `Tomorrow at 9:00 AM`, `Today at 6:00 PM, in 5 hours`, `Saturday at 9:00 AM, in 9 days`.
 */
export function pickSaid(until: number, now: number): string {
  const at = new Date(until), from = new Date(now);
  // Days on the calendar, not 24-hour stretches: a clock change makes a day an hour longer or shorter.
  const days = Math.round((Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) - Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) / 86_400_000);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (days === 1) return `Tomorrow at ${time}`;
  if (days > 1) return `${at.toLocaleDateString([], { weekday: "long" })} at ${time}, in ${days} days`;
  const min = Math.max(1, Math.round((until - now) / 60_000)), hours = Math.round(min / 60);
  return `Today at ${time}, in ${min < 60 ? `${min} min` : hours === 1 ? "1 hour" : `${hours} hours`}`;
}

// ---------------------------------------------------------------- repeat

/** What "Repeat" can be set to. `week` and `month` follow the date field; `days` shows the seven days to pick from. */
export type RepeatKind = "once" | "day" | "weekday" | "week" | "month" | "days";

const weekdayOf = (date: string): number | null => { const t = parsePick(date, "12:00"); return t === null ? null : new Date(t).getDay(); };
const monthDayOf = (date: string): number | null => { const t = parsePick(date, "12:00"); return t === null ? null : new Date(t).getDate(); };

/** The rows of "Repeat" for the date in the field: "Every Thursday" and "Every month on day 24" name that date's own day. */
export function repeatOptions(date: string, monthDay?: number): { value: RepeatKind; label: string }[] {
  const wd = weekdayOf(date), md = monthDay ?? monthDayOf(date);
  return [
    { value: "once", label: "Never" },
    { value: "day", label: "Every day" },
    { value: "weekday", label: "Every weekday (Mon to Fri)" },
    { value: "week", label: wd === null ? "Every week" : `Every ${daysSaid([wd])}` },
    { value: "month", label: md === null ? "Every month" : `Every month on day ${md}` },
    { value: "days", label: "On days you pick" },
  ];
}

/** What the picker holds. `monthDay` keeps a rule for the 31st as it is while its date field shows a shorter month's last day. */
export interface SnoozeDraft { date: string; time: string; kind: RepeatKind; days: readonly number[]; monthDay?: number }

/** The picker's first state: the row's own snooze when it has one, else tomorrow at 9:00, once. */
export function draftOf(now: number, from: { until?: number | null; repeat?: SnoozeRepeat | null } = {}): SnoozeDraft {
  const rule = from.repeat ? readRepeat(from.repeat) : null;
  const until = from.until && from.until > now ? from.until : rule ? nextRepeat(rule, now) : null;
  const pick = until === null ? defaultPick(now) : { date: dateValue(until), time: rule?.at ?? timeValue(until) };
  if (!rule) return { ...pick, kind: "once", days: WEEKDAYS };
  if (rule.monthDay !== undefined) return { ...pick, kind: "month", days: WEEKDAYS, monthDay: rule.monthDay };
  if (!rule.days) return { ...pick, kind: "day", days: WEEKDAYS };
  if (isWeekdays(rule.days)) return { ...pick, kind: "weekday", days: WEEKDAYS };
  return { ...pick, kind: rule.days.length === 1 && rule.days[0] === weekdayOf(pick.date) ? "week" : "days", days: rule.days };
}

/** The rule a draft stands for: null when it is for once, undefined while it cannot be told (no date, no time, no day picked). */
export function draftRepeat(d: SnoozeDraft): SnoozeRepeat | null | undefined {
  if (d.kind === "once") return null;
  const at = d.time.trim().slice(0, 5);
  const wd = weekdayOf(d.date), md = d.monthDay ?? monthDayOf(d.date);
  const raw = d.kind === "day" ? { at } : d.kind === "weekday" ? { at, days: WEEKDAYS } : d.kind === "days" ? { at, days: d.days }
    : d.kind === "week" ? wd !== null && { at, days: [wd] } : md !== null && { at, monthDay: md };
  return (raw && readRepeat(raw)) || undefined;
}

export type DraftCheck = Exclude<PickCheck, { ok: true }> | { ok: true; until: number; repeat: SnoozeRepeat | null };

/**
 * Whether a draft can be a snooze. One that repeats starts with its first time on or after the date: a date the rule leaves out (a
 * Saturday for "every weekday"), or a time today that has passed, simply starts at the next one.
 */
export function checkDraft(d: SnoozeDraft, now: number): DraftCheck {
  if (d.kind === "once") {
    const c = checkPick(d.date, d.time, now);
    return c.ok ? { ...c, repeat: null } : c;
  }
  const from = parsePick(d.date, d.time);
  if (from === null) return { ok: false, why: "empty", line: "Choose a date and a time." };
  const repeat = draftRepeat(d);
  if (!repeat) return { ok: false, why: "days", line: "Choose at least one day." };
  const until = nextRepeat(repeat, Math.max(from, now + PICK_MIN_AHEAD_MS) - 1);
  if (until > now + PICK_MAX_AHEAD_MS) return { ok: false, why: "far", line: "Pick a time within a year." };
  return { ok: true, until, repeat };
}

// ---------------------------------------------------------------- until the page changes

/** `dated`: it comes back at that date and time at the latest. */
export interface ChangeDraft { dated: boolean; date: string; time: string }

/** Thirty days on at 9:00, as the one-press choice has it, unless the row waits already. */
export function changeDraftOf(now: number, from: { until?: number | null; change?: { latest: boolean } } = {}): ChangeDraft {
  const until = from.change?.latest && from.until && from.until > now ? from.until : latestAhead(now);
  return { dated: from.change?.latest ?? true, date: dateValue(until), time: timeValue(until) };
}
/** The latest time a page that waits comes back, or null when none was chosen. */
export function checkChange(d: ChangeDraft, now: number): Exclude<PickCheck, { ok: true }> | { ok: true; until: number | null } {
  return d.dated ? checkPick(d.date, d.time, now) : { ok: true, until: null };
}


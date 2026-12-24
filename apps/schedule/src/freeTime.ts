// Who is busy when, and what is left open in the working day, for the Labs that offer times (findTime.ts, holdFocus.ts).
// Pure. The working day is the one the Agenda and the River already use: 8 AM to 6 PM on the clock, Monday to Friday, or the
// person's own hours where a caller passes them (workHours.ts). Days are built from calendar fields, so a daylight-saving day
// still opens at 8 and closes at 6.
import { MINUTE, addDays, startOfDay, type Occurrence, type Person, type Span } from "./model";
import { COMMON, workSpans, type WorkHours } from "./workHours";

/** Offered times start on a quarter hour. */
export const STEP = 15;

const nameOf = (p: Person): string => p.name.trim().replace(/\s+/g, " ").toLowerCase();
/** A person known only by a typed name (form.ts, `parsePeople`). */
const typed = (p: Person): boolean => p.id.startsWith("name:");

/**
 * Whether two entries are the same person: the same id, or the same name when one of them was only ever typed. A teammate who
 * was typed by name on one event and picked by id on another is one person, so their time is never offered as free by mistake.
 */
export function samePerson(a: Person, b: Person): boolean {
  return a.id === b.id || ((typed(a) || typed(b)) && nameOf(a) === nameOf(b));
}

/** Whether an occurrence takes a person's time: they host it or are on it. An Only me event takes only `me`'s, whoever it names. */
export function takesTimeOf(o: Occurrence, p: Person, me: Person): boolean {
  if (o.private) return samePerson(p, me);
  return [o.value.host, ...o.value.attendees].some((x) => samePerson(x, p));
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
/** "Tue, Feb 6". */
export const dayLabel = (ts: number): string => dayFmt.format(ts);

export const overlaps = (a: Span, b: Span): boolean => a.start < b.end && a.end > b.start;

/** The quarter hour at or after an instant, on the clock. */
export function quarterFrom(ts: number): number {
  const d = new Date(ts);
  const over = d.getSeconds() > 0 || d.getMilliseconds() > 0 ? 1 : 0;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), Math.ceil((d.getMinutes() + over) / STEP) * STEP).getTime();
}

/**
 * The parts of a working day's hours that no span covers, none of them before `from`, and none over lunch. A day off has none,
 * unless it was asked for (`anyDay`).
 */
export function openStretches(busy: Span[], dayStart: number, from: number, anyDay = false, hours: WorkHours = COMMON): Span[] {
  return workSpans(dayStart, hours, anyDay).flatMap((part) => {
    const out: Span[] = [];
    let at = Math.max(part.start, from);
    for (const b of busy.filter((s) => s.end > at && s.start < part.end).sort((a, c) => a.start - c.start)) {
      if (b.start - at >= MINUTE) out.push({ start: at, end: b.start });
      at = Math.max(at, b.end);
    }
    if (part.end - at >= MINUTE) out.push({ start: at, end: part.end });
    return out;
  });
}

/**
 * The next open times of `length` in working hours, soonest first, from the day holding `from` and never before `from` or
 * `now`. A day gives at most two, one before noon and one from noon on, so that a few choices are not a few neighbours.
 */
export function spacedTimes(o: { busy: Span[]; length: number; from: number; now: number; days: number; most: number; hours?: WorkHours | undefined }): Span[] {
  const first = Math.max(startOfDay(o.from), startOfDay(o.now));
  const earliest = Math.max(o.from, o.now);
  const out: Span[] = [];
  for (let i = 0; i < o.days && out.length < o.most; i++) {
    const day = addDays(first, i);
    const noon = new Date(day).setHours(12, 0, 0, 0);
    const open = openStretches(o.busy, day, Math.max(earliest, day), false, o.hours);
    const firstFrom = (from: number): Span | undefined => open
      .map((s) => ({ start: quarterFrom(Math.max(s.start, from)), limit: s.end }))
      .filter((s) => s.start + o.length <= s.limit)
      .map((s) => ({ start: s.start, end: s.start + o.length }))[0];
    const early = firstFrom(day);
    if (!early) continue;
    out.push(early);
    if (early.start >= noon || out.length === o.most) continue;
    const later = firstFrom(Math.max(noon, early.end));
    if (later) out.push(later);
  }
  return out;
}

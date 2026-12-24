// "Time for your dates" (Labs, `labsDateTime`, off by default): a press on another app's date (appDates.ts) also offers open
// hours before it, to set one aside for the trip, the bill or the chore. The event is an Only me one that says what it is for
// (`about`: the app, the date's own id, and the day it was on), so when the date moves in its app Schedule can say so and offer
// to move the time by as many days. It never moves anything by itself, and nothing goes back to the other app. Pure.
import type { Draft } from "./form";
import { spacedTimes } from "./freeTime";
import { DAY_MINUTES, LIMITS, MINUTE, addDays, atMinute, dayFromKey, dayKey, daysBetween, isAbout, startOfDay, type EventAbout, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import { cutTo, isRecord, oneLine, readBack, type Origin } from "./origin";
import type { OverlayItem } from "./overlays";
import { askedNow, planDraft } from "./about";
import { whenSaid } from "./taskBlocks";
import type { WorkHours } from "./workHours";

/** How long the offered times are, how many are offered, and how many days up to the date they are looked for in. */
export const ASIDE_MINUTES = 60;
export const ASIDE_OFFERED = 3;
const ASIDE_DAYS = 7;

/** The date's own id as `about` can hold it: a space or a control character in it is written another way. */
const refOf = (it: OverlayItem): string => it.id.slice(`app:${it.open.app}:`.length).replace(/[%\s\p{Cc}]/gu, encodeURIComponent);

/** What an event for this date is about. Null when the date cannot be named: the event is then made all the same, and stays where it is put. */
export function aboutDate(it: OverlayItem): (EventAbout & { day: string }) | null {
  const about = { app: it.open.app, task: refOf(it), title: cutTo(it.title, LIMITS.title), day: it.day };
  return isAbout(about) ? about : null;
}
/** The line "From Trips: Tuscany" on the event, which opens it there. */
const fromDate = (it: OverlayItem): Origin => ({ app: it.open.app, title: cutTo(it.title, LIMITS.title), back: { view: it.open.view, params: it.open.params ?? {} } });

/** A date whose last day has passed only opens. */
export const isAhead = (it: OverlayItem, now: number): boolean => (it.until ?? it.day) >= dayKey(now) && !(it.end !== undefined && it.end <= now);

/** Open hours to offer: in the week up to the date and never after it starts, soonest first. `hours` are the person's own working hours. */
export function asideTimes(it: OverlayItem, busy: Span[], now: number, hours?: WorkHours): Span[] {
  const today = startOfDay(now), day = Math.max(dayFromKey(it.day) ?? today, today), first = Math.max(today, addDays(day, 1 - ASIDE_DAYS));
  return spacedTimes({ busy, length: ASIDE_MINUTES * MINUTE, from: first, now, days: daysBetween(first, day) + 1, most: ASIDE_DAYS * 2, hours })
    .filter((s) => it.start === undefined || it.start <= now || s.end <= it.start).slice(0, ASIDE_OFFERED);
}

/** The event an offered hour becomes: an Only me block with nobody else on it, like the River's. */
export function asideBlock(it: OverlayItem, me: Person, at: Span): ScheduleEvent {
  const about = aboutDate(it);
  return { title: cutTo(it.title, LIMITS.title), kind: "build", start: at.start, end: at.end, host: me, attendees: [], from: fromDate(it), ...(about ? { about } : {}) };
}

const NINE = 9 * 60;
/** "Another time…": the New event form filled in for it, at the first open hour, else on the date's own day. */
export function asideDraft(it: OverlayItem, first: Span | undefined, now: number, visibility: Draft["visibility"]): Draft {
  const title = cutTo(it.title, LIMITS.title), day = dayFromKey(it.day), nine = day === null ? 0 : atMinute(day, NINE);
  const halfHour = 30 * MINUTE;
  const start = first?.start ?? (nine > now ? nine : Math.ceil((now + 1) / halfHour) * halfHour);
  return { ...planDraft({ about: { app: it.open.app, task: "date", title }, start, minutes: ASIDE_MINUTES }, now, visibility), from: fromDate(it) };
}

/**
 * `{ dateFor: { app, id, title, day, open: { view, params? } }, at }`: another app asks to set time aside for a date of its own (the
 * kit's `AsideTime`). It opens the form filled in, as a press on that date here would; nothing is saved until Save.
 */
export function dateAsked(params: unknown, now: number): OverlayItem | null {
  if (!isRecord(params) || !isRecord(params.dateFor) || !askedNow(params.at, now)) return null;
  const { app, id, title: said, day, open } = params.dateFor, title = oneLine(said, LIMITS.title);
  const back = isRecord(open) ? readBack({ view: open.view, params: open.params ?? {} }) : null;
  if (typeof app !== "string" || typeof id !== "string" || typeof day !== "string" || dayFromKey(day) === null || !back) return null;
  const it: OverlayItem = { id: `app:${app}:${id}`, source: "app", title, day, open: { app, ...back } };
  return aboutDate(it) ? it : null;
}

/** The day the date was on when the time was set aside, or last seen on: undefined on any other event. */
const dayOf = ({ about }: ScheduleEvent): string | undefined => (about && typeof about.day === "string" && dayFromKey(about.day) !== null ? about.day : undefined);
const single = (e: ScheduleEvent): boolean => e.repeat === undefined || e.repeat === "none";
const isFor = (e: ScheduleEvent, it: OverlayItem): boolean => e.about?.app === it.open.app && e.about.task === refOf(it) && dayOf(e) !== undefined;

/** Which events are only this person's: the Only me ones, and every one of a schedule nobody else sees. */
export interface Whose { stored: Stored[]; allMine: boolean }
const own = ({ stored, allMine }: Whose): Stored[] => stored.filter((s) => s.private || allMine);

/** The times set aside for a date that are on now or still to come, soonest first. */
export const asideFor = (all: Whose, it: OverlayItem, now: number): Stored[] =>
  own(all).filter((s) => single(s.value) && s.value.end > now && isFor(s.value, it)).sort((a, b) => a.value.start - b.value.start);

export interface MovedDate {
  event: Stored;
  item: OverlayItem;
  /** The day it was on. */
  was: string;
  /** The same time of day, moved by as many days; null when that has passed. */
  to: Span | null;
}
const moveDays = (at: number, days: number): number => { const day = startOfDay(at); return atMinute(addDays(day, days), Math.round((at - day) / MINUTE) % DAY_MINUTES); };
/** The time as it would be with the date: as many days before it as it was. */
export function movedBy(e: Span, days: number): Span {
  const start = moveDays(e.start, days);
  return { start, end: start + (e.end - e.start) };
}

/** The times still to come whose date is now on another day than when they were set aside, soonest first. */
export function movedDates(all: Whose, items: readonly OverlayItem[], now: number): MovedDate[] {
  const today = dayKey(now), at = new Map(items.map((i) => [`${i.open.app} ${refOf(i)}`, i]));
  return own(all).flatMap((event): MovedDate[] => {
    const e = event.value, was = dayOf(e), item = e.about && at.get(`${e.about.app} ${e.about.task}`);
    if (!was || !item || event.readOnly || !single(e) || e.start <= now || item.day === was) return [];
    // A chore that is late, or a payment that was missed, is told as something for today: that is not a date that moved.
    if (item.day === today && was < today) return [];
    const to = movedBy(e, daysBetween(dayFromKey(was) ?? now, dayFromKey(item.day) ?? now));
    return [{ event, item, was, to: to.start > now ? to : null }];
  }).sort((a, b) => a.event.value.start - b.event.value.start);
}

/** The event moved with its date, or left where it is: either way it now knows the date's new day, and is not asked about again. */
export const withDate = (e: ScheduleEvent, m: Pick<MovedDate, "item">, to: Span | null): ScheduleEvent =>
  ({ ...e, ...(to ?? {}), ...(e.about ? { about: { ...e.about, day: m.item.day } } : {}) });

const dateFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
export const daySaid = (day: string): string => dateFmt.format(dayFromKey(day) ?? 0);

/** "“Tuscany” moved from Wed, Feb 7 to Fri, Feb 9 in Trips. Your time for it is Tue 9 – 10 AM." */
export const movedDateSaid = (m: MovedDate, now: number, hour12: boolean): string =>
  `“${m.item.title}” moved from ${daySaid(m.was)} to ${daySaid(m.item.day)} in ${m.item.from ?? "its app"}. Your time for it is ${whenSaid(m.event.value, now, hour12)}.`;

/** Whether the date an event is for is no longer among what its app shows, when that app has just answered and the day was asked about. */
export function dateGone(e: ScheduleEvent, items: readonly OverlayItem[], asked: { from: string; to: string }, most: number, now: number): boolean {
  const was = dayOf(e), of = items.filter((i) => i.open.app === e.about?.app);
  // An answer that is as long as it may be can have left some out.
  return !!was && was >= asked.from && was <= asked.to && e.end > now && of.length < most && !of.some((i) => isFor(e, i));
}

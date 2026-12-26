// "Share when you are free" (Labs, `labsShareFree`, off by default): this person's open times over the next working days, and
// the short text that says them. Pure: ShareFreeDialog.tsx shows the times and copies the text.
//
// A time is open when no event this person hosts or is on, and none of their Only me events, takes any of it. The text holds
// days and times and nothing else: no title, no person, no name the person gave a place.
import { sayDate } from "@mini/sdk/days";
import { openStretches, quarterFrom, takesTimeOf } from "./freeTime";
import { shortLength, workDay } from "./lengths";
import { MINUTE, addDays, clock, startOfDay, type Occurrence, type Person, type Span } from "./model";
import { spanIn, zoneOf } from "./secondClock";
import { COMMON, worksOn, type WorkHours } from "./workHours";

/** How many working days ahead, and the shortest time worth offering, in minutes. */
export const DAYS_AHEAD = [3, 5, 10] as const;
export const SHORTEST = [30, 60, 120] as const;

/** The next working days, today among them while its working hours last. */
export function workingDays(now: number, count: number, hours: WorkHours = COMMON): number[] {
  const today = startOfDay(now);
  const out: number[] = [];
  // Hours always have a working day in them (workHours.ts), so this ends; the bound is for a value that broke that rule.
  for (let i = 0; out.length < count && i < count * 7 + 7; i++) {
    const day = addDays(today, i);
    if (worksOn(day, hours) && workDay(day, hours).to > now) out.push(day);
  }
  return out;
}

/** The open times of those days in working hours, soonest first. `me` is null where every event is this person's (a local schedule). */
export function openTimes(o: { occurrences: Occurrence[]; /** What takes their time in other workspaces. */ also?: readonly Span[]; /** What the team keeps free of meetings (kept.ts): not offered for one. */ kept?: readonly Span[]; days: number[]; me: Person | null; shortest: number; now: number; hours?: WorkHours | undefined }): Span[] {
  const { me } = o;
  const busy: Span[] = [...o.occurrences.filter((x) => me === null || takesTimeOf(x, me, me)).map((x) => x.value), ...(o.also ?? []), ...(o.kept ?? [])];
  return o.days.flatMap((d) => openStretches(busy, d, Math.max(o.now, d), false, o.hours)
    .map((s) => ({ start: quarterFrom(s.start), end: s.end }))
    .filter((s) => s.end - s.start >= o.shortest * MINUTE));
}

// ------------------------------------------------------------------ the text

const dayFormats = new Map<string, Intl.DateTimeFormat>();
/** "Tue 13 Feb", "Tue, Feb 13": in English like the rest of the text, with the month in letters so that no reader swaps day and month. */
export function dayWords(ts: number, zone?: string): string {
  const key = zone ?? "";
  let f = dayFormats.get(key);
  if (!f) { f = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", month: "short", day: "numeric" }); dayFormats.set(key, f); }
  const part = Object.fromEntries(f.formatToParts(ts).map((p) => [p.type, p.value]));
  return sayDate(Number(part.day), part.month ?? "", undefined, part.weekday);
}

/** Places whose "standard time" is not what their neighbours keep all year: there the word has to stay. */
const STANDARD_MATTERS = /^(Eastern|Central|Mountain|Pacific|Atlantic|Australian) /;
/** What people call the time of a zone: "India time", "Eastern time". Empty when the browser cannot say. */
export function zoneWords(zone: string, at: number): string {
  if (!zone) return "";
  if (zoneOf(zone).city === "UTC") return "UTC";
  try {
    const said = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longGeneric" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "";
    return (STANDARD_MATTERS.test(said) ? said.replace(/ Standard Time$/, " standard time") : said.replace(/ Standard Time$/, " time")).replace(/ Time$/, " time");
  } catch { return ""; }
}

/** "Tue 13 Feb, 2 PM to 4 PM". */
export const timeWords = (s: Span, hour12: boolean): string => `${dayWords(s.start)}, ${clock(s.start, hour12)} to ${clock(s.end, hour12)}`;

/** `own`: this device's zone. `other`: a second one to say each time in as well, by its city, never by the name the person gave it. */
export interface Zones { own: string; other?: string | undefined }

/** The text to copy, or "" when there is no time to say. */
export function freeText(spans: Span[], zones: Zones, hour12: boolean): string {
  const [first] = spans;
  if (!first) return "";
  const where = zoneWords(zones.own, first.start);
  const { other } = zones;
  const city = other ? zoneOf(other).city : "";
  const there = other && city !== zoneOf(zones.own).city ? { zone: other, name: city } : null;
  const line = (s: Span) => `- ${timeWords(s, hour12)}${there ? ` (${spanIn(s, there, hour12, dayWords)})` : ""}`;
  return `I'm free${where ? ` (${where})` : ""}:\n${spans.map(line).join("\n")}`;
}

// ------------------------------------------------------------------ what the panel says

/** The person's Only me events: counted, not kept apart (a local schedule), still being opened, or not readable. */
export type OnlyMeRead = "counted" | "none" | "opening" | "missing";

const commonHours = (now: number, hour12: boolean): string => {
  const day = workDay(startOfDay(now));
  return `${clock(day.from, hour12)} to ${clock(day.to, hour12)}`;
};

/** What the times go by, so that an open time is never read as more than it is. `own`: the person's own hours in words, when they set them. */
export function freeGoesBy(o: { onlyMe: OnlyMeRead; offline: boolean; now: number; hour12: boolean; own?: string | undefined; /** Time kept free of meetings was left out. */ kept?: boolean; /** Days this person is away were left out. */ away?: boolean }): string {
  const by = o.onlyMe === "none" ? "the events on this schedule" : `the events you are on in this schedule${o.onlyMe === "counted" ? " and your Only me events" : ""}`;
  return [
    `Goes by ${by}, ${o.own ? `in your working hours: ${o.own}` : `on weekdays from ${commonHours(o.now, o.hour12)}`}. Other calendars are not visible here.`,
    o.away ? "The days you are away are left out." : "",
    o.kept ? "Time kept free of meetings here is left out." : "",
    o.onlyMe === "missing" ? "Your Only me events could not be opened, so they are not counted." : "",
    o.offline ? "You are offline, so the latest changes may be missing." : "",
  ].filter(Boolean).join(" ");
}

export const noneOpen = (days: number, shortest: number, now: number, hour12: boolean, own = false): string =>
  `No open time of ${shortLength(shortest * MINUTE)} or more in the next ${days} working days${own ? "" : `, ${commonHours(now, hour12)}`}.`;

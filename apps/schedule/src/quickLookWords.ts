// What a quick look at an event says (QuickLook.tsx), in words. Pure.
import { kindSaid } from "./about";
import { samePerson } from "./freeTime";
import { shortLength, startsIn, timeLeft } from "./lengths";
import { clockThere } from "./seriesClock";
import { dayKey, rangeLabel, repeatSaid, startOfDay, type Occurrence, type Person } from "./model";
import { hasOthers, type Turnout } from "./replies";
import { waySaid, type Way } from "./travel";
import { splitWhere } from "./where";
import { daysOf, isWholeDays, lastDayOf } from "./wholeDays";

/** How far ahead it counts down: later than that, the date says enough. */
const AHEAD = 12 * 60 * 60_000;
export const FACES = 5, NOTES_MAX = 280;

export interface Look {
  title: string;
  kind: string;
  /** "In 25 min", "20 min left", "Over". Null when the date says enough. */
  stands: { said: string; now: boolean } | null;
  when: string;
  repeat: string | null;
  people: Person[];
  /** "Maya, Priya and 3 more". Empty for an event of one person alone. */
  who: string;
  coming: string | null;
  /** The room or the address. Empty when nobody said. */
  where: string;
  /** "Leave by 2:35 PM, back at 5:10 PM", while it is ahead: this person's own. */
  way: string;
  notes: string;
  /** The site of its join link. */
  site: string | null;
  onlyMe: boolean;
}

const short = (ts: number, now: number): string => new Date(ts).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(new Date(ts).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });

/** "Tue, Dec 22, 10 AM – 1 PM · 3 hr", "Dec 24 – 28 · 5 days", or both days where it goes past midnight. */
export function whenSaid(v: Occurrence["value"], now: number, hour12: boolean): string {
  if (isWholeDays(v)) {
    const n = daysOf(v);
    return n === 1 ? `${short(v.start, now)} · All day` : `${new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).formatRange(new Date(v.start), new Date(lastDayOf(v)))} · ${n} days`;
  }
  const same = dayKey(v.start) === dayKey(v.end) || v.end === startOfDay(v.end);
  const times = rangeLabel(v.start, v.end, hour12);
  return `${short(v.start, now)}, ${times}${same ? "" : ` (${short(v.end, now)})`} · ${shortLength(v.end - v.start)}`;
}

const first = (name: string): string => name.trim().split(/\s+/)[0] ?? name;
export function whoSaid(people: readonly Person[], me?: Person): string {
  const names = people.map((p) => (me && samePerson(p, me) ? "You" : first(p.name))).filter(Boolean);
  if (names.length <= 1) return names[0] ?? "";
  if (names.length <= 3) return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

export function lookOf(o: Occurrence, x: { now: number; hour12: boolean; who?: Turnout | undefined; me?: Person | undefined; way?: Way | null | undefined }): Look {
  const v = o.value, whole = isWholeDays(v);
  const all = [v.host, ...v.attendees].filter((p, i, list) => list.findIndex((q) => samePerson(p, q)) === i);
  // This person first, as "You".
  const mine = all.find((p) => x.me && samePerson(p, x.me)), people = mine ? [mine, ...all.filter((p) => p !== mine)] : all;
  const stands = v.end <= x.now ? { said: "Over", now: false } : whole ? null : v.start <= x.now ? { said: timeLeft(v.end - x.now), now: true }
    : v.start - x.now <= AHEAD ? { said: startsIn(v.start - x.now), now: false } : null;
  // An older event says its place in the first line of its notes: said once, as the place.
  const at = splitWhere(v), notes = at.notes.replace(/\n{2,}/g, "\n").trim();
  let site: string | null = null;
  try { site = v.link ? new URL(v.link).hostname.replace(/^www\./, "") : null; } catch { /* a link nobody can open is not shown */ }
  return {
    title: v.title, kind: kindSaid(v), stands, when: whenSaid(v, x.now, x.hour12), repeat: [repeatSaid(v), clockThere(v, x.hour12)].filter(Boolean).join(", at ") || null,
    people: people.length > 1 ? people : [], who: people.length > 1 ? whoSaid(people, x.me) : "",
    coming: x.who && x.who.coming !== null && hasOthers(x.who) ? `${x.who.coming} coming` : null,
    where: at.where, way: v.start > x.now ? waySaid(v, x.way ?? null, x.hour12) : "",
    notes: notes.length > NOTES_MAX ? `${notes.slice(0, NOTES_MAX).trimEnd()}…` : notes, site, onlyMe: o.private,
  };
}

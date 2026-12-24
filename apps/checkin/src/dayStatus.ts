// Who has checked in on a check-in day, who has not yet and who said "Not today", and the one line that says it. Pure.
//
// The people are those the Portal lets add to the project, so viewers are never waited for. Whoever runs the organisation can add
// to every project, so they count only where they take part: they checked in lately, or set the days. When the people cannot be
// read, those who checked in within the last two weeks are counted, and the words say so.
//
// Someone who is away that day, by what they put on the team’s schedule themselves (kit’s whoAway.ts), is not waited for either: they
// stand with those who said "Not today". If they do check in, that is what counts.
//
// It is a quiet line. Nobody is called late, nothing is scored, and names of people who have not checked in are only in the
// details. "Not today" counts when the Portal recorded it from that very person.
import { authorId, isAutomatic, isCapped } from "./checkinBody";
import { awayId, byWords, clock, KEY, type CheckinDay, type DaysEntry } from "./checkinDays";
import type { Update } from "./core";
import { listNames, written, type Person } from "./round";
import type { Member } from "./whosin";

const LATELY_MS = 14 * 86_400_000;

/** `off`: they said nothing here. The team’s schedule says that they are away. */
export interface AwayPerson extends Person { off?: true }
export interface DayStatus {
  /** `none`: nothing is asked of this person: a viewer, or somebody who is away by the schedule. */
  me: "in" | "away" | "open" | "none";
  /** In the order they checked in. */
  posted: Person[];
  /** By name. Null while it is not certain who has not. */
  notYet: Person[] | null;
  away: AwayPerson[];
  /** Whom it counts: the project's people, or whoever checked in lately when those cannot be read. */
  counts: "people" | "lately";
}

/** `people`: undefined while they are being read, null when they cannot be. `off`: who is away that day by the team’s schedule. */
export function dayStatus({ day, feed, entries, people, me, canWrite, nameOf, now, off }: {
  day: CheckinDay; feed: readonly Update[]; entries: readonly DaysEntry[]; people: readonly Member[] | null | undefined;
  me: string; canWrite: boolean; nameOf(id: string): string | undefined; now: number; off?: ReadonlySet<string>;
}): DayStatus {
  const lately = written(feed, now - LATELY_MS), posts = lately.filter(u => u.createdAt >= day.opens && u.createdAt < day.to);
  const names = new Map([...lately.map(u => [u.who, u.author?.name.trim() ?? ""] as const), ...(people ?? []).map(p => [p.id, p.name] as const)]);
  const person = (id: string): Person => ({ id, name: names.get(id) || nameOf(id) || "Someone" });
  const took = new Set([...lately.map(u => u.who), entries.find(e => e.id === KEY)?.by]);
  const counted = new Set(people ? people.filter(p => !p.admin || took.has(p.id)).map(p => p.id) : lately.map(u => u.who));
  if (canWrite && !people) counted.add(me);
  const posted = [...new Set(posts.map(u => u.who))], has = new Set(posted);
  const said = new Set(entries.flatMap(e => e.value.kind === "away" && e.value.day === day.day && e.id === awayId(day.day, e.by) && counted.has(e.by) && !has.has(e.by) ? [e.by] : []));
  const gone = new Set([...counted].filter(id => off?.has(id) && !has.has(id) && !said.has(id)));
  const byName = (a: Person, b: Person) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  // An earlier check-in that is not loaded, or one that does not say who wrote it, may be anybody's.
  const unsure = (isCapped(feed, true) && Math.min(...feed.map(u => u.createdAt)) > day.opens) || feed.some(u => u.createdAt >= day.opens && !authorId(u) && !isAutomatic(u));
  return {
    me: has.has(me) ? "in" : said.has(me) ? "away" : counted.has(me) && !gone.has(me) && canWrite ? "open" : "none",
    posted: posted.map(person), away: [...[...said].map(person), ...[...gone].map((id): AwayPerson => ({ ...person(id), off: true }))].sort(byName),
    notYet: people === undefined || unsure ? null : [...counted].filter(id => !has.has(id) && !said.has(id) && !gone.has(id)).map(person).sort(byName),
    counts: people ? "people" : "lately",
  };
}

/** "Check in by 11:00. Asha and Ben have checked in, 2 to go". `me` and what is theirs to do come first. */
export function dayLine(s: DayStatus, day: CheckinDay, me: string, zone: string, now: number): string {
  const open = now < day.by, by = byWords(day.by, zone, now), left = s.notYet?.length;
  const others = s.posted.filter(p => p.id !== me).map(p => p.name), mine = s.me === "in";
  if (left === 0 && s.counts === "people" && !s.away.length && s.posted.length > 1) return "Everyone has checked in.";
  const lead = mine ? "" : s.me === "away" ? "Not today for you." : s.me === "open" ? (open ? `Check in by ${by}.` : "You can still check in.") : open ? `Check-in day, by ${by}.` : "Check-in day.";
  const names = [...(mine ? ["You"] : []), ...others];
  const have = names.length ? `${listNames(names)} ${names.length === 1 && !mine ? "has" : "have"} checked in` : "";
  // That only I am left is what the line begins with.
  const go = !left || (left === 1 && s.me === "open") ? "" : `${left} to go${s.counts === "lately" ? " of those who checked in lately" : ""}`;
  const rest = [have, go].filter(Boolean).join(", ");
  return [lead, rest && `${rest}.`].filter(Boolean).join(" ");
}

/** What the reminder says. It names the project and the time, and nobody. */
export const reminderWords = (place: string, day: CheckinDay, zone: string): string => `Check-ins: ${place} checks in by ${clock(day.by, zone)}.`;

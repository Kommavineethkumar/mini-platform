// What time it is for a teammate, as pure functions (docs/design/collaboration-framework.md, "Their time of day"): the time there when
// it differs from the reader's, and whether it is an hour in which one would think twice. What an entry may say is
// `@mini/types/teamZone`; `teamZone.ts` feeds these.
import { clockOf, hoursSaid, myZone, offsetIn, type Hours } from "./aboutPeople";
import { dateWords } from "./dateWords";

const HOUR = 60, DAY = 24 * HOUR;
/** Nearer than this the two clocks are as good as the same, and nothing is said. */
const APART = HOUR;
/** The hours in which nothing is said beside a choice about somebody who did not write their own: from eight to seven in the evening, there. */
const FROM = 8 * HOUR, TO = 19 * HOUR;

export interface There {
  /** "23:40", as the reader writes a time. */
  time: string;
  /** A weekend there, or outside their hours: those they wrote about themselves ("Meet your team"), or else early or late. */
  odd: boolean;
  /** "23:40", and on a weekend "11:20 on Saturday": by day only the day says why it is told. */
  when: string;
}

const weekday = dateWords({ weekday: "long", timeZone: "UTC" });

/** The time in `zone`; null when it is less than an hour from the reader's, or not a zone. `hours`: theirs, when they wrote them. `here`: the reader's zone, left out for this computer's. */
export function thereNow(zone: string, now: number, here = myZone(), hours?: Hours): There | null {
  const ahead = offsetIn(zone, now), mine = offsetIn(here, now);
  if (ahead === null || mine === null || Math.abs(ahead - mine) < APART) return null;
  const there = Math.floor(now / 60_000) + ahead;
  // 1 January 1970 was a Thursday.
  const minute = there % DAY, day = (Math.floor(there / DAY) + 4) % 7, weekend = day === 0 || day === 6, time = clockOf(minute);
  const inside = (hours && hoursSaid(hours, now, here)?.inside) ?? (minute >= FROM && minute < TO);
  return { time, odd: weekend || !inside, when: weekend ? `${time} on ${weekday(there * 60_000)}` : time };
}

const names = (all: readonly string[]): string => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`);

/** "It is 23:40 for Priya.", for a choice about these people: the first for whom it is an odd hour, with whoever has the same time. "" for nobody. */
export function oddSays(people: readonly { name: string; there: There | undefined }[]): string {
  const odd = people.flatMap((p) => (p.there?.odd ? [{ name: p.name, when: p.there.when }] : [])), when = odd[0]?.when;
  return when ? `It is ${when} for ${names(odd.filter((p) => p.when === when).map((p) => p.name))}.` : "";
}

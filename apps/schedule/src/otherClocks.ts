// "Find a time" (findTime.ts) looks in the working hours of the person who asks: 8 AM in London is 3 AM in New York. Where a
// teammate is, is not told anywhere here, except by the time zone of the open hours they offer (openHours.ts). With that known,
// times that are daytime for them come first, and each time says what it is on their clock. Pure.
import { samePerson } from "./freeTime";
import { sameClock } from "./kept";
import { addDays, type Person, type Span } from "./model";
import { instantIn, type Offer } from "./openHours";
import { clockIn, readIn } from "./secondClock";

/** Daytime on somebody's own clock, in minutes of the day: wider than working hours, which are not known. */
const FROM = 8 * 60, TO = 20 * 60;

export interface OtherClock { person: Person; zone: string }

/** Those of `people` whose clock is known and reads another time than the one here (`own`). */
export function otherClocks(offers: readonly Offer[], people: readonly Person[], me: Person, own: string, now: number): OtherClock[] {
  return people.flatMap((person) => {
    if (samePerson(person, me)) return [];
    const last = offers.filter((o) => !o.mine && samePerson(o.person, person)).sort((a, b) => b.seq - a.seq)[0];
    return last && !sameClock(last.value.zone, own, now) ? [{ person, zone: last.value.zone }] : [];
  });
}

/** Whether there is somebody on it whose clock nothing here tells. */
export const clockUnknown = (offers: readonly Offer[], people: readonly Person[], me: Person): boolean =>
  people.some((p) => !samePerson(p, me) && !offers.some((o) => samePerson(o.person, p)));

/** When it is not daytime for one of them, in the `days` from the day that starts at `from`. */
export function nightsOf(clocks: readonly OtherClock[], from: number, days: number): Span[] {
  return [...new Set(clocks.map((c) => c.zone))].flatMap((zone) => {
    const first = readIn(addDays(from, -1), zone).day;
    return Array.from({ length: days + 3 }, (_, i) => ({ start: instantIn(zone, first + i, TO), end: instantIn(zone, first + i + 1, FROM) }));
  });
}

/** What a time is for them: "3 AM for Ben", "3 AM for Ben and Asha, 5 PM for 3 people". */
export function saidThere(at: number, clocks: readonly OtherClock[], hour12: boolean): string {
  const by = new Map<string, string[]>();
  for (const c of clocks) { const t = clockIn(at, c.zone, hour12); by.set(t, [...(by.get(t) ?? []), c.person.name]); }
  return [...by].map(([t, names]) => `${t} for ${names.length > 2 ? `${names.length} people` : names.join(" and ")}`).join(", ");
}

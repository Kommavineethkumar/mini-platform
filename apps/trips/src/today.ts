// A day of a trip by the clock: what is on now, what comes next, and what is on at the same time. Pure.
import type { Booking } from "./core";
import { isTime } from "./days";
import type { Entry } from "./plan";

export type Ends = ReadonlyMap<string, string>;
const minutes = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
/** When bookings of one day end, by their ids. An end before its start is the clock of another place, so it says nothing about how long. */
export const endsOf = (bookings: readonly Pick<Booking, "id" | "from" | "fromTime" | "to" | "toTime">[]): Ends =>
  new Map(bookings.flatMap((b) => (b.fromTime && b.toTime && !b.to && b.toTime > b.fromTime ? [[b.id, b.toTime] as const] : [])));

/** When something on a day is over: "Uffizi, until 11:00", a tour from 9 to 12. */
export function endOf(e: Entry, ends: Ends): string | undefined {
  if (!e.time) return undefined;
  const end = e.kind === "booking" ? ends.get(e.id) : /, until ([\d:]{5})$/.exec(e.text)?.[1];
  return isTime(end) && end > e.time ? end : undefined;
}
/** Something of the person's own day: not only for others, and not what they sit out. */
export const isMine = (e: Entry): boolean => !e.iSitOut && !(e.forOthers && !e.forYou);
/** A check-in or a car that waits takes no time of the day that something else could not be in. */
const fills = (e: Entry): boolean => !!e.time && isMine(e) && e.type !== "stay" && e.type !== "car";

/** The ones that cannot both be done, each with the names of the others. Lunch inside a day that was planned whole is fine: it takes a
 *  booking, or an end on both, to be sure. */
export function clashesOf(entries: readonly Entry[], ends: Ends): Map<Entry, string[]> {
  const all = entries.filter(fills), out = new Map<Entry, string[]>();
  const add = (e: Entry, name: string) => { const had = out.get(e) ?? []; if (!had.includes(name)) out.set(e, [...had, name]); };
  all.forEach((a, i) => {
    for (const b of all.slice(i + 1)) {
      if (a.id === b.id) continue;
      const [first, then] = (a.time as string) <= (b.time as string) ? [a, b] : [b, a], end = endOf(first, ends), other = endOf(then, ends);
      const over = first.time === then.time ? !!(end || other) : !!end && (then.time as string) < end;
      if (!over || !(first.kind === "booking" || then.kind === "booking" || (end && other))) continue;
      add(a, b.text); add(b, a.text);
    }
  });
  return out;
}

export interface Moment {
  /** On right now, the last one to start first. */
  now?: Entry; until?: string;
  next?: Entry; /** Minutes until then. */ inMinutes?: number;
  /** What has no time, for whenever it suits. */
  anytime: Entry[];
  /** Whether something of today had a time and is over. */
  over: boolean;
}
/** Today at `now`, for the person: what is only for others, or what they sit out, is not theirs. */
export function momentOf(entries: readonly Entry[], now: string, ends: Ends): Moment {
  const own = entries.filter(isMine), timed = own.filter((e) => e.time).sort((a, b) => ((a.time as string) < (b.time as string) ? -1 : 1));
  const on = timed.filter((e) => { const end = endOf(e, ends); return !!end && (e.time as string) <= now && now < end; }).at(-1), next = timed.find((e) => (e.time as string) > now);
  return {
    ...(on ? { now: on, until: endOf(on, ends) } : {}), ...(next ? { next, inMinutes: minutes(next.time as string) - minutes(now) } : {}),
    anytime: own.filter((e) => !e.time), over: timed.some((e) => e !== on && (e.time as string) <= now),
  };
}
/** "in 5 minutes", "in 1 hour", "in 2 hours 30 minutes". */
export function inText(mins: number): string {
  if (mins < 1) return "now";
  const h = Math.floor(mins / 60), m = mins % 60, say = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  return `in ${[h && say(h, "hour"), m && say(m, "minute")].filter(Boolean).join(" ")}`;
}

/** Whether an entry of today is behind the person: its end has passed, or without one the next thing has begun. */
export function isBehind(e: Entry, entries: readonly Entry[], now: string, ends: Ends): boolean {
  if (!e.time || e.time > now) return false;
  const end = endOf(e, ends);
  return end ? end <= now : entries.some((x) => x !== e && !!x.time && x.time > (e.time as string) && x.time <= now) || minutes(now) - minutes(e.time) >= 60;
}

/** Where the marks of a day stand on its line, from 0 to 100. Nothing where one line would say nothing. */
export function lineOf(entries: readonly Entry[], now: string): { now: number; marks: { at: number; past: boolean }[] } | null {
  const times = [...new Set(entries.filter((e) => e.time && isMine(e)).map((e) => e.time as string))].sort(), [first] = times, last = times.at(-1);
  if (times.length < 2 || !first || !last) return null;
  const from = Math.min(minutes(first), minutes(now)), to = Math.max(minutes(last), minutes(now)), at = (t: string) => Math.round(((minutes(t) - from) / (to - from)) * 1000) / 10;
  return { now: at(now), marks: times.map((t) => ({ at: at(t), past: t <= now })) };
}

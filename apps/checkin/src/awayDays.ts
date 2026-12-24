// Whom the lists of who has checked in do not wait for: people who are away on all of the days a list is about, by what they put on
// the team's schedule themselves (kit's whoAway.ts asks). For a week that is Monday to Friday: whoever is here for one day of it counts.
import { useMemo } from "preact/hooks";
import { mini } from "@mini/sdk";
import { awayThrough, useWhoAway, type DaySpan } from "@mini/kit";

const key = (at: number, add = 0): string => { const d = new Date(at), day = new Date(d.getFullYear(), d.getMonth(), d.getDate() + add); return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`; };
export const dayOf = (at: number): DaySpan => ({ from: key(at), to: key(at) });
/** Monday to Friday of the week that begins at `start`. */
export const workWeek = (start: number): DaySpan => ({ from: key(start), to: key(start, 4) });

/** Their bare ids; nothing is asked while there are no days. */
export function useAwayAll(days: DaySpan | null): ReadonlySet<string> {
  const who = useWhoAway(mini, days ? [days] : []), from = days?.from ?? "", to = days?.to ?? "";
  return useMemo(() => awayThrough(who, from, to), [who, from, to]);
}

// Who goes shopping for the team workspace or project in front, and when (trips.ts has the rules), and the one change to it: a person's
// own trip. In a personal workspace nothing is opened.
import type { CollabScope } from "@mini/sdk";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Done } from "./api";
import { dayOf } from "./days";
import { clockNow } from "./remind";
import { myName, same } from "./shared";
import { told } from "./told";
import { isOver, readTrip, readTrips, type Trip, tripKey, type TripEntry, type TripOp, tripProblem, TRIPS, tripText, type TripValue, tripWhen } from "./trips";
import { placeName, problem, roomError, useTeamRoom } from "./useTeamRoom";

/** How many are named above the list. */
const SHOWN = 3;

export interface TripOut { id: string; name: string; mine: boolean; text: string; over: boolean }
export interface Trips {
  place: string;
  mayWrite: boolean;
  /** Those who go from today on, the first to go first. */
  all: readonly TripOut[];
  /** The person's own, as it stands. */
  own?: Trip;
  /** Says when the person goes, in place of what they said before. */
  say: (date: string, time: string) => Promise<Done>;
  /** Takes it off: they are back, or do not go. */
  takeOff: () => Promise<Done>;
}

/** Undefined in a personal workspace. */
export function useTrips(team: CollabScope | undefined, today: string): Trips | undefined {
  const { room, rs } = useTeamRoom<TripValue>(TRIPS, team?.key, tripProblem);
  const entries = rs.entries as readonly TripEntry[], trips = useMemo(() => readTrips(entries, today), [entries, today]);
  const [now, setNow] = useState(() => clockNow(new Date()));
  // "goes" is "was going" from the time that was said on.
  const waiting = trips.some((t) => t.time && !isOver(t, today, now));
  useEffect(() => {
    if (!waiting) return;
    setNow(clockNow(new Date()));
    const each = setInterval(() => setNow(clockNow(new Date())), 20_000);
    return () => clearInterval(each);
  }, [waiting]);
  if (!team?.self) return undefined;
  const me = team.self.id, name = myName(team.self.name), key = tripKey(me);
  const send = async (op: TripOp): Promise<void> => { if (!room) throw problem("The shared list is still opening. Try again in a moment."); try { await room.batch([op]); } catch (e) { throw roomError(e, "list"); } };
  const held = (): TripValue | undefined => room?.get(key)?.value;
  const set = (to: TripValue | undefined): Promise<void> => send(to ? { op: "set", id: key, value: to } : { op: "del", id: key });
  const change = async (to: TripValue | undefined, message: string): Promise<Done> => {
    const was = held();
    if (!same(was, to)) await set(to);
    return { message, undo: async () => { if (!same(held(), to)) throw problem("It was changed again since, so it was left as it is.", "conflict"); await set(was); } };
  };

  return {
    place: placeName(team), mayWrite: !!room && !rs.readOnly && rs.status !== "loading" && rs.status !== "access-removed" && rs.status !== "closed",
    all: trips.map((t) => ({ id: t.who.id, name: t.who.name, mine: t.who.id === me, text: tripText(t, me, today, now), over: isOver(t, today, now) })).sort((a, b) => Number(a.over) - Number(b.over)).slice(0, SHOWN),
    own: trips.find((t) => t.who.id === me),
    async say(date, time) {
      const at = new Date(), to = readTrip(date, time, dayOf(at), clockNow(at)), done = await change({ name, ...to }, `Everyone in ${placeName(team)} sees that you go shopping ${tripWhen(to, dayOf(at))}.`);
      told({ shopping: "said when they go shopping" });
      return done;
    },
    takeOff: () => change(undefined, "It no longer says that you go shopping."),
  };
}

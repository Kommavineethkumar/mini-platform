// What of a trip is still to book. Such a thing is a booking that is `open`, so it keeps its day, its place and its note when it is
// booked. On a shared trip one person can say that they will do it (`taker`), so that nobody books it twice. Pure.
import { isFor, problem, type Booking, type Teammate } from "./core";

/** Who will book a thing: `who`, or nobody. Only `instead` takes it from somebody else. */
export function withTaker(b: Booking, who: Teammate | null, self: string, instead = false): Booking {
  const { taker, ...rest } = b;
  if (!b.open) throw problem(`“${b.title}” is booked already.`, "conflict");
  if (taker && taker.id !== self && taker.id !== who?.id && !instead) throw problem(`${taker.name} will book it already.`, "conflict");
  return who ? { ...rest, taker: { id: who.id, name: who.name } } : rest;
}
/** What this person has to think of: what they will book themselves, for whomever it is, and what nobody does yet, without what is only for
 *  others. So it wants all the bookings of the trip, not only the ones for this person. */
export const leftToBook = (bookings: readonly Booking[], self?: string): Booking[] => bookings.filter((b) => b.open && (b.taker ? b.taker.id === self : isFor(b, self)));
/** "1 thing to book" */
export const toBookText = (n: number): string => `${n} ${n === 1 ? "thing" : "things"} to book`;

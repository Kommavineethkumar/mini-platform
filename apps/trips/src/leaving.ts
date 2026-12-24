// What somebody said that they do for a shared trip: bring for everyone, book, or do before it. Who does not go after all can leave that to the
// others. It runs in the view alone, over the trip's room (teamRooms.ts).
import type { WorkerCtx } from "@mini/sdk/worker";
import { isFor, noteChanged, problem, putBack, setAside, type Booking, type Bring, type Contents, type Teammate, type Todo } from "./core";
import { localDay } from "./days";
import { names } from "./people";
import { driverOf, freeSeats, withMe } from "./seats";
import { change, newId } from "./store";
import type { TripOut } from "./worker";

/** What is still theirs to do, in words, with the ids to hand it over by. A booking that is for them alone is nobody else's to make. */
export function stillTheirs({ people = [], bring = [], bookings, todo = [] }: Pick<TripOut, "people" | "bring" | "bookings" | "todo">): { id: string; does: string; what: string }[] {
  const me = people.find((p) => p.you)?.id;
  if (!me) return [];
  return [
    ...bring.filter((b) => b.who === me).map((b) => ({ id: b.id, does: "Bring", what: b.amount > 1 ? `${b.name} × ${b.amount}` : b.name })),
    ...bookings.filter((b) => b.open && b.taker === me && !b.for?.every((id) => id === me)).map((b) => ({ id: b.id, does: "Book", what: b.title })),
    ...todo.filter((t) => t.who === me && !t.done).map((t) => ({ id: t.id, does: "Do", what: t.text })),
  ];
}

/** Who does each thing now, by its id: null while nobody does. What is booked, done or for everyone is not there: nobody can take it. */
const doers = (c: Contents): Map<string, Teammate | null> => new Map([
  ...c.bring.map((b) => [b.id, b.who ?? null] as const), ...c.bookings.filter((b) => b.open).map((b) => [b.id, b.taker ?? null] as const), ...c.todo.filter((t) => !t.done && !t.all).map((t) => [t.id, t.who ?? null] as const),
]);

/** Nobody does these any more, as far as they are still this person's. Null when none of them was. `key`: what `takeBack` finds them by. */
export async function handOver(ctx: WorkerCtx, trip: string, ids: readonly string[]): Promise<{ left: number; key: string } | null> {
  const key = newId(), day = localDay(Date.now());
  // Who did each of them. When a teammate takes one at the same moment this runs again, and some may have gone to the team by then.
  const had = new Map<string, Partial<Bring & Booking & Todo>>();
  const left = await change(ctx, trip, ({ name, team }, c) => {
    if (!team) throw problem(`“${name}” is not shared any more.`, "conflict");
    const was = doers(c), their = ({ id }: { id: string }): boolean => ids.includes(id) && was.get(id)?.id === team.self.id;
    const bring = c.bring.map((b): Bring => { if (!their(b)) return b; const { who, ...rest } = b; had.set(b.id, { who, packed: b.packed }); return { ...rest, packed: false }; });
    const bookings = c.bookings.map((b): Booking => { if (!their(b)) return b; const { taker, ...rest } = b; had.set(b.id, { taker }); return rest; });
    const todo = c.todo.map((t): Todo => { if (!their(t)) return t; const { who, ...rest } = t; had.set(t.id, { who }); return rest; });
    const next = { ...c, bring, bookings, todo }, now = doers(next), went = [...had.keys()].filter((id) => now.get(id) === null);
    const old = <T extends { id: string }>(all: T[]): T[] => all.map((x) => ({ ...x, ...had.get(x.id) }));
    const { removed } = setAside({ ...c, bring: old(c.bring), bookings: old(c.bookings), todo: old(c.todo) }, went, key, day);
    return { ...(went.length ? { contents: noteChanged({ ...next, removed }, key) } : {}), out: went.length };
  });
  return left ? { left, key } : null;
}

/** Gives back what `handOver` left to the others, as far as nobody took it since. Says what stays as it is, if anything does. */
export async function takeBack(ctx: WorkerCtx, trip: string, key: string): Promise<string | undefined> {
  const stay = await change(ctx, trip, ({ team }, c) => {
    const r = c.removed.find((x) => x.key === key), now = doers(c);
    if (!r) throw problem("It can no longer be brought back.", "not_found");
    const free = <T extends { id: string }>(all: T[]): T[] => all.filter((x) => now.get(x.id) === null);
    const back = { ...r, bring: free(r.bring), bookings: free(r.bookings), todo: free(r.todo) };
    const all = [...r.bring.map((b) => ({ id: b.id, what: b.name })), ...r.bookings.map((b) => ({ id: b.id, what: b.title })), ...r.todo.map((t) => ({ id: t.id, what: t.text }))];
    return { contents: putBack({ ...c, removed: c.removed.map((x) => (x === r ? back : x)) }, key), out: all.filter(({ id }) => { const who = now.get(id); return who !== null && who?.id !== team?.self.id; }).map((x) => `“${x.what}”`) };
  });
  if (stay.length) return `${names(stay)} ${stay.length === 1 ? "was taken or changed since, so it was left as it is" : "were taken or changed since, so they were left as they are"}.`;
}

/** A free seat that the person took: the booking of the car, and its title. */
export interface Seat { id: string; title: string }
/** Gives up the free seats that the person took, and says which. Whose car it is stays in it, also when somebody else booked it: that is for them to say. */
export const giveUpSeats = (ctx: WorkerCtx, trip: string): Promise<Seat[]> => change(ctx, trip, ({ team }, c) => {
  const me = team?.self.id, out: Seat[] = [];
  const bookings = c.bookings.map((b) => { if (!team || !b.seats || !b.for || !isFor(b, me) || driverOf(b)?.id === me || b.for[0]?.id === me) return b; out.push({ id: b.id, title: b.title }); return withMe(b, { team }, false); });
  return { ...(out.length ? { contents: { ...c, bookings } } : {}), out };
});
/** Takes those seats again, as far as they are still free. Says which are not, if any. */
export async function takeSeats(ctx: WorkerCtx, trip: string, seats: readonly Seat[]): Promise<string | undefined> {
  const gone = await change(ctx, trip, ({ team }, c) => {
    const had = new Set(seats.map((s) => s.id)), back = c.bookings.filter((b) => had.has(b.id) && freeSeats(b) && !isFor(b, team?.self.id)), ids = new Set(back.map((b) => b.id));
    const mine = new Set(c.bookings.filter((b) => b.for && isFor(b, team?.self.id)).map((b) => b.id));
    return { ...(team && back.length ? { contents: { ...c, bookings: c.bookings.map((b) => (ids.has(b.id) ? withMe(b, { team }, true) : b)) } } : {}), out: seats.filter((s) => !ids.has(s.id) && !mine.has(s.id)) };
  });
  if (gone.length) return `No seat is free any more in ${names(gone.map((s) => `“${s.title}”`))}.`;
}

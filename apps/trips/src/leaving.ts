// What somebody said that they do for a shared trip: bring for everyone, book, or do before it. Who does not go after all can leave that to the
// others. It runs in the view alone, over the trip's room (teamRooms.ts).
import type { WorkerCtx } from "@mini/sdk/worker";
import { noteChanged, problem, setAside, type Booking, type Bring, type Todo } from "./core";
import { localDay } from "./days";
import { change, newId } from "./store";
import type { TripOut, Undo } from "./worker";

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

/** Nobody does these any more, as far as they are still this person's. Null when none of them was. */
export async function handOver(ctx: WorkerCtx, trip: string, ids: readonly string[]): Promise<{ left: number; undo: Undo } | null> {
  const key = newId(), day = localDay(Date.now());
  const left = await change(ctx, trip, ({ name, team }, c) => {
    if (!team) throw problem(`“${name}” is not shared any more.`, "conflict");
    const me = team.self.id, asked = new Set(ids), their = (x: { id: string }, who?: { id: string }): boolean => asked.has(x.id) && who?.id === me;
    const bring = c.bring.map((b): Bring => { if (!their(b, b.who)) return b; const { who: _who, ...rest } = b; return { ...rest, packed: false }; });
    const bookings = c.bookings.map((b): Booking => { if (!b.open || !their(b, b.taker)) return b; const { taker: _taker, ...rest } = b; return rest; });
    const todo = c.todo.map((t): Todo => { if (t.done || !their(t, t.who)) return t; const { who: _who, ...rest } = t; return rest; });
    const went = [...bring.filter((b, i) => b !== c.bring[i]), ...bookings.filter((b, i) => b !== c.bookings[i]), ...todo.filter((t, i) => t !== c.todo[i])].map((x) => x.id);
    return { ...(went.length ? { contents: noteChanged({ ...setAside(c, went, key, day), bring, bookings, todo }, key) } : {}), out: went.length };
  });
  return left ? { left, undo: { action: "trips.putback.v1", input: { trip, key }, title: "Take these back" } } : null;
}

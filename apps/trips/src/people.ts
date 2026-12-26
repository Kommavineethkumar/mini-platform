// Who there is to name on a shared trip: the person, those who are going, and whoever booked something or will, brings or does something or has a booking for them already. Pure.
import type { Contents, Teammate, Trip } from "./core";

export interface Someone extends Teammate { /** The person themselves. */ you?: true }

export function peopleOf({ team }: Trip, c: Pick<Contents, "bookings" | "bring" | "todo">): Someone[] {
  if (!team) return [];
  const all = new Map<string, Someone>([[team.self.id, { ...team.self, you: true }]]);
  for (const p of [...team.going, ...c.bookings.map((b) => (b.open ? b.taker : (b.who ?? b.by))), ...c.bookings.flatMap((b) => b.for ?? []), ...c.bring.map((b) => b.who), ...c.todo.map((t) => t.who)]) if (p && !all.has(p.id)) all.set(p.id, { id: p.id, name: p.name });
  return [...all.values()];
}

/** "you, Asha and 3 more". */
export function names(all: readonly string[], most = 3): string {
  const some = all.length > most ? [...all.slice(0, most - 1), `${all.length - most + 1} more`] : [...all];
  const last = some.pop() ?? "";
  return some.length ? `${some.join(", ")} and ${last}` : last;
}

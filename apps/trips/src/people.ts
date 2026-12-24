// Who there is to name on a shared trip: the person, those who are going, and whoever booked or brings something already. Pure.
import type { Contents, Teammate, Trip } from "./core";

export interface Someone extends Teammate { /** The person themselves. */ you?: true }

export function peopleOf({ team }: Trip, c: Pick<Contents, "bookings" | "bring">): Someone[] {
  if (!team) return [];
  const all = new Map<string, Someone>([[team.self.id, { ...team.self, you: true }]]);
  for (const p of [...team.going, ...c.bookings.map((b) => (b.open ? undefined : (b.who ?? b.by))), ...c.bring.map((b) => b.who)]) if (p && !all.has(p.id)) all.set(p.id, { id: p.id, name: p.name });
  return [...all.values()];
}
/** The start of a sentence about someone: "You", "Asha". */
export const nameOf = (p: Someone | undefined): string => (p?.you ? "You" : (p?.name ?? "Someone"));

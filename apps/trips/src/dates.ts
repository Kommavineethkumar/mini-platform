// Suggested dates for a shared trip that has none yet: anyone suggests some, everyone says which suit them, and one of them becomes the
// trip's dates. Suggesting runs in the view alone, over the trip's room (teamRooms.ts), like what one person brings for everyone.
import type { WorkerCtx } from "@mini/sdk/worker";
import { DAYS_MAX, full, parseDay, problem, type DateIdea } from "./core";
import { daysBetween, localDay, rangeText } from "./days";
import { change, newId } from "./store";
import type { Undo } from "./worker";

export interface DatesOut {
  id: string; from: string; to: string;
  /** "14 to 21 May" */
  text: string; days: number;
  /** Whether they suit the person, and the names of the others whom they suit. */
  iCan: boolean; can: string[];
  /** The teammate who suggested them. */
  addedBy?: string;
}

/** The suggestions as one person reads them, the earliest first: they keep their place while people answer. */
export const datesOut = (all: readonly DateIdea[], self: string, today: string): DatesOut[] => all.map(({ id, from, to, by, can = [] }): DatesOut => ({
  id, from, to, text: rangeText(from, to, today), days: daysBetween(from, to) + 1, iCan: can.some((p) => p.id === self), can: can.filter((p) => p.id !== self).map((p) => p.name), ...(by && by.id !== self ? { addedBy: by.name } : {}),
})).sort((a, b) => (`${a.from} ${a.to} ${a.id}` < `${b.from} ${b.to} ${b.id}` ? -1 : 1));

/** The one that suits the most people, when that says something: at least two, and more than any other. */
export function bestOf(all: readonly DatesOut[]): DatesOut | null {
  const many = (d: DatesOut): number => d.can.length + (d.iCan ? 1 : 0), [first, second] = [...all].sort((a, b) => many(b) - many(a));
  return first && many(first) > 1 && (!second || many(second) < many(first)) ? first : null;
}

export async function suggestDates(ctx: WorkerCtx, trip: string, first: string, last: string): Promise<{ id: string; text: string; undo: Undo }> {
  const from = parseDay(first, "The first day"), to = parseDay(last, "The last day") || from, today = localDay(Date.now()), id = newId();
  if (!from) throw problem("Give the first day.");
  if (to < from) throw problem("The last day is before the first one. Change one of them.");
  if (daysBetween(from, to) >= DAYS_MAX) throw problem(`A trip can be at most ${DAYS_MAX} days long.`);
  if (to < today) throw problem("These days are over already. Pick later ones.");
  const text = rangeText(from, to, today);
  await change(ctx, trip, ({ name, team, from: set }, c) => {
    if (!team) throw problem(`“${name}” is not shared any more.`, "conflict");
    if (set) throw problem(`“${name}” has its dates by now.`, "conflict");
    if (c.dates.some((d) => d.from === from && d.to === to)) throw problem(`${text} is suggested already.`, "conflict");
    return { contents: full({ ...c, dates: [...c.dates, { id, from, to, by: team.self }] }), out: null };
  });
  return { id, text, undo: { action: "trips.remove.v1", input: { trip, items: [id] }, title: `Take ${text} away again` } };
}

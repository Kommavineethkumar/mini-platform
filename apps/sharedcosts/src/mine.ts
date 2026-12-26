// The person's own side of the shared costs between two days, in every group: what they paid and what their part came to. Each
// line is in its group's currency, and so is each sum: nothing is converted. Pure.
import { effectsOf, type Entry, type Group, isPayment } from "./group";
import { toDecimal } from "./money";
import { titleOf } from "./words";

export interface MineLine {
  id: string; group: string; currency: string; kind: "cost" | "payment"; date: string; what: string;
  /** What the person paid. */
  paid: number;
  /** Their part of a cost. For a payment: what they got. */
  part: number;
  /** For a payment: the other one's name. */
  person?: string;
}
export interface MineOut {
  lines: MineLine[];
  /** For each currency, the costs together: payments between people only settle them. */
  sums: { currency: string; paid: number; part: number }[];
  /** Groups nothing can be said about, and why. */
  leftOut: { group: string; why: string }[];
}

/** Why a group's costs say nothing about this person, or null. */
export const whyNot = (g: Group): string | null =>
  g.team?.unread ? "It is shared with a team and has not been read on this computer yet." : g.people.some((p) => p.me) ? null : "You have not said who you are in this group.";

export function mineIn(all: readonly { group: Group; entries: readonly Entry[] }[], leftOut: MineOut["leftOut"], from: string, to: string): MineOut {
  const sums = new Map<string, { paid: number; part: number }>();
  const lines = all.flatMap(({ group: g, entries }) => {
    const me = g.people.find((p) => p.me)?.id;
    return entries.flatMap((e): MineLine[] => {
      const x = e.date < from || e.date > to ? undefined : effectsOf(e, g.currency).find((y) => y.person === me);
      if (!x || !(x.paid || x.part)) return [];
      const line = { id: e.id, group: g.name, currency: g.currency, date: e.date, what: titleOf(e, g.people), paid: toDecimal(x.paid, g.currency), part: toDecimal(x.part, g.currency) };
      if (isPayment(e)) return [{ ...line, kind: "payment", person: g.people.find((p) => p.id === (e.from === me ? e.to : e.from))?.name ?? "" }];
      const was = sums.get(g.currency) ?? { paid: 0, part: 0 };
      sums.set(g.currency, { paid: was.paid + x.paid, part: was.part + x.part });
      return [{ ...line, kind: "cost" }];
    });
  }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return { lines, sums: [...sums].map(([currency, s]) => ({ currency, paid: toDecimal(s.paid, currency), part: toDecimal(s.part, currency) })), leftOut };
}

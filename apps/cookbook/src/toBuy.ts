// What there is to buy for some days, as a list with a box for each thing: what is left on the shopping list, with what the
// planned dinners need that is not on it yet. Only looks: the list itself stays as it is. Pure.
import type { GroupOut } from "./shopping";

export interface ToBuyOut { from: string; to: string; dinners: string[]; groups: GroupOut[]; count: number; text: string; leftOut: string[] }

export function toBuy(groups: readonly GroupOut[]): Pick<ToBuyOut, "groups" | "count" | "text"> {
  const open = groups.map((g) => ({ ...g, items: g.items.filter((i) => !i.ticked) })).filter((g) => g.items.length);
  return {
    groups: open, count: open.reduce((n, g) => n + g.items.length, 0),
    text: open.map((g) => `### ${g.name}\n\n${g.items.map((i) => `- [ ] ${[i.name, i.amount].filter(Boolean).join(", ")}`).join("\n")}`).join("\n\n"),
  };
}

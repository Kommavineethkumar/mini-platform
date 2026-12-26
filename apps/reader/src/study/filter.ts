// Finding a card among one PDF's excerpts: the same words as the search over every PDF (library.ts), and what is left of the tree.
import { searchStudies } from "./library";
import { mapOrder, type MapBranch, type MapCard } from "./model";

/** The chapters with a card that holds every word of `query`, those cards side by side: what each hangs under may not be among them. */
export function filterMap(map: readonly MapBranch[], query: string): MapBranch[] {
  const [found] = searchStudies([{ path: "", title: "", excerpts: mapOrder([...map]) }], query);
  const ids = new Set(found?.excerpts.map((e) => e.id));
  const flat = (cards: readonly MapCard[]): MapCard[] => cards.flatMap((c) => [...(ids.has(c.excerpt.id) ? [{ ...c, children: [] }] : []), ...flat(c.children)]);
  return map.map((b) => ({ ...b, cards: flat(b.cards) })).filter((b) => b.cards.length > 0);
}

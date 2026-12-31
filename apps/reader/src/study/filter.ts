// Finding a card among one PDF's excerpts: the same words as the search over every PDF (library.ts), and what is left of the tree.
import { searchStudies } from "./library";
import { HUES, mapOrder, type Hue, type MapBranch, type MapCard } from "./model";

/** The chapters with a card that holds every word of `query` and wears `hue`, if one is asked for, those cards side by side: what each hangs under may not be among them. */
export function filterMap(map: readonly MapBranch[], query: string, hue?: Hue): MapBranch[] {
  const [found] = searchStudies([{ path: "", title: "", excerpts: mapOrder([...map]) }], query);
  const ids = new Set(found?.excerpts.filter((e) => !hue || e.hue === hue).map((e) => e.id));
  const flat = (cards: readonly MapCard[]): MapCard[] => cards.flatMap((c) => [...(ids.has(c.excerpt.id) ? [{ ...c, children: [] }] : []), ...flat(c.children)]);
  return map.map((b) => ({ ...b, cards: flat(b.cards) })).filter((b) => b.cards.length > 0);
}

/** The colours these cards wear and how many each, in the order the swatch shows them. */
export function huesIn(cards: readonly { hue: Hue }[]): { hue: Hue; n: number }[] {
  return HUES.map((hue) => ({ hue, n: cards.filter((c) => c.hue === hue).length })).filter((h) => h.n > 0);
}

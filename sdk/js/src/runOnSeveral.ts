// "Run a recipe on these 7…": several picked things handed to Recipes at once, from any app. Only what each one is, where it is
// and what it is called travels, never what is in it, and nothing runs until the person presses Run in Recipes. An app that
// may open views sends it as `params.forThings`; Files sends the same as the data of its `recipe.run` intent.
//
//   const some = several(picked.filter(ok).map(forNote), { private: picked.filter(closed).length });
//   if (some) row(some.label, () => mini.ui.openView({ app: RECIPES_APP, view: "main", params: { forThings: some.data } }));
//
// Pure. The sending app decides what may go: its own rules on private, closed and team things hold for every item, and what it
// left out goes along as a count and a reason, so that Recipes can say it.

/** The most one hand-over holds, as many as one list of runs makes. */
export const SEVERAL_MAX = 50;
/** So many more go along, to be run on after those: Recipes offers them when the first 50 are done. */
export const SEVERAL_MORE = 50;
/**
 * Why something picked did not go. `private`: only the person sees it. `closed`: it holds keys or passwords. `shared`: it is in a
 * team's space. `runs`: it is a recipe or a notebook itself. `elsewhere`: it is not in the place a recipe reads. `unsaved`: it has
 * no address a recipe can open. `over`: it came after the first 50 (the next ones of these are in `more`).
 */
export const WHY_LEFT = ["private", "closed", "shared", "runs", "elsewhere", "unsaved", "over"] as const;
export type WhyLeft = (typeof WHY_LEFT)[number];
export interface LeftOut { why: WhyLeft; n: number }

export interface SeveralThings<T> {
  /** What goes, in the order it was picked: at most 50. */
  data: { things: T[]; /** The ones after those, at most 50 too, counted in `left` as well. */ more?: T[]; left?: LeftOut[] };
  /** The menu row, which says when not all of them go. */
  label: string;
}

/** The hand-over for `things`, or null when nothing that was picked may go. */
export function several<T>(things: readonly T[], left: Partial<Record<Exclude<WhyLeft, "over">, number>> = {}): SeveralThings<T> | null {
  if (!things.length) return null;
  const go = things.slice(0, SEVERAL_MAX), counts: Partial<Record<WhyLeft, number>> = { ...left, over: things.length - go.length };
  const out = WHY_LEFT.flatMap((why): LeftOut[] => { const n = counts[why] ?? 0; return n > 0 ? [{ why, n }] : []; });
  const label = things.length > go.length ? `Run a recipe on the first ${SEVERAL_MAX}…` : go.length === 1 ? "Run a recipe on this…" : `Run a recipe on these ${go.length}…`;
  const more = things.slice(SEVERAL_MAX, SEVERAL_MAX + SEVERAL_MORE);
  return { data: { things: go, ...(more.length ? { more } : {}), ...(out.length ? { left: out } : {}) }, label };
}

// "Actions it may use" in the editor, in the order a person needs it: the ones the recipe may use already, then every app's,
// and with a search only what fits its words. There can be two hundred of them. Pure.
export interface Pickable { id: string; title: string; appId: string; appName?: string; description?: string }
export interface PickGroup<A> { id: string; list: A[] }

const fold = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");

/**
 * `first`: the ids that stand at the top (what was ticked when the list was last drawn anew, so a row does not jump away under the
 * press that ticks it). A search looks through the title, the app and what the action says of itself, for every word; a title
 * that holds them all comes before the rest of its app.
 */
export function pickGroups<A extends Pickable>(byApp: readonly (readonly [string, readonly A[]])[], first: ReadonlySet<string>, q: string): { chosen: A[]; groups: PickGroup<A>[] } {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) {
    return {
      chosen: byApp.flatMap(([, list]) => list.filter((a) => first.has(a.id))),
      groups: byApp.map(([id, list]) => ({ id, list: list.filter((a) => !first.has(a.id)) })).filter((g) => g.list.length),
    };
  }
  const holds = (hay: string) => words.every((w) => hay.includes(w));
  const groups = byApp.map(([id, list]) => {
    const fit = list.filter((a) => holds(fold(`${a.title} ${a.appName ?? ""} ${a.description ?? ""}`)));
    const named = fit.filter((a) => holds(fold(`${a.title} ${a.appName ?? ""}`)));
    return { id, list: [...named, ...fit.filter((a) => !named.includes(a))] };
  }).filter((g) => g.list.length);
  return { chosen: [], groups };
}

// "Show only" under the field: the places what is typed was found in, each with how much is there ("Notes 3", "Tasks 5+"), so one
// press leaves the rest out. The same places as "in notes budget" (typedPlace.ts), and more that nobody has to know a word for:
// Mini's other apps, and each app that finds things of its own. Pure: what was found, in; the places and their counts, out.
import { MORE_PER_KIND, type MoreKind } from "../../state/crossSources";
import { PER_KIND, type CrossHit, type CrossKind } from "../../state/crossSearch";
import type { PaletteItem } from "../../state/rank";
import { THINGS_PER_APP, thingOf, type AppSearch } from "../picker/appThings";
import { TYPED_PLACES, type TypedPlace } from "./typedPlace";

/** Places with no word to type for them: the strip is the way in. */
export const MORE_PLACES: readonly TypedPlace[] = [
  { word: "kind:notebook", label: "Moldable", icon: "book", kinds: ["notebook"] },
  { word: "kind:capital", label: "Capital", icon: "chart", kinds: ["capital"] },
  { word: "kind:session", label: "Terminal", icon: "term", kinds: ["session"] },
  { word: "kind:routine", label: "Routines", icon: "clock", kinds: ["routine"] },
];
const KIND_PLACES: readonly TypedPlace[] = [...TYPED_PLACES.filter((p) => p.kinds), ...MORE_PLACES];
const APP = "app:";

/** One app's own things as a place. */
export const thingsPlace = (s: Pick<AppSearch, "appId" | "label">, icon = "grid"): TypedPlace => ({ word: `${APP}${s.appId}`, label: s.label, icon, kinds: [], things: s.appId });
/** A place by its word, as a kept search holds it; undefined when nothing by that word can be looked in now. */
export function placeFor(word: string, now: readonly TypedPlace[], searches: readonly AppSearch[]): TypedPlace | undefined {
  const app = word.startsWith(APP) ? searches.find((s) => s.appId === word.slice(APP.length)) : undefined;
  return app ? thingsPlace(app) : now.find((p) => p.word === word && p.kinds) ?? MORE_PLACES.find((p) => p.word === word);
}
/** Its name, also when it cannot be looked in now; null for an app that has gone. */
export const placeName = (word: string, searches: readonly AppSearch[]): string | null => placeFor(word, TYPED_PLACES, searches)?.label ?? null;

const SHORT: ReadonlySet<CrossKind> = new Set<MoreKind>(["event", "document", "notebook", "capital", "session", "routine"]);
const capOf = (k: CrossKind): number => (SHORT.has(k) ? MORE_PER_KIND : PER_KIND);

export interface FoundPlace { place: TypedPlace; n: number; /** Its list was cut short, so there may be more than `n`. */ more: boolean }

/** Every place that has something, in the order the places are always in, so a chip stays where it was as the words change. */
export function foundIn(hits: readonly Pick<CrossHit, "id" | "kind">[], things: readonly PaletteItem[]): FoundPlace[] {
  const by = new Map<CrossKind, Set<string>>();
  for (const h of hits) by.set(h.kind, (by.get(h.kind) ?? new Set()).add(h.id));
  const out: FoundPlace[] = KIND_PLACES.flatMap((place) => {
    const kinds = place.kinds ?? [], n = kinds.reduce((sum, k) => sum + (by.get(k)?.size ?? 0), 0);
    return n ? [{ place, n, more: kinds.some((k) => (by.get(k)?.size ?? 0) >= capOf(k)) }] : [];
  });
  const apps = new Map<string, FoundPlace>();
  for (const it of things) {
    const d = thingOf(it);
    if (!d || d.changes) continue; // "Add … to Books" is no thing that was found.
    const had = apps.get(d.search.appId) ?? { place: thingsPlace(d.search, it.icon), n: 0, more: false };
    apps.set(d.search.appId, { ...had, n: had.n + 1, more: had.n + 1 >= THINGS_PER_APP });
  }
  return [...out, ...apps.values()];
}

/** "3", or "5+" where the list was cut short. */
export const countWords = (f: Pick<FoundPlace, "n" | "more">): string => `${f.n}${f.more ? "+" : ""}`;

/** Places that stand in the strip; the rest are behind "More". */
export const STRIP_MAX = 4;
/** Those in sight and those behind "More". The one that is on is always in sight. One left over is no reason for a "More". */
export function stripParts(list: readonly FoundPlace[], on: string | undefined): { shown: FoundPlace[]; rest: FoundPlace[] } {
  if (list.length <= STRIP_MAX + 1) return { shown: [...list], rest: [] };
  const first = list.slice(0, STRIP_MAX), at = list.findIndex((f) => f.place.word === on);
  const shown = at >= STRIP_MAX ? [...first.slice(0, STRIP_MAX - 1), list[at]] : first;
  return { shown, rest: list.filter((f) => !shown.includes(f)) };
}

/** The place one step on or back from `on`; null is everywhere, which the round goes through. */
export function stepPlace(list: readonly FoundPlace[], on: string | undefined, dir: 1 | -1): TypedPlace | null {
  const round: (TypedPlace | null)[] = [null, ...list.map((f) => f.place)], at = Math.max(0, round.findIndex((p) => p?.word === on));
  return round[(at + dir + round.length) % round.length];
}

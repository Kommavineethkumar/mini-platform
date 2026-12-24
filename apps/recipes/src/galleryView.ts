// What the Recipes tab shows at rest: the first few of each chore, the ones whose app is not here folded away, and near the top
// what the person made and what they run most. Everything else is one press away. Pure: no DOM, no storage. Drawn by ui/Gallery.tsx.
import type { Recipe } from "./core";
import { type GroupId, groupRecipes, missingApps, missingNames } from "./gallery";

/** How many of a chore show at rest: a line of cards, or as much as reads at a glance where they stand under each other. */
export const fewFor = (columns: number): number => (columns === 2 ? 4 : 3);
/** One's own: more of them, in a list that is long only past `OWN_MAX`. */
export const ownFewFor = (columns: number): number => (columns === 1 ? 4 : 6);
const OWN_MAX = 8;

// ---------------------------------------------------------------- run most

/** How often each recipe was run by hand, by its id, from the kept runs (`KEY.recent`, as stored). A run skipped on purpose is none. */
export function timesRun(recent: unknown): Map<string, number> {
  const times = new Map<string, number>();
  if (!Array.isArray(recent)) return times;
  for (const r of recent as ({ recipeId?: unknown; status?: unknown } | null)[]) {
    if (typeof r?.recipeId === "string" && r.status !== "skipped") times.set(r.recipeId, (times.get(r.recipeId) ?? 0) + 1);
  }
  return times;
}
/** Once is a try; twice is a use. */
const USED = 2;
/** Mini's own recipes the person runs most, at most `max`: the most often first, and of equals the one run last. */
export function usedMost(recipes: readonly Recipe[], times: ReadonlyMap<string, number>, max: number): Recipe[] {
  const at = [...times.keys()]; // the kept runs are newest first
  return recipes.filter((r) => r.builtin && (times.get(r.id) ?? 0) >= USED)
    .sort((a, b) => (times.get(b.id) ?? 0) - (times.get(a.id) ?? 0) || at.indexOf(a.id) - at.indexOf(b.id)).slice(0, max);
}

// ---------------------------------------------------------------- the sections

export type SectionId = GroupId | "start" | "used" | "found";
export interface Section {
  id: SectionId; label: string;
  /** The cards in sight. */
  recipes: Recipe[];
  /** How many stand here, in sight or not. */
  count: number;
  /** All that work here, when some of them are not in sight or could be put away again. */
  all?: number;
  /** The ones that need an app that is not here, and what they need, in words. */
  away?: { recipes: Recipe[]; says: string };
}

const SAYS_MAX = 2;
/** "3 more need Bills or Habits", "1 needs Files", "7 need other apps, such as Board and Focus". */
export function awayWords(away: readonly Recipe[], installed: ReadonlySet<string>, more: boolean): string {
  const n = `${away.length}${more ? " more" : ""} ${away.length === 1 ? "needs" : "need"}`;
  const one = away.length === 1 && away[0] ? missingApps(away[0], installed) : [];
  if (one.length) return `${n} ${one.join(" and ")}`;
  const times = new Map<string, number>();
  for (const r of away) { const { all, oneOf } = missingNames(r, installed); for (const name of [...all, ...oneOf]) times.set(name, (times.get(name) ?? 0) + 1); }
  const names = [...times].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  return names.length <= SAYS_MAX ? `${n} ${names.join(" or ")}` : `${n} other apps, such as ${names.slice(0, SAYS_MAX).join(" and ")}`;
}

/** The names under which what a person opened is remembered, while the view is open. */
export const allKey = (id: SectionId): string => `${id} all`;
export const awayKey = (id: SectionId): string => `${id} away`;

export interface Look {
  installed: ReadonlySet<string>; columns: number;
  /** A few to start with (gallery.ts `startWith`). Not beside the ones run most: a person who has those knows their way. */
  start: readonly Recipe[];
  times: ReadonlyMap<string, number>;
  /** Recipes that a routine runs: they stand first in their group. */
  scheduled: ReadonlySet<string>;
  /** `allKey` and `awayKey` of what is open. */
  open: ReadonlySet<string>;
  /** A recipe that has to be in sight, wherever it is. */
  show?: string | null;
}

/** Every recipe once: one's own, then the ones run most (or a few to start with above both), then each chore. */
export function sectionsOf(recipes: readonly Recipe[], look: Look): Section[] {
  const { installed, columns, times, scheduled, open, show } = look;
  const used = usedMost(recipes, times, fewFor(columns));
  const start = used.length ? [] : look.start;
  const top = new Set([...start, ...used].map((r) => r.id));
  const groups = groupRecipes(recipes.filter((r) => !top.has(r.id)), installed).map((g): Section => {
    const own = g.id === "yours";
    // What the person made is never folded away for an app that is missing: its card says so.
    const away = own ? [] : g.recipes.filter((r) => missingApps(r, installed).length);
    const here = g.recipes.filter((r) => !away.includes(r));
    const first = (r: Recipe): number => (own ? times.get(r.id) ?? 0 : scheduled.has(r.id) ? 1 : 0);
    here.sort((a, b) => first(b) - first(a));
    const few = own ? ownFewFor(columns) : fewFor(columns);
    // One more is shown rather than hidden behind a button that is as tall.
    const long = here.length > (own ? OWN_MAX : few + 1);
    const cut = long && !open.has(allKey(g.id)) && !here.slice(few).some((r) => r.id === show);
    return {
      id: g.id, label: g.label, count: g.recipes.length, recipes: cut ? here.slice(0, few) : here, ...(long ? { all: here.length } : {}),
      ...(away.length ? { away: { recipes: open.has(awayKey(g.id)) || away.some((r) => r.id === show) ? away : [], says: awayWords(away, installed, here.length > 0) } } : {}),
    };
  });
  const at = groups[0]?.id === "yours" ? 1 : 0;
  return [
    ...(start.length ? [{ id: "start" as const, label: "Start here", recipes: [...start], count: start.length }] : []),
    ...groups.slice(0, at),
    ...(used.length ? [{ id: "used" as const, label: "You run these most", recipes: used, count: used.length }] : []),
    ...groups.slice(at),
  ];
}

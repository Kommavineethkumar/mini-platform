// The searches a person kept (state/keptSearches.ts) as rows of the launcher: the last few with nothing typed, one by its name or
// words as they are typed, all of them for "searches". Pure.
import { fold } from "../../state/words";
import { titleMatch, type PaletteItem } from "../../state/rank";
import { keptTitle, type KeptSearch } from "../../state/keptSearches";
import type { PaletteGroup } from "./bar";
import { PICK_UP_GROUP_KEY } from "./pickUp";

export const KEPT_GROUP_KEY = "launcher:kept";
export const KEPT_TITLE = "Your searches";
/** With nothing typed. */
export const KEPT_SHOWN = 4;
/** Found by their name among other results. */
const KEPT_FOUND = 2;
const PREFIX = "kept:";

export const keptOf = (it: PaletteItem | undefined): KeptSearch | null => (it?.id.startsWith(PREFIX) ? (it.data as { kept: KeptSearch }).kept : null);

const ALL = /^\s*(?:(?:my|your|kept|saved)\s+)?searches\s*$/i;
/** "searches", "my searches", "saved searches": all of them are asked for. */
export const asksForKept = (q: string): boolean => ALL.test(q);

/** Which of them stand in the list for what is typed. `list`: this workspace's, the last used first. `only`: the one place looked in. */
export function keptFor(list: readonly KeptSearch[], q: string, only?: string): KeptSearch[] {
  const query = q.trim(), here = only ? list.filter((k) => k.place === only) : list;
  if (!query) return here.slice(0, KEPT_SHOWN);
  if (only) return [];
  if (asksForKept(query)) return [...list];
  // One that looks everywhere for just what is typed would only say it again.
  return list.filter((k) => k.place || k.name || fold(k.q) !== fold(query)).map((k) => ({ k, n: Math.max(titleMatch(query, keptTitle(k)), titleMatch(query, k.q)) }))
    .filter((x) => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, KEPT_FOUND).map((x) => x.k);
}

/** "3 new", "20 or more new" and where it looks. `place`: the name of its place, null when its app has gone. */
export function keptSub(k: KeptSearch, place: string | null, news: number): string {
  const where = k.place ? (place ? `Only in ${place}` : "Its app is not in Mini now") : "Everywhere";
  return [news ? `${news} new` : "", k.name ? `“${k.q}”` : "", where].filter(Boolean).join(" · ");
}
export const keptRow = (k: KeptSearch, place: string | null, news: number): PaletteItem => ({ id: `${PREFIX}${k.id}`, kind: "view", title: keptTitle(k), sub: keptSub(k, place, news), icon: "star", data: { kept: k } });

/** With nothing typed under "Pick up again", before the long lists; while typing, after what was found first; asked for by name, first. */
export function placeKept(groups: readonly PaletteGroup[], items: PaletteItem[], q: string): PaletteGroup[] {
  if (!items.length) return [...groups];
  const group: PaletteGroup = { kind: "view", key: KEPT_GROUP_KEY, title: KEPT_TITLE, items };
  if (asksForKept(q)) return [group, ...groups];
  const first = groups.findIndex((g) => !g.key), picked = groups.findIndex((g) => g.key === PICK_UP_GROUP_KEY);
  const at = q.trim() ? Math.min(1, groups.length) : picked >= 0 ? picked + 1 : first < 0 ? groups.length : first;
  return [...groups.slice(0, at), group, ...groups.slice(at)];
}

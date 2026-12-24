// Which pages teammates added to a shared tab group since this person last looked into it. Kept on this computer only and told to
// nobody. By page and not by time, because the clocks of two people's computers differ. The state is in ../teamGroups.ts.
import type { TeamGroupPageRow, TeamGroupRow } from "./teamGroups";

/** For each group: the pages the person has seen in it, and the added ones that the list has already pointed out by their number. */
export type SeenGroups = Readonly<Record<string, { readonly seen: readonly string[]; readonly told: readonly string[] }>>;
const GROUPS_KEPT = 60;

const words = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
export function seenGroupsFrom(v: unknown): SeenGroups {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).slice(-GROUPS_KEPT).flatMap(([id, x]) => (x && typeof x === "object" ? [[id, { seen: words((x as { seen?: unknown }).seen), told: words((x as { told?: unknown }).told) }]] : [])));
}

/** The pages teammates added since. None for a group the person never saw: that one is new as a whole. */
export function addedPages(row: TeamGroupRow, all: SeenGroups): TeamGroupPageRow[] {
  const was = Object.hasOwn(all, row.id) ? all[row.id] : undefined;
  return was ? row.pages.filter((p) => !p.mine && !was.seen.includes(p.id)) : [];
}
/** Of those, the ones the list has not pointed out yet. */
export const untoldPages = (row: TeamGroupRow, all: SeenGroups): TeamGroupPageRow[] => addedPages(row, all).filter((p) => !all[row.id]?.told.includes(p.id));

/**
 * The person looked: `into` a group, at all its pages; at the list, only at how many each group gained, or at a group for the first time.
 * The same object when that changes nothing.
 */
export function looked(all: SeenGroups, rows: readonly TeamGroupRow[], into: boolean): SeenGroups {
  const next = { ...all };
  let changed = false;
  for (const row of rows) {
    const known = Object.hasOwn(all, row.id) ? all[row.id] : undefined, told = known && !into ? untoldPages(row, all) : [];
    if (known && !(into ? row.pages.some((p) => !known.seen.includes(p.id)) : told.length)) continue;
    changed = true;
    // The newest at the end, so the ones let go are those not looked at for longest.
    delete next[row.id];
    next[row.id] = known && !into ? { seen: known.seen, told: addedPages(row, all).map((p) => p.id) } : { seen: row.pages.map((p) => p.id), told: [] };
  }
  return changed ? Object.fromEntries(Object.entries(next).slice(-GROUPS_KEPT)) : all;
}

const cut = (s: string) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);
/** "Ben added 2 pages to “Trip”", "The team added 3 pages to 2 shared tab groups". */
export function addedToWords(news: readonly { row: TeamGroupRow; pages: readonly TeamGroupPageRow[] }[]): string {
  const pages = news.flatMap((n) => n.pages), who = new Set(pages.map((p) => p.by.id)).size === 1 ? pages[0]?.by.name || "A teammate" : "The team";
  return `${who} added ${pages.length === 1 ? "a page" : `${pages.length} pages`} to ${news.length === 1 ? `“${cut(news[0]?.row.name ?? "")}”` : `${news.length} shared tab groups`}`;
}

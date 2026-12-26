// Gravity (lab `labs.gravity`, design hub sidebar.html#gravity): "float back the moment something you are doing makes them
// relevant". Sunk tabs (Later, in the Tabs lens's Most used sort) that are related to the row in front are offered back, with
// the reason, and only the person's press brings them back (gravity.ts `liftTabs`, with Undo). Nothing moves by itself.
//
// Related means one of two things the sidebar already knows, ids and addresses only, never page text:
//   kin    the sunk tab and the row in front are linked by Kin (`from`): it opened the row, was opened from it, found by it…
//   cited  the row in front is an Agent chat whose newest run cited the sunk tab's page (its `found:` rows, which carry the
//          page as origin and path).
// Never for a private or redacted row, on either side. Pure, tested in gravityResurface.test.ts.
import { isPrivate as rowPrivate, kinGraph, kinLabel } from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

/** At most this many tabs are offered at once (the nearest relatives first). */
export const RESURFACE_MAX = 3;

export interface ResurfaceRow {
  entry: SbEntry;
  /** How it is related to the row in front, in words: "opened from Ring buffers", "cited in Ring buffers". */
  why: string;
}

export interface Resurface {
  /** The row in front, whose relatives these are; null when what is in front is not a row (a note open in Notes, gravityFront.ts). */
  focus: SbEntry | null;
  /** What the row in front is called. */
  about: string;
  /** When what is related is, for an event on now or soon (gravitySoon.ts): "which starts in 5 min". */
  when?: string;
  rows: ResurfaceRow[];
  /** Which offer this is (the row in front and the tabs offered), so "Not now" holds only for this one. */
  id: string;
}

/** A page's address as the Agent publishes what a run cited: origin and path, no query or fragment, no trailing slash. */
export function pageKey(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : "";
    return `${u.protocol}//${u.host.toLowerCase().replace(/^www\./, "")}${path}`;
  } catch {
    return null;
  }
}

/**
 * The sunk tabs related to `focus`, with why, or null when there are none (or `focus` is missing, private or redacted).
 * `sunk` is what the weight sort sank; `all` is every row the sidebar shows (for Kin and the Agent's found rows);
 * `isPrivate` adds the app's own privacy declaration to the row's mark.
 */
export function resurfaceOf(
  focus: SbEntry | undefined,
  sunk: readonly SbEntry[],
  all: readonly SbEntry[],
  isPrivate: (e: SbEntry) => boolean = rowPrivate,
): Resurface | null {
  if (!focus || rowPrivate(focus) || isPrivate(focus) || !sunk.length) return null;
  const about = focus.title.trim() || "this";
  const fk = keyOf(focus);
  const candidates = new Map<string, SbEntry>();
  for (const e of sunk) if (e.kind === "tab" && !rowPrivate(e) && !isPrivate(e) && keyOf(e) !== fk) candidates.set(keyOf(e), e);
  if (!candidates.size) return null;

  const rows: ResurfaceRow[] = [];
  const taken = new Set<string>();
  const take = (e: SbEntry, why: string) => {
    const k = keyOf(e);
    if (taken.has(k)) return;
    taken.add(k);
    rows.push({ entry: e, why });
  };

  // Kin: direct relatives of the row in front, in the graph's order (where it came from first).
  for (const r of kinGraph(all, []).of(fk)) {
    const e = candidates.get(r.key);
    if (e) take(e, kinLabel(r.rel, r.dir, about));
  }

  // Cited: pages the row in front found (its app's `found` rows), matched to sunk tabs by address.
  const cited = new Set<string>();
  for (const e of all) {
    if (e.appId !== focus.appId || rowPrivate(e)) continue;
    if (!e.from?.some((l) => l.rel === "found" && l.id === focus.id && (l.appId ?? e.appId) === focus.appId)) continue;
    const p = pageKey(e.url);
    if (p) cited.add(p);
  }
  if (cited.size) {
    for (const e of candidates.values()) {
      const p = pageKey(e.url);
      if (p && cited.has(p)) take(e, `cited in ${about}`);
    }
  }

  if (!rows.length) return null;
  const shown = rows.slice(0, RESURFACE_MAX);
  return { focus, about, rows: shown, id: [fk, ...shown.map((r) => keyOf(r.entry)).sort()].join("\u001f") };
}

/** What the offer says: one tab by name, or how many. */
export function resurfaceSentence(r: Resurface): string {
  const when = r.when ? `, ${r.when}` : "";
  return r.rows.length === 1
    ? `“${r.rows[0].entry.title}” moved to Later and is related to ${r.about}${when}.`
    : `${r.rows.length} tabs that moved to Later are related to ${r.about}${when}.`;
}

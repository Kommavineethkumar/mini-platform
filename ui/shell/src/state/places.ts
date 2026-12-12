// Pins as places (design hub sidebar.html#places, queue row 12 "Gravity, with Pins as places"), the shell's half. The Browser
// keeps each pinned tab's place (the page it was pinned on) and, while the tab shows another page, publishes the entry with a
// `home` action labelled "Back to …" (apps/browser/src/core/place.ts). The favourites grid reads that action to show the tile
// as away from its place, with the way back one press away. Pinned tabs carry no weight, so Gravity never sinks one.
import { keyOf, type SbEntry } from "./sidebarModel";

/** The action id the Browser offers on a pinned tab that is away from its place. */
export const PLACE_HOME_ACTION = "home";

export interface Away {
  /** The button's words, as the app gave them ("Back to Bulk API"). */
  back: string;
  /** The place's name ("Bulk API"). */
  place: string;
}

/** Is this favourite a pinned tab away from its place: the app offers the way back. Never for a placeholder or a private row. */
export function placeAway(e: SbEntry): Away | null {
  if (e.kind !== "tab" || !e.pinned || e.redacted || e.private) return null;
  const a = e.actions?.find((x) => x.id === PLACE_HOME_ACTION);
  if (!a || !a.label.trim()) return null;
  const back = a.label.trim();
  return { back, place: back.replace(/^Back to\s+/i, "") || back };
}

// ---------------------------------------------------------------- Places (the next step)
//
// The Browser offers, on a pinned tab that keeps a place: `home` while away ("Back to …"), `place` at the place with a kept
// spot ("Back to where you were"), `spot` at the place ("Remember this spot"), and `forgetSpot` when the page lost the kept
// spot ("Forget the moved spot"). The Places section reads only those actions; the spot itself (scroll and selection) never
// leaves the Browser.

/** At the place with a kept spot: bring the page back to it. */
export const PLACE_SPOT_ACTION = "place";
/** At the place: keep where the person is now. */
export const PLACE_KEEP_ACTION = "spot";
/** The kept spot is no longer on the page. */
export const PLACE_MOVED_ACTION = "forgetSpot";
/** Removing a place unpins its tab (a pin is a place); the tab itself stays open. */
export const PLACE_REMOVE_ACTION = "unpin";

// More places on one page ("Two pins on one page are two different places", apps/browser/src/core/place.ts `MorePlace`): the
// Browser offers `place:<id>` ("Back to Bulk API, halfway down") for each other place it keeps on a pinned tab's page, or
// `movedPlace:<id>` when the page lost that one. The shell lists each as its own place after the tab's first; removing one
// sends `forgetPlace:<id>`, and its Undo `restorePlace:<id>`. The names say where on the page, never the page's words.
export const MORE_PLACE_OPEN = "place:";
export const MORE_PLACE_MOVED = "movedPlace:";
export const MORE_PLACE_FORGET = "forgetPlace:";
export const MORE_PLACE_RESTORE = "restorePlace:";
const MORE_ID = /^[a-z0-9]{1,40}$/i;

export interface Place {
  entry: SbEntry;
  /** Unique among the places: the entry's key, and for another place on the same page its id after it. */
  key: string;
  /** For another place on the same page: the Browser's id for it (null for the page's first place). */
  more: string | null;
  /** The place's name: from "Back to …" while away, else the tab's title. */
  name: string;
  away: boolean;
  /** A spot is kept and can be gone back to. */
  spot: boolean;
  /** The page lost the kept spot. */
  moved: boolean;
  /** The action to send after showing the tab, to open the place where the person was; null = showing the tab is all. */
  open: string | null;
  /** The tab can be unpinned from here (or, for another place on the page, that place forgotten). */
  removable: boolean;
  /** The action that removes it: `unpin`, or `forgetPlace:<id>` for another place on the page. */
  remove: string | null;
}

const has = (e: SbEntry, id: string) => !!e.actions?.some((a) => a.id === id);

/**
 * An app's pinned item that keeps a place (Notes publishes each pinned note this way, round thirteen): an `item` row with
 * `unpin` and at least one of the place actions. Items have no "away": the place is the item itself, and the spot in it is
 * the app's (a heading anchor in Notes, apps/notes/src/place.ts). A pinned Agent chat is one too (a `chat` row with the same
 * actions; its spot is the message being read, apps/agent/src/core/place.ts).
 */
const placeItem = (e: SbEntry) => (e.kind === "item" || e.kind === "chat") && has(e, PLACE_REMOVE_ACTION) && (has(e, PLACE_SPOT_ACTION) || has(e, PLACE_KEEP_ACTION) || has(e, PLACE_MOVED_ACTION));

/** A pinned tab (or an app's pinned item) that keeps a place, as its app says; never a placeholder or a private row. */
export function placeOf(e: SbEntry): Place | null {
  if (e.redacted || e.private) return null;
  if (placeItem(e)) {
    const moved = has(e, PLACE_MOVED_ACTION);
    const spot = has(e, PLACE_SPOT_ACTION);
    return { entry: e, key: keyOf(e), more: null, name: e.title, away: false, spot, moved, open: spot ? PLACE_SPOT_ACTION : null, removable: true, remove: PLACE_REMOVE_ACTION };
  }
  if (e.kind !== "tab" || !e.pinned) return null;
  const a = placeAway(e);
  const moved = has(e, PLACE_MOVED_ACTION);
  const spot = has(e, PLACE_SPOT_ACTION);
  if (!a && !spot && !moved && !has(e, PLACE_KEEP_ACTION)) return null;
  const removable = has(e, PLACE_REMOVE_ACTION);
  return {
    entry: e, key: keyOf(e), more: null, name: a?.place ?? e.title, away: !!a, spot, moved,
    open: a ? PLACE_HOME_ACTION : spot ? PLACE_SPOT_ACTION : null,
    removable, remove: removable ? PLACE_REMOVE_ACTION : null,
  };
}

/**
 * The other places a pinned tab keeps on its page, as the Browser offers them (`place:<id>`, `movedPlace:<id>`), in its order.
 * Named from the action's own words ("Back to Bulk API, halfway down"). Only for a tab that is a place itself, or an app's
 * pinned item that is one (Notes offers the same ids for more places in one note: "Back to Queue notes, under Durable queues").
 */
export function morePlacesOf(e: SbEntry): Place[] {
  if (e.redacted || e.private) return [];
  if (!(e.kind === "tab" && e.pinned) && !placeItem(e)) return [];
  const out: Place[] = [];
  for (const a of e.actions ?? []) {
    const open = a.id.startsWith(MORE_PLACE_OPEN);
    const moved = !open && a.id.startsWith(MORE_PLACE_MOVED);
    if (!open && !moved) continue;
    const id = a.id.slice(open ? MORE_PLACE_OPEN.length : MORE_PLACE_MOVED.length);
    if (!MORE_ID.test(id) || out.some((p) => p.more === id)) continue;
    const name = a.label.trim().replace(open ? /^Back to(\s+|$)/i : /^Forget the moved place(\s+|$)/i, "").trim();
    if (!name) continue;
    out.push({
      entry: e, key: `${keyOf(e)}\u001f${id}`, more: id, name, away: false, spot: open, moved,
      open: open ? a.id : null, removable: true, remove: `${MORE_PLACE_FORGET}${id}`,
    });
  }
  return out;
}

/** Every place among the entries, in the order they come (the favourites' order, then each app's items); a tab's other places on its page follow it. */
export const placesOf = (entries: readonly SbEntry[]): Place[] =>
  entries.flatMap((e) => { const p = placeOf(e); return p ? [p, ...morePlacesOf(e)] : []; });

/** Does this action go back to a place (so the app is shown first): the page's first place, its spot, or another place on it. */
export const opensPlace = (action: unknown): boolean =>
  action === PLACE_SPOT_ACTION || action === PLACE_HOME_ACTION || (typeof action === "string" && action.startsWith(MORE_PLACE_OPEN) && MORE_ID.test(action.slice(MORE_PLACE_OPEN.length)));

/** The short word beside a place in the list. */
export function placeStatus(p: Place): string {
  if (p.moved) return "Spot moved";
  if (p.away) return "Away";
  if (p.spot) return "Spot kept";
  return "";
}

/** The row's name for assistive technology: what pressing it does. */
export function placeLabel(p: Place): string {
  const status = p.moved ? "the kept spot moved" : p.away ? `away, ${p.entry.title} is open now` : p.spot ? "back to where you were" : "";
  return status ? `Open ${p.name}, ${status}` : `Open ${p.name}`;
}

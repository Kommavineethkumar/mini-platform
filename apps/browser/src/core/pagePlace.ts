// Pins as places, from the page itself (design hub sidebar.html#places: "Scroll the page, click a paragraph, press Pin this
// place"; queue row 12 "Gravity, with Pins as places"; Labs `labs.gravity`, which the shell tells the Browser, gravity.ts).
// Until now a place could be pinned, kept or added only from a tab's menu (Mini's sidebar or the tab strip). The page's own
// right-click menu now offers the same steps where the person is reading, with what they selected: Pin this place, Pin this
// place too (another place on the same page), Move your spot here, and, away from the place, Back to … and Pin this page
// instead. Each runs only on the person's press and uses the steps the tab menu already has (core/sidebar.ts `planAction`).
// Anything that moves or forgets (the pin moves the tab among the pinned; a new spot replaces the old one; a new page for the
// pin gives up the old place) gets Undo for `PAGE_PLACE_UNDO_MS`, which does nothing once the tab changed since.
// Never for a private tab, the agent's tab or a page that is not on the web. Pure: tested in pagePlace.test.ts.
import { atPlace, canAddPlace, canTakeBackPlace, hasSpot, isAway, isMoved, placeName, samePlace, type Spot } from "./place";
import type { TabAction } from "./tabs";
import type { Tab, TabsState } from "./types";
import { isWebUrl } from "./url";

/** The step a press runs: the tab menu's own action ids (core/sidebar.ts). */
export type PagePlaceAction = "pin" | "spot" | "addPlace" | "home" | "rehome";

export interface PagePlaceItem { action: PagePlaceAction; label: string }

/** How long the Undo on the toast holds. */
export const PAGE_PLACE_UNDO_MS = 10_000;

/** Can this tab's page be made a place from its own menu: not private, not the agent's, a web page. */
const canPlace = (t: Tab | undefined): t is Tab => !!t && !t.private && !t.agent && isWebUrl(t.url);

/**
 * The place steps the page's menu offers for tab `t`, in order. `selection` is what the person selected on the page (only
 * whether there is one counts: the passage is read from the page when the step runs, never from the menu).
 */
export function pagePlaceItems(t: Tab | undefined, selection = ""): PagePlaceItem[] {
  if (!canPlace(t)) return [];
  const sel = selection.trim() !== "";
  if (!t.pinned) return [{ action: "pin", label: sel ? "Pin this place, with the selected words" : "Pin this place" }];
  if (isAway(t)) return [{ action: "home", label: `Back to ${placeName(t)}` }, { action: "rehome", label: "Pin this page instead" }];
  if (!atPlace(t)) return [];
  // No spot yet (the page could not be read when it was pinned), or the kept one is no longer on the page: keep this one.
  if (!hasSpot(t) || isMoved(t)) return [{ action: "spot", label: sel ? "Pin this place, with the selected words" : "Pin this place" }];
  const out: PagePlaceItem[] = [];
  if (canAddPlace(t)) out.push({ action: "addPlace", label: "Pin this place too" });
  out.push({ action: "spot", label: "Move your spot here" });
  return out;
}

/** What Undo puts back after a press from the page's menu. */
export type PagePlaceUndo =
  /** The tab was pinned: unpin it and put it back where it was in the list, in its group. */
  | { kind: "pin"; id: string; url: string; group: string | null; beforeId: string | null; at: number }
  /** A spot was kept: put back the spot it replaced (none, or one the page had lost), only while the new one is still kept. */
  | { kind: "spot"; id: string; url: string; was: Spot | null; moved: boolean; kept: number; at: number }
  /** The page became the place: bring back the place it gave up (core/place.ts `takeBackPlace`). */
  | { kind: "rehome"; id: string; at: number };

const find = (s: TabsState, id: string) => s.tabs.find((t) => t.id === id);

/**
 * What Undo would put back after `action` turned `before` into `after` at `now`, or null when the press changed nothing
 * that Undo could take back (it did not run, or it only went back to the place or added a place).
 */
export function pagePlaceUndoOf(action: PagePlaceAction, id: string, before: TabsState, after: TabsState, now: number): PagePlaceUndo | null {
  const b = find(before, id), a = find(after, id);
  if (!canPlace(b) || !a?.pinned || !a.home) return null;
  if (action === "pin") {
    if (b.pinned) return null;
    // The tab that came after it among the unpinned ones, so Undo puts it back in front of that tab.
    const i = before.tabs.findIndex((t) => t.id === id);
    const next = before.tabs.slice(i + 1).find((t) => !t.pinned);
    return { kind: "pin", id, url: a.home.url, group: b.group ?? null, beforeId: next?.id ?? null, at: now };
  }
  if (action === "spot") {
    const kept = a.home.spot;
    if (!kept || !atPlace(a) || b.home?.spot?.at === kept.at) return null;
    return { kind: "spot", id, url: a.home.url, was: b.home?.spot ?? null, moved: b.home?.moved === true, kept: kept.at, at: now };
  }
  if (action === "rehome") {
    if (!b.home || samePlace(b.home.url, a.home.url) || !a.given) return null;
    return { kind: "rehome", id, at: now };
  }
  return null;
}

/**
 * The tab actions that undo `u` in `s` at `now`, or null when it can no longer be undone: too late, the tab closed, or what
 * the press made was changed since (unpinned or pinned elsewhere, another spot kept, the place given up some other way).
 */
export function pagePlaceUndoPlan(u: PagePlaceUndo, s: TabsState, now: number): TabAction[] | null {
  if (now - u.at < 0 || now - u.at > PAGE_PLACE_UNDO_MS) return null;
  const t = find(s, u.id);
  if (!t?.pinned || t.private || t.agent || !t.home) return null;
  if (u.kind === "pin") {
    if (!samePlace(t.home.url, u.url)) return null;
    const out: TabAction[] = [{ type: "pin", id: u.id, pinned: false }];
    const next = u.beforeId ? find(s, u.beforeId) : undefined;
    if (next && !next.pinned) out.push({ type: "move", id: u.id, beforeId: next.id });
    else if (!u.beforeId) out.push({ type: "move", id: u.id, beforeId: null });
    if (u.group && s.groups.some((g) => g.id === u.group) && next?.group !== u.group) out.push({ type: "setGroup", id: u.id, group: u.group });
    return out;
  }
  if (u.kind === "spot") {
    if (!atPlace(t) || !samePlace(t.home.url, u.url) || t.home.spot?.at !== u.kept) return null;
    if (!u.was) return [{ type: "placeSpot", id: u.id, spot: null }];
    return [{ type: "placeSpot", id: u.id, spot: u.was }, ...(u.moved ? [{ type: "placeMoved", id: u.id, moved: true } as TabAction] : [])];
  }
  return canTakeBackPlace(t, now) ? [{ type: "placeBack", id: u.id, now }] : null;
}

/** What the toast says after a press that Undo can take back. */
export function pagePlaceWords(u: PagePlaceUndo, after: TabsState, before: TabsState): string {
  const a = find(after, u.id);
  const name = a ? placeName(a) : "";
  if (u.kind === "pin") {
    const spot = a?.home?.spot;
    if (!spot) return `Pinned ${name || "this page"}. Its spot couldn't be read, so it opens at the top.`;
    return spot.sel ? `Pinned this place on ${name}. Mini will bring you back to this passage.` : spot.pick ? `Pinned this place on ${name}. Mini will bring you back to this paragraph.` : `Pinned this place on ${name}. Mini will bring you back here.`;
  }
  if (u.kind === "spot") {
    const kept = a?.home?.spot;
    const where = kept?.sel ? "to this passage" : kept?.pick ? "to this paragraph" : "here";
    return u.was ? `Moved your spot on ${name}. Mini will bring you back ${where}.` : `Mini will bring you back ${where} on ${name}.`;
  }
  const b = find(before, u.id);
  const old = b ? placeName(b) : "";
  return old ? `Pinned this page instead of ${old}.` : "Pinned this page instead.";
}

/** What Undo says it did, or why it did nothing. */
export function pagePlaceUndoneWords(u: PagePlaceUndo, done: boolean): string {
  if (!done) return "That changed since, so it stays as it is.";
  return u.kind === "pin" ? "Unpinned it, back where it was." : u.kind === "spot" ? "Put your earlier spot back." : "Brought back the place you had.";
}

/** What the toolbar's pin button shows and runs (`toolbarPlaceStep`). */
export interface ToolbarPlaceStep extends PagePlaceItem {
  /** The tab is pinned and showing its place, so the button is drawn pressed, as the star is for a bookmarked page. */
  active: boolean;
}

/**
 * The one place step the Browser's own toolbar offers for tab `t` (the hub's "Pin this place" button in the page's bar, beside
 * the address), or null when the tab offers none. It is the page menu's first step, so the toolbar and the menu never disagree:
 * Pin this place on an unpinned page, Back to … while away, Pin this place when no spot is kept or it was lost, Pin this place
 * too while the page has room for another place, else Move your spot here. The toolbar cannot see a selection, so its words
 * never name one; the step itself still keeps the selected words, as pinning from the tab menu does. Runs only on a press,
 * through `pagePlaceRun.ts`, with the same Undo.
 */
export function toolbarPlaceStep(t: Tab | undefined): ToolbarPlaceStep | null {
  const first = pagePlaceItems(t)[0];
  if (!first || !t) return null;
  return { ...first, active: t.pinned && atPlace(t) };
}

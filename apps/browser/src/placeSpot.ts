// Pins as places, the spot (design hub sidebar.html#places, queue row 12): keeping where the person is on a pinned tab's
// place, and bringing the page back there when the person opens the place. The rules and page scripts are in core/place.ts;
// this file runs them through the Browser's page-script path (pages.ts `evalIn`, handed in by the caller) and writes the
// answer into the tab list (`placeSpot`, `placeMoved`). Every run starts from the person's press: pinning from the sidebar,
// "Pin this page instead", "Remember this spot", "Keep another place on this page", "Back to …", "Back to where you were", or
// opening a place in Places. The spot stays in the tab list on this device; nothing of it is sent anywhere.
import { atPlace, canAddPlace, captureSpotScript, matchesPrimarySpot, morePlaceNames, morePlaces, placeName, readRestore, readSpot, restoreSpotScript, samePlace, sameSpot, type PagePoint, type PrimarySpotReview, type Spot } from "./core/place";
import type { TabAction } from "./core/tabs";
import type { Tab, TabsState } from "./core/types";
import { mini } from "./mini";
import { dispatch, tabs } from "./state";
import { gravityOn } from "./gravity";

/** Runs a script in one tab's page (pages.ts `evalIn` for that tab). */
export type PageRun = (script: string) => Promise<unknown>;

export interface PlaceSpotDeps {
  tabs: () => TabsState;
  dispatch: (...a: TabAction[]) => Promise<unknown>;
  toast: (text: string) => void;
  now: () => number;
  wait: (ms: number) => Promise<void>;
  /** A new id for another place on a page (letters and digits). */
  uid?: () => string;
  /** Light the paragraph for a moment when going back finds it (Gravity on). Off when not given. */
  light?: () => boolean;
}

const ORDINAL = ["second", "third", "fourth"];
function primarySpotReview(t: Tab | undefined, spot: Spot, url?: string): PrimarySpotReview | undefined {
  if (!t?.home) return undefined;
  const review = { id: t.id, profile: t.profile, openedAt: t.openedAt, homeUrl: t.home.url, spot, url };
  return matchesPrimarySpot(t, review) ? review : undefined;
}

/** After a place's page loads, tries at these moments (ms after the load) while the page may still be drawing its text. */
export const RESTORE_TRIES_MS = [250, 900, 2400];
/** A pending restore is dropped when the page has not loaded this long after "Back to …". */
export const RESTORE_PENDING_MS = 30_000;

export function createPlaceSpots(deps: PlaceSpotDeps) {
  /** tab id -> the spot to bring the page back to once the place's page loads, with the address it waits for. */
  const pending = new Map<string, { url: string; spot: Spot; until: number; placeId?: string; primary?: PrimarySpotReview }>();
  let seq = 0;
  const uid = deps.uid ?? (() => `p${deps.now().toString(36)}${(++seq).toString(36)}`);
  const tab = (id: string): Tab | undefined => deps.tabs().tabs.find((t) => t.id === id);

  /**
   * Read where the person is on the place's page and keep it. Says so unless `quiet` (a spot that rides on a pin). With `add`,
   * keep it as another place on the page instead of the first one's spot. With `at`, the paragraph under that point in the
   * page's view is the one kept (Pin this place from the page's own menu, where the person pointed).
   */
  async function keepHere(tabId: string, run: PageRun, quiet = false, add = false, at?: PagePoint | null): Promise<boolean> {
    const t = tab(tabId);
    if (!t || !atPlace(t) || (add && !canAddPlace(t))) return false;
    let raw: unknown;
    try { raw = await run(captureSpotScript(at)); } catch { raw = null; }
    const spot = readSpot(raw, deps.now());
    const now = tab(tabId);
    // The page changed while it was read: what came back belongs to another page.
    if (!spot || !now || !atPlace(now) || !samePlace(now.url, t.url)) {
      if (!quiet) deps.toast("Couldn't read this page's spot. Try again once it has loaded.");
      return false;
    }
    if (add) {
      if (!canAddPlace(now)) return false;
      const placeId = uid();
      await deps.dispatch({ type: "placeAdd", id: tabId, placeId, spot });
      const after = tab(tabId);
      const n = after ? morePlaces(after).findIndex((p) => p.id === placeId) : -1;
      if (!after || n < 0) return false;
      deps.toast(`Kept a ${ORDINAL[n] ?? "new"} place on ${placeName(after)}: ${morePlaceNames(after).get(placeId)}`);
      return true;
    }
    // Another read may have finished first, or the person may have forgotten the old spot.
    if (!sameSpot(t.home?.spot, now.home?.spot)) return false;
    await deps.dispatch({ type: "placeSpot", id: tabId, spot });
    if (!quiet) deps.toast(spot.sel ? `Mini will bring you back to this passage on ${placeName(now)}` : spot.pick ? `Mini will bring you back to this paragraph on ${placeName(now)}` : `Mini will bring you back here on ${placeName(now)}`);
    return true;
  }

  /**
   * Bring the page back to `spot`, trying again while the page may still be drawing. Answers whether the spot moved. With
   * `placeId` the spot is one of the more places on the page, and its own "moved" state is what is written.
   */
  async function restore(tabId: string, spot: Spot, run: PageRun, tries: readonly number[] = RESTORE_TRIES_MS, placeId?: string): Promise<boolean | null> {
    const start = tab(tabId);
    if (!start?.home) return null;
    const place = start.home.url;
    const expectedSpot = placeId ? undefined : primarySpotReview(start, spot, start.url);
    if (!placeId && !expectedSpot) return null;
    let moved: boolean | null = null;
    for (let i = 0; i < tries.length; i++) {
      await deps.wait(i === 0 ? tries[0]! : tries[i]! - tries[i - 1]!);
      const t = tab(tabId);
      if (!t?.home || !samePlace(t.url, place) || (expectedSpot && !matchesPrimarySpot(t, expectedSpot))) return null;
      let raw: unknown;
      try { raw = await run(restoreSpotScript(spot, i === tries.length - 1, deps.light?.() === true)); } catch { raw = null; }
      if (expectedSpot && !matchesPrimarySpot(tab(tabId), expectedSpot)) return null;
      const r = readRestore(raw);
      if (!r) continue;
      moved = r.moved;
      if (!moved) break;
    }
    if (moved === null) return null; // the page never answered: say nothing about the spot
    const t = tab(tabId);
    if (placeId) {
      const p = t ? morePlaces(t).find((x) => x.id === placeId) : undefined;
      if (!t || !p) return moved;
      const name = morePlaceNames(t).get(placeId);
      await deps.dispatch({ type: "placeMoved", id: tabId, moved, placeId });
      if (moved && p.moved !== true) deps.toast(`The place you kept on ${name} is no longer on the page. Keep it again, or forget it.`);
      return moved;
    }
    if (!t?.home?.spot) return moved;
    const was = t.home.moved === true;
    await deps.dispatch({ type: "placeMoved", id: tabId, moved, expectedSpot });
    const current = tab(tabId);
    if (expectedSpot && !matchesPrimarySpot(current, expectedSpot)) return null;
    if (moved && !was && current?.home?.moved) deps.toast(`The spot you kept on ${placeName(current)} is no longer on the page. Remember a new one, or forget it.`);
    return moved;
  }

  return {
    keepHere,
    restore,
    /** "Back to …": once the place's page has loaded in this tab, bring it back to `spot`. */
    restoreOnLoad(tabId: string, url: string, spot: Spot, placeId?: string) {
      const primary = placeId ? undefined : primarySpotReview(tab(tabId), spot);
      if (!placeId && !primary) return;
      pending.set(tabId, { url, spot, until: deps.now() + RESTORE_PENDING_MS, placeId, primary });
    },
    /** A page finished loading in a tab (pages.ts `afterLoad`): run a pending restore when it is the place it waits for. */
    noteLoaded(tabId: string, run: PageRun): Promise<boolean | null> | undefined {
      const p = pending.get(tabId);
      if (!p) return undefined;
      const t = tab(tabId);
      if (deps.now() > p.until || !t || (p.primary && !matchesPrimarySpot(t, p.primary))) { pending.delete(tabId); return undefined; }
      if (!samePlace(t.url, p.url)) return undefined; // a redirect on the way; the place may still load
      pending.delete(tabId);
      return restore(tabId, p.spot, run, RESTORE_TRIES_MS, p.placeId);
    },
    /** Tests: what waits for a load. */
    pendingFor: (tabId: string) => pending.get(tabId),
  };
}

export type PlaceSpots = ReturnType<typeof createPlaceSpots>;

let instance: PlaceSpots | null = null;
/** The Browser's own instance, over its tab list and the shell's toast; made the first time it is needed. */
export function placeSpots(): PlaceSpots {
  instance ??= createPlaceSpots({
    tabs: () => tabs.value,
    dispatch: (...a) => dispatch(...a),
    toast: (text) => mini.ui.toast(text),
    now: () => Date.now(),
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
    light: () => gravityOn.peek(),
  });
  return instance;
}

/** pages.ts `afterLoad`: hand the loaded page to a restore that waits for it. Cheap when none waits. */
export function notePlaceLoaded(tabId: string, run: PageRun): void {
  if (!instance) return; // nothing can wait before the first "Back to …" made the instance
  void instance.noteLoaded(tabId, run);
}

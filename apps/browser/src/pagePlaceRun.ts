// Pins as places from the page's own menu (core/pagePlace.ts has the rules): runs the step the person pressed through the steps
// the tab menu already has, then says what it did on a toast with Undo when the step moved or forgot something. Undo comes
// back as the shell's `command toast.action` (as in Notes) and holds for `PAGE_PLACE_UNDO_MS`, only while Gravity is on and the
// tab is as the press left it. Nothing runs without a press, and nothing of the spot leaves this device.
import type { TabAction } from "./core/tabs";
import type { TabsState } from "./core/types";
import type { PagePoint } from "./core/place";
import { type PagePlaceAction, type PagePlaceUndo, pagePlaceItems, pagePlaceUndoOf, pagePlaceUndoPlan, pagePlaceUndoneWords, pagePlaceWords } from "./core/pagePlace";

/** The label of the toast's button; the shell sends it back as `toast.action`. */
export const PAGE_PLACE_UNDO = "Undo";

export interface PagePlaceDeps {
  tabs: () => TabsState;
  /** Read the tab list again (another Browser view may have changed it). */
  refresh: () => Promise<unknown>;
  /** Run the tab menu's own step (`sidebar.action`); throws with words for the person when it can't. */
  act: (id: string, action: PagePlaceAction) => Promise<unknown>;
  /**
   * Keep where the person is on the place's page, quietly; answers whether it could be read. With `at`, the paragraph under
   * that point is kept; with `add`, as another place on the page (which says so itself).
   */
  keepSpot: (id: string, at?: PagePoint | null, add?: boolean) => Promise<boolean>;
  dispatch: (...a: TabAction[]) => Promise<unknown>;
  publish: () => void;
  toast: (text: string, action?: string) => void;
  toastError: (text: string) => void;
  now: () => number;
  /** Whether Gravity is on (the shell's word). */
  on: () => boolean;
}

export function createPagePlace(deps: PagePlaceDeps) {
  let pending: PagePlaceUndo | null = null;

  /**
   * The person pressed `action` in tab `id`'s page menu. `at` is where they pointed in the page's view (right-click or long
   * press): Pin this place, Pin this place too and Move your spot here keep the paragraph there ("click a paragraph, press
   * Pin this place"); without it, where the page is, as the tab menu does.
   */
  async function press(id: string, action: PagePlaceAction, at?: PagePoint | null): Promise<void> {
    if (!deps.on()) return;
    const source = deps.tabs().tabs.find((t) => t.id === id);
    await deps.refresh().catch(() => {});
    if (!deps.on()) return;
    const before = deps.tabs();
    const current = before.tabs.find((t) => t.id === id);
    // The coordinates and action belonged to the page shown before the refresh, not a newer page in the same tab.
    if (!source || !current || current.url !== source.url || current.profile !== source.profile
      || !pagePlaceItems(current).some((i) => i.action === action)) {
      deps.toastError("This tab changed since, so nothing was done.");
      return;
    }
    try {
      if (action === "spot") {
        if (!(await deps.keepSpot(id, at))) { deps.toastError("Couldn't read this page's spot. Try again once it has loaded."); return; }
        deps.publish();
      } else if (action === "addPlace" && at) {
        // Another place on the page, at the paragraph pointed at; the step says what it kept, or why not, itself.
        if (!(await deps.keepSpot(id, at, true))) return;
        deps.publish();
      } else {
        await deps.act(id, action);
        // Pinning kept where the page is; keep the paragraph the person pointed at instead, when it can be read.
        if (action === "pin" && at && (await deps.keepSpot(id, at).catch(() => false))) deps.publish();
      }
    } catch (e) {
      deps.toastError((e as Error).message || "That didn't work.");
      return;
    }
    const after = deps.tabs();
    const u = pagePlaceUndoOf(action, id, before, after, deps.now());
    if (!u) return;
    pending = u;
    deps.toast(pagePlaceWords(u, after, before), PAGE_PLACE_UNDO);
  }

  /** The toast's Undo. Answers whether anything was put back. */
  async function undo(): Promise<boolean> {
    const u = pending;
    pending = null;
    // Switched off with the toast up: Undo sends nothing.
    if (!u || !deps.on()) return false;
    await deps.refresh().catch(() => {});
    if (!deps.on()) return false;
    const plan = pagePlaceUndoPlan(u, deps.tabs(), deps.now());
    if (!plan) { deps.toast(pagePlaceUndoneWords(u, false)); return false; }
    await deps.dispatch(...plan);
    deps.publish();
    deps.toast(pagePlaceUndoneWords(u, true));
    return true;
  }

  return { press, undo, pending: () => pending };
}

export type PagePlace = ReturnType<typeof createPagePlace>;

let instance: PagePlace | null = null;

/** The Browser's own instance, over its tab list, the tab menu's steps and the shell's toast; made the first time it is needed. */
export async function pagePlace(): Promise<PagePlace> {
  if (instance) return instance;
  const [{ tabs, dispatch, refreshTabs }, { handleSidebarCommand, schedulePublish }, { placeSpots }, { evalIn }, { mini }, { gravityOn }] = await Promise.all([
    import("./state"), import("./sidebar"), import("./placeSpot"), import("./pages"), import("./mini"), import("./gravity"),
  ]);
  instance ??= createPagePlace({
    tabs: () => tabs.value,
    refresh: refreshTabs,
    act: (id, action) => handleSidebarCommand("sidebar.action", { id, action }),
    keepSpot: (id, at, add) => placeSpots().keepHere(id, (s) => evalIn(id, s), !add, add === true, at),
    dispatch: (...a) => dispatch(...a),
    publish: () => schedulePublish(0),
    toast: (text, action) => mini.ui.toast(text, action),
    toastError: (text) => mini.ui.toastError(text),
    now: () => Date.now(),
    on: () => gravityOn.peek(),
  });
  return instance;
}

/** Listen for the toast's Undo (`command toast.action`). Returns the unsubscribe. */
export function watchPagePlaceUndo(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== "toast.action" || (cmd.args as { action?: unknown } | undefined)?.action !== PAGE_PLACE_UNDO) return;
    if (instance) void instance.undo();
  });
}

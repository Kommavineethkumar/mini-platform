// A Browser tab whose page another window holds: a tab in a window of its own ("Move to new window"), or, seen from such a window, a
// tab of the main one. A page can be placed in one window only, so pressing its row here used to put a card with no page in this
// window's Browser. The row says where the tab is instead, and a press brings that window forward, on that tab
// (frame/sidebar/commands.ts). The row names the view that holds its page (`ownerInstance`), and in a window of its own that name
// carries the window's id (`pop_<windowId>`, or `pop_<windowId>.<itemId>` with several views: popWindows.ts `popFrameId`). A view of
// the main window is a bare item id, which the desktop's window list does not carry.
import { computed } from "@preact/signals";
import { parked } from "./frames";
import { BROWSER_APP } from "./intentTile";
import type { SbEntry } from "./sidebarModel";
import { isRuntimeWindow, layout, peerWindows } from "./store";
import { viewRows } from "./viewRows";

const WINDOW_OF = /^pop_([A-Za-z0-9-]+_\d+)(?:\.v_[a-z0-9]+)?$/;
const MAIN_VIEW = /^v_[a-z0-9]+$/;

// The windows as one string, so the rows are not drawn again each time a window says it is still there. The main window counts
// only from a window of its own: two main windows (browser tabs of `mini serve`) each open what they like.
const windowsKey = computed(() => JSON.stringify(peerWindows.value.filter((p) => isRuntimeWindow || !p.main).map((p) => [p.windowId, !!p.main, ...p.views.flatMap((v) => (v.id ? [v.id] : []))])));
const windows = computed(() => (JSON.parse(windowsKey.value) as [string, boolean, ...string[]][]).map(([id, main, ...views]) => ({ id, main, views })));

/** The other open window that holds this tab's page, by its id, or null: the tab is here, nobody holds it, or that window is closed. */
export function windowOfTab(e: SbEntry): string | null {
  const view = e.ownerInstance;
  if (!view || e.appId !== BROWSER_APP || e.kind !== "tab" || !windows.value.length) return null;
  if (layout.value.items.some((i) => i.id === view) || parked.value.some((p) => p.item.id === view)) return null;
  const id = WINDOW_OF.exec(view)?.[1];
  const named = windows.value.find((w) => w.id === id || w.views.includes(view));
  if (named) return named.id;
  // A view the main window keeps hidden is not in any list, so what is left is the main window's. Not the tab this window shows:
  // one that has just moved here can carry its old view's name for a while.
  if (!MAIN_VIEW.test(view) || layout.value.items.some((i) => viewRows.value.get(i.id) === e.id)) return null;
  return windows.value.find((w) => w.main)?.id ?? null;
}

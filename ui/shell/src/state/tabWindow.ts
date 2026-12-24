// A Browser tab in a window of its own ("Move to new window"). A page can be placed in one window only, so pressing its row here
// used to put a card with no page in this window's Browser. The row says where the tab is instead, and a press brings that window
// forward (frame/sidebar/commands.ts). The row names the view that holds its page (`ownerInstance`), and in a window of its own that
// name carries the window's id (`pop_<windowId>`, or `pop_<windowId>.<itemId>` with several views: popWindows.ts `popFrameId`).
import { computed } from "@preact/signals";
import { BROWSER_APP } from "./intentTile";
import type { SbEntry } from "./sidebarModel";
import { layout, peerWindows } from "./store";

const WINDOW_OF = /^pop_([A-Za-z0-9-]+_\d+)(?:\.v_[a-z0-9]+)?$/;

// The windows as one string, so the rows are not drawn again each time a window says it is still there.
const windowsKey = computed(() => JSON.stringify(peerWindows.value.filter((p) => !p.main).map((p) => [p.windowId, ...p.views.flatMap((v) => (v.id ? [v.id] : []))])));
const windows = computed(() => JSON.parse(windowsKey.value) as string[][]);

/** The other open window that holds this tab's page, by its id, or null: the tab is here, nobody holds it, or that window is closed. */
export function windowOfTab(e: SbEntry): string | null {
  const view = e.ownerInstance;
  if (!view || e.appId !== BROWSER_APP || e.kind !== "tab" || !windows.value.length) return null;
  if (layout.value.items.some((i) => i.id === view)) return null;
  const id = WINDOW_OF.exec(view)?.[1];
  return windows.value.find(([w, ...views]) => w === id || views.includes(view))?.[0] ?? null;
}

// How Back and Forward show an app's item again (state/trail.ts): the way a press on its row in the sidebar does, in the pane that was
// just put back. A row the app no longer lists (a closed tab, a deleted note) is left alone: the app comes back as it is.
import { wireOpenApps } from "../state/openApps";
import { isRuntimeWindow } from "../state/store";
import { trailHooks, rowOf, wireTrail } from "../state/trail";
import { sidebarCommand } from "./sidebar/commands";

export function wireTrailItems(): void {
  trailHooks.showRow = (appId, row, into) => {
    const e = rowOf(appId, row);
    if (e) void sidebarCommand(e, "activate", {}, into, () => {});
  };
  wireTrail();
  // The sidebar follows the open apps too, but it may be hidden, and "Switch apps" and Ctrl+` need the list either way.
  if (!isRuntimeWindow) wireOpenApps();
}

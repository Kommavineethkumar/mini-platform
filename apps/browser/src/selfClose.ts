// A page that closes itself ("You can close this window", or a sign-in that is done) takes its tab with it, as in any browser. The
// engine shows nothing more of it, so a tab that stayed would be an empty one. Undo brings it back, except where the page was opened
// by another one: that one goes on, and has what it needs.
import { findTab } from "./core/tabs";
import { closeTabWithUndo } from "./closeUndo";
import { onClosesItself } from "./pages";
import { tabs } from "./state";
import { closeTab } from "./tabActions";

/** Returns a stop function. */
export function startSelfClose({ close = closeTab, closeWithUndo = closeTabWithUndo } = {}): () => void {
  onClosesItself((tabId) => {
    const tab = findTab(tabs.peek().tabs, tabId);
    if (!tab) return;
    void (tab.agent || tab.parentId ? close(tabId) : closeWithUndo(tabId)).catch(() => {});
  });
  return () => onClosesItself(undefined);
}

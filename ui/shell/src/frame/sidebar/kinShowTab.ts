// Kin round two hundred and thirty-four: the other side of `showTabWindow` (kinBeside.ts). A press on a tab, or on a page an
// Agent run cited, whose Browser view is in another Mini window brought that window forward (round one hundred and fourteen,
// round two hundred and twenty-eight), but the window came forward with whichever tab it had in front, so the person still had
// to find the page among its tabs. Now the pressing window also asks, over the window bus, the window that holds the view to
// bring the tab to the front (`RuntimeBus.showTab`, `{view, id}`: the Browser view's item id and the tab row's id, nothing
// else). This window does it as pressing the tab's row here would (`sidebarCommand(tab, "activate")`), and only when: Kin is
// on here, the Browser view is one of this window's own, the tab row is a live tab of that view, and it is not private (its own
// mark, a stand-in, or its app's declaration). Anything else is dropped without a word: nothing is opened, moved, stored or
// sent back. Browser windows only (`mini serve`); the desktop's IPC carries a window id alone, so there the window comes
// forward as before. Tested in rooms.kinShowTab.ui.test.ts.
import { rowIsPrivate, sidebarRowsPrivate } from "@mini/types";
import { BROWSER_APP, labKin } from "../../state/labs";
import { setShowTabHandler, type ShowTab } from "../../state/runtimeBus";
import { entries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { appById, layout } from "../../state/store";
import { sidebarCommand } from "./commands";

/** A row nobody else may see named: its own private mark, a redacted stand-in, or its app's declaration. */
const hidden = (e: SbEntry): boolean => !!(e.private || e.redacted) || rowIsPrivate(sidebarRowsPrivate(appById.peek().get(e.appId)?.manifest), e);

/**
 * The live tab of this window's Browser view `t.view` whose row id is `t.id`, or null: with Kin off (then nothing else is
 * read), for a view that is not this window's or not the Browser's, a row that is not a tab of that view, or a private or
 * stand-in one.
 */
export function heldTabOf(t: ShowTab): SbEntry | null {
  if (!labKin.peek()) return null;
  if (!layout.peek().items.some((i) => i.id === t.view && i.appId === BROWSER_APP)) return null;
  const e = entries.peek().find((x) => x.appId === BROWSER_APP && x.kind === "tab" && x.id === t.id && x.ownerInstance === t.view);
  return e && !hidden(e) ? e : null;
}

/** Another window asked this one to bring a tab to the front: do it as a press on its row would. False when it is not one to show. */
export function showHeldTab(t: ShowTab): boolean {
  const e = heldTabOf(t);
  if (!e) return false;
  void sidebarCommand(e, "activate");
  return true;
}

/** Take other windows' asks from now on (main.tsx, once the window is quiet). Reads nothing; each ask checks the lab first. */
export function startShowTab(): void { setShowTabHandler(showHeldTab); }

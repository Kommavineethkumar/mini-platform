import { useRef } from "preact/hooks";
import { MenuItem, MenuSep } from "@mini/kit";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged, sharePageAction, type PageAction, type PageActionSource } from "../integrations";
import { quietToast } from "../live";
import { KEPT_ABOUT_LABEL, openKeptAbout } from "../keptAbout";
import { tabs } from "../state";
import { siteKey, tabGetsLayout } from "../siteLayout";
import { editSite, revertSite, siteEditCount } from "../siteLayoutLive";
import { SELECTION_SHORTCUTS, offersShortcuts, runSelectionShortcut } from "../selectionLasso";

/**
 * "Page layout" (flow BRW-23): the way into the layout editor for this site, always there on a page that can be edited, with the
 * person's saved edit count and the way back to the site's own once there are edits (layout editor, phase 3).
 */
export function PageLayoutItems({ tabId, onDone }: { tabId: string; onDone(): boolean | void }) {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  const site = tab && tabGetsLayout(tab) ? siteKey(tab.url) : null;
  if (!tab || !site) return null;
  const n = siteEditCount(tab.url);
  return <>
    <MenuSep />
    <MenuItem icon="layers" onClick={() => {
      if (onDone() === false) return;
      // The shell edits the active page, not the tab that supplied this menu.
      if (tabs.peek().activeId !== tabId) { quietToast(pageActionChanged); return; }
      editSite();
    }}>{n ? `Change This Site's Layout… (${n} ${n === 1 ? "edit" : "edits"})` : "Change This Site's Layout…"}</MenuItem>
    {!!n && <MenuItem onClick={() => { if (onDone() !== false) revertSite(site); }}>Revert This Site's Layout</MenuItem>}
  </>;
}

/**
 * `at`: where a right-click menu opened (frame pixels), so the Lasso card's answer to Summarize / Translate / Explain sits beside it.
 * Those three show only on a right-click with selected text (flow BRW-21).
 */
export function PageActions({ tabId, selection, source, at, onDone }: { tabId: string; selection?: string; source?: PageActionSource; at?: { x: number; y: number }; onDone(): boolean | void }) {
  const used = useRef(false);
  const toolbarSource = useRef(source ? undefined : capturePageActionSource(tabId));
  const reviewed = source ?? toolbarSource.current;
  const claim = () => {
    // A right-click menu already owns the claim; it can be replaced without unmounting.
    if (!source) {
      if (used.current) return false;
      used.current = true;
    }
    if (onDone() === false) return false;
    if (!reviewed || reviewed.tabId !== tabId || (!source && tabs.value.activeId !== tabId) || !isCurrentPageActionSource(reviewed)) {
      quietToast(pageActionChanged);
      return false;
    }
    return true;
  };
  const run = (action: PageAction) => { if (claim()) void sharePageAction(tabId, action, selection, reviewed); };
  return <>
    <MenuItem icon="agent" onClick={() => run("askPage")}>Ask Agent about Page</MenuItem>
    <MenuItem icon="file" onClick={() => run("notePage")}>Save Page to Notes</MenuItem>
    <MenuItem icon="play" onClick={() => run("recipe")}>Run Recipe on Page…</MenuItem>
    <MenuItem icon="note" onClick={() => { if (claim()) openKeptAbout(tabId); }}>{KEPT_ABOUT_LABEL}</MenuItem>
    {(selection === undefined || !!selection) && <>
      <MenuItem icon="agent" onClick={() => run("askSelection")}>Ask Agent about Selection</MenuItem>
      {!!selection && offersShortcuts(tabs.value.tabs.find((t) => t.id === tabId)) && SELECTION_SHORTCUTS.map((sc) => (
        <MenuItem key={sc.action} icon={sc.icon} onClick={() => { if (claim()) runSelectionShortcut(sc.action, selection, tabs.value.tabs.find((t) => t.id === tabId), at); }}>{sc.label}</MenuItem>
      ))}
      <MenuItem icon="file" onClick={() => run("noteSelection")}>Save Selection to Notes</MenuItem>
      <MenuItem icon="code" onClick={() => run("editor")}>Open Selection in Editor</MenuItem>
      {(!selection || selection.length <= 2000) && <MenuItem icon="play" onClick={() => run("speak")}>Read Selection Aloud</MenuItem>}
    </>}
    <PageLayoutItems tabId={tabId} onDone={claim} />
  </>;
}

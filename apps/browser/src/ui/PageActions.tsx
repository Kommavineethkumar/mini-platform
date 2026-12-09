import { useRef } from "preact/hooks";
import { MenuItem, MenuSep } from "@mini/kit";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged, sharePageAction, type PageAction, type PageActionSource } from "../integrations";
import { quietToast } from "../live";
import { tabs } from "../state";
import { siteKey, tabGetsLayout } from "../siteLayout";
import { revertSite, siteEditCount } from "../siteLayoutLive";

/** "Page layout": the person's saved layout edits for this site (layout editor, phase 3), and the way back to the site's own. */
export function PageLayoutItems({ tabId, onDone }: { tabId: string; onDone(): boolean | void }) {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  const site = tab && tabGetsLayout(tab) ? siteKey(tab.url) : null;
  const n = site ? siteEditCount(tab!.url) : 0;
  if (!site || !n) return null;
  return <>
    <MenuSep />
    <MenuItem disabled>{`Page layout: ${n} ${n === 1 ? "edit" : "edits"} on ${site}`}</MenuItem>
    <MenuItem onClick={() => { if (onDone() !== false) revertSite(site); }}>Revert This Site's Layout</MenuItem>
  </>;
}

export function PageActions({ tabId, selection, source, onDone }: { tabId: string; selection?: string; source?: PageActionSource; onDone(): boolean | void }) {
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
    {(selection === undefined || !!selection) && <>
      <MenuItem icon="agent" onClick={() => run("askSelection")}>Ask Agent about Selection</MenuItem>
      <MenuItem icon="file" onClick={() => run("noteSelection")}>Save Selection to Notes</MenuItem>
      <MenuItem icon="code" onClick={() => run("editor")}>Open Selection in Editor</MenuItem>
      {(!selection || selection.length <= 2000) && <MenuItem icon="play" onClick={() => run("speak")}>Read Selection Aloud</MenuItem>}
    </>}
    <PageLayoutItems tabId={tabId} onDone={claim} />
  </>;
}

import { useEffect, useRef } from "preact/hooks";
import { MenuItem, MenuSep, useMakeApp } from "@mini/kit";
import { SEND_TO } from "@mini/sdk/sendTo";
import { MAKE_APP_LABEL } from "@mini/sdk";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged, sharePageAction, type PageAction, type PageActionSource } from "../integrations";
import { quietToast } from "../live";
import { KEPT_ABOUT_LABEL, openKeptAbout } from "../keptAbout";
import { TAKE_NOTES, addToNote, readingOfTab, takeNotesBeside, useAddTo } from "../readingNote";
import { FOLLOW_SITE_LABEL, articleMenuOpened, canFollow, followSite } from "../articles";
import { READ_PAGE_LABEL, readPageAloud } from "../readAloud";
import { tabs } from "../state";
import { siteKey, tabGetsLayout } from "../siteLayout";
import { editSite, revertSite, siteEditCount } from "../siteLayoutLive";
import { copyPassage, type PassageCopy } from "../copyPassage";
import { readerSelectedText } from "../readerSelection";
import { canAskTeamPage } from "../teamPages";
import { POINT_OUT_LABEL, askTeamPassage } from "../teamPassages";
import { SELECTED_TITLE } from "../core/toolbar";
import { SELECTION_SHORTCUTS, offersShortcuts, runSelectionShortcut } from "../selectionLasso";

/** What the row says, here and in the band's menu, with how many changes the person has kept for the site. */
export const layoutLabel = (n: number) => (n ? `Change this site's layout… (${n} ${n === 1 ? "edit" : "edits"})` : "Change this site's layout…");

/**
 * "Page layout" (flow BRW-23): the way into the layout editor for this site, always there on a page that can be edited, with the
 * person's saved edit count and the way back to the site's own once there are edits (layout editor, phase 3).
 */
export function PageLayoutItems({ tabId, sep = true, onDone }: { tabId: string; /** A line above it, in a menu with no groups. */ sep?: boolean; onDone: (() => boolean) | (() => void) }) {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  const site = tab && tabGetsLayout(tab) ? siteKey(tab.url) : null;
  if (!tab || !site) return null;
  const n = siteEditCount(tab.url);
  return <>
    {sep && <MenuSep />}
    <MenuItem icon="layers" onClick={() => {
      if (onDone() === false) return;
      // The shell edits the active page, not the tab that supplied this menu.
      if (tabs.peek().activeId !== tabId) { quietToast(pageActionChanged); return; }
      editSite();
    }}>{layoutLabel(n)}</MenuItem>
    {!!n && <MenuItem icon="undo" onClick={() => { if (onDone() !== false) revertSite(site); }}>Undo this site's layout changes</MenuItem>}
  </>;
}

/**
 * `at`: where a right-click menu opened (frame pixels), so the Lasso card's answer to Summarize / Translate / Explain sits beside it.
 * Those three show only on a right-click with selected text (flow BRW-21).
 * `part`: the right-click menu shows the daily rows at rest (asking the agent) and the rest behind its "More…". The Browser's own menu
 * asks for the rows of one of its groups at a time ("agent", "recipe", "save", "read", "page", "selected"; core/toolbar.ts
 * MENU_GROUPS). "all" (the default) is every row at once. `onTranslate`: Translate a page (Labs) may be offered here.
 * `sendAtRest`: the right-click menu has room for the selection's "Send to…" at rest; else it waits behind "More…". The Browser's own
 * menu has "Send to…" for the page, so there the row says "Send selection to…".
 */
export function PageActions({ tabId, selection: given, source, at, part = "all", sendAtRest = false, onTranslate, onDone }: { tabId: string; selection?: string; source?: PageActionSource; at?: { x: number; y: number }; part?: "daily" | "rest" | "all" | "agent" | "recipe" | "save" | "read" | "page" | "selected"; sendAtRest?: boolean; onTranslate?(): void; onDone: (() => boolean) | (() => void) }) {
  const used = useRef(false), makeApp = useMakeApp();
  useEffect(() => { void articleMenuOpened(tabId); }, [tabId]);
  const follow = canFollow(tabs.value.tabs.find((t) => t.id === tabId));
  // With Reader open the words are the ones selected there, not in the page behind it; read once, as the menu opens.
  const inReader = useRef(given === undefined ? readerSelectedText() : undefined);
  const selection = given ?? inReader.current;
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
  const copyWords = (what: PassageCopy) => { if (claim()) void copyPassage(tabId, what, selection, reviewed); };
  const askPage = <MenuItem icon="agent" onClick={() => run("askPage")}>Ask the agent about this page</MenuItem>;
  const askSelection = <MenuItem icon="agent" onClick={() => run("askSelection")}>Ask the agent about the selection</MenuItem>;
  // Never on a private tab, whose words no other app gets.
  const sendSelection = <MenuItem icon="send" sub="The words you selected" onClick={() => run("sendSelection")}>{SEND_TO}</MenuItem>;
  const isPrivate = !!tabs.value.tabs.find((t) => t.id === tabId)?.private;
  // The note taken beside this page (readingNote.ts) is where its words most likely go: at rest, once one is chosen.
  const addTo = useAddTo(tabId, part === "rest" ? undefined : selection);
  const addRow = !!selection && <>
    {addTo.note && <MenuItem icon="note" onClick={() => { if (claim()) void addToNote(tabId, selection, reviewed); }}>{addTo.note}</MenuItem>}
    {addTo.table && <MenuItem icon="grid" onClick={() => { if (claim()) void addToNote(tabId, selection, reviewed, true); }}>{addTo.table}</MenuItem>}
  </>;
  const canTake = !!readingOfTab(tabs.value.tabs.find((t) => t.id === tabId));
  if (part === "daily") return <>{addRow}{askPage}{!!selection && askSelection}{!!selection && sendAtRest && !isPrivate && sendSelection}</>;
  // The right-click menu offers selection rows only with a selection; the Browser's own menu (no selection known) keeps them.
  const selectionRows = part === "rest" ? !!selection : part === "selected" || (part === "all" && (selection === undefined || !!selection));
  // The Browser's own menu, whole or one group of it: it knows of no selection unless Reader has one, so its rows name the selection.
  const own = part !== "rest";
  const has = (group: typeof part) => part === "rest" || part === "all" || part === group;
  return <>
    {part === "all" && addRow}
    {(part === "all" || part === "agent") && askPage}
    {onTranslate && part === "rest" && <MenuItem icon="globe" onClick={() => { if (claim()) onTranslate(); }}>Translate page</MenuItem>}
    {has("save") && <MenuItem icon="note" onClick={() => run("notePage")}>Save page to Notes</MenuItem>}
    {(part === "rest" || part === "all") && follow && <MenuItem icon="plus" onClick={() => { if (claim()) void followSite(tabId, reviewed); }}>{FOLLOW_SITE_LABEL}</MenuItem>}
    {has("read") && !isPrivate && <MenuItem icon="speaker" onClick={() => { if (claim()) void readPageAloud(tabId, reviewed); }}>{READ_PAGE_LABEL}</MenuItem>}
    {has("recipe") && <MenuItem icon="wand" onClick={() => run("recipe")}>Run a recipe on this page…</MenuItem>}
    {has("recipe") && makeApp && <MenuItem icon="puzzle" onClick={() => run("makeApp")}>{MAKE_APP_LABEL}</MenuItem>}
    {has("page") && canTake && <MenuItem icon="beside" onClick={() => { if (claim()) takeNotesBeside(tabId); }}>{TAKE_NOTES}</MenuItem>}
    {has("page") && <MenuItem icon="sidepanel" onClick={() => { if (claim()) openKeptAbout(tabId); }}>{KEPT_ABOUT_LABEL}</MenuItem>}
    {selectionRows && <>
      {part === "all" && <><MenuSep /><div class="sec-title">{SELECTED_TITLE}</div></>}
      {own && askSelection}
      {!!selection && offersShortcuts(tabs.value.tabs.find((t) => t.id === tabId)) && SELECTION_SHORTCUTS.map((sc) => (
        <MenuItem key={sc.action} icon={sc.icon} onClick={() => { if (claim()) runSelectionShortcut(sc.action, selection, tabs.value.tabs.find((t) => t.id === tabId), at); }}>{sc.label}</MenuItem>
      ))}
      <MenuItem icon="note" onClick={() => run("noteSelection")}>Save selection to Notes</MenuItem>
      {!own && !sendAtRest && !isPrivate && sendSelection}
      {own && !isPrivate && <MenuItem icon="send" onClick={() => run("sendSelection")}>Send selection to…</MenuItem>}
      <MenuItem icon="copy" onClick={() => copyWords("source")}>Copy with source</MenuItem>
      <MenuItem icon="link" onClick={() => copyWords("link")}>Copy link to this passage</MenuItem>
      {canAskTeamPage(tabs.value.tabs.find((t) => t.id === tabId)) && <MenuItem icon="share" onClick={() => { if (claim()) void askTeamPassage(tabId, selection, reviewed); }}>{POINT_OUT_LABEL}</MenuItem>}
      <MenuItem icon="code" onClick={() => run("editor")}>Open selection in Editor</MenuItem>
      <MenuItem icon="speaker" onClick={() => run("speak")}>Read selection aloud</MenuItem>
    </>}
    {has("page") && <PageLayoutItems tabId={tabId} sep={part !== "page"} onDone={claim} />}
  </>;
}

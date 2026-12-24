import { useEffect, useRef } from "preact/hooks";
import { MenuItem, MenuSep, formatShortcut } from "@mini/kit";
import { SEND_TO } from "@mini/sdk/sendTo";
import { KEEP_PASSAGE_KEY } from "../core/tabMenuKeys";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged, sharePageAction, type PageAction, type PageActionSource } from "../integrations";
import { quietToast } from "../live";
import { KEPT_ABOUT_LABEL, openKeptAbout } from "../keptAbout";
import { FOLLOW_SITE_LABEL, articleMenuOpened, canFollow, followSite } from "../articles";
import { tabs } from "../state";
import { askCollecting, collectLabel, collectingNote } from "../collectNote";
import { siteKey, tabGetsLayout } from "../siteLayout";
import { editSite, revertSite, siteEditCount } from "../siteLayoutLive";
import { copyPassage, type PassageCopy } from "../copyPassage";
import { readerSelectedText } from "../readerSelection";
import { canAskTeamPage } from "../teamPages";
import { POINT_OUT_LABEL, askTeamPassage } from "../teamPassages";
import { SELECTED_TITLE } from "../core/toolbar";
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
    }}>{n ? `Change this site's layout… (${n} ${n === 1 ? "edit" : "edits"})` : "Change this site's layout…"}</MenuItem>
    {!!n && <MenuItem onClick={() => { if (onDone() !== false) revertSite(site); }}>Undo this site's layout changes</MenuItem>}
  </>;
}

/**
 * `at`: where a right-click menu opened (frame pixels), so the Lasso card's answer to Summarize / Translate / Explain sits beside it.
 * Those three show only on a right-click with selected text (flow BRW-21).
 * `part`: the right-click menu shows the daily rows at rest (asking the agent) and the rest behind its "More…"; "all" (the
 * default) is every row at once, as the Browser's own menu shows them. `onTranslate`: Translate a page (Labs) may be offered here.
 * `sendAtRest`: the right-click menu has room for the selection's "Send to…" at rest; else it waits behind "More…". The Browser's own
 * menu has "Send to…" for the page, so there the row says "Send selection to…".
 */
export function PageActions({ tabId, selection: given, source, at, part = "all", sendAtRest = false, onTranslate, onDone }: { tabId: string; selection?: string; source?: PageActionSource; at?: { x: number; y: number }; part?: "daily" | "rest" | "all"; sendAtRest?: boolean; onTranslate?(): void; onDone(): boolean | void }) {
  const used = useRef(false);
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
  // The note passages are collected in, by its name; "Save selection to Notes" is the way to another.
  const words = (part === "all" || !!given) && !isPrivate;
  useEffect(() => { if (words) void askCollecting(); }, [words]);
  const note = words ? collectingNote.value : null;
  const key = formatShortcut(KEEP_PASSAGE_KEY);
  const collect = note && <MenuItem icon="plus" shortcut={part === "all" ? key : undefined} sub={part === "all" ? "The words you selected" : undefined} onClick={() => run("collectSelection")}>{collectLabel(note.title)}</MenuItem>;
  if (part === "daily") return <>{askPage}{!!selection && askSelection}{collect}{!!selection && sendAtRest && !isPrivate && sendSelection}</>;
  // The right-click menu offers selection rows only with a selection; the Browser's own menu (no selection known) keeps them.
  const selectionRows = part === "rest" ? !!selection : selection === undefined || !!selection;
  return <>
    {part === "all" && askPage}
    {onTranslate && part === "rest" && <MenuItem icon="globe" onClick={() => { if (claim()) onTranslate(); }}>Translate page</MenuItem>}
    <MenuItem icon="file" onClick={() => run("notePage")}>Save page to Notes</MenuItem>
    {follow && <MenuItem icon="plus" onClick={() => { if (claim()) void followSite(tabId, reviewed); }}>{FOLLOW_SITE_LABEL}</MenuItem>}
    <MenuItem icon="play" onClick={() => run("recipe")}>Run a recipe on this page…</MenuItem>
    <MenuItem icon="note" onClick={() => { if (claim()) openKeptAbout(tabId); }}>{KEPT_ABOUT_LABEL}</MenuItem>
    {selectionRows && <>
      {part === "all" && <><MenuSep /><div class="sec-title">{SELECTED_TITLE}</div></>}
      {part === "all" && askSelection}
      {!!selection && offersShortcuts(tabs.value.tabs.find((t) => t.id === tabId)) && SELECTION_SHORTCUTS.map((sc) => (
        <MenuItem key={sc.action} icon={sc.icon} onClick={() => { if (claim()) runSelectionShortcut(sc.action, selection, tabs.value.tabs.find((t) => t.id === tabId), at); }}>{sc.label}</MenuItem>
      ))}
      {part === "all" && collect}
      <MenuItem icon="file" shortcut={part === "all" && !note && !isPrivate ? key : undefined} onClick={() => run("noteSelection")}>Save selection to Notes</MenuItem>
      {part === "rest" && !sendAtRest && !isPrivate && sendSelection}
      {part === "all" && !isPrivate && <MenuItem icon="send" onClick={() => run("sendSelection")}>Send selection to…</MenuItem>}
      <MenuItem icon="copy" onClick={() => copyWords("source")}>Copy with source</MenuItem>
      <MenuItem icon="link" onClick={() => copyWords("link")}>Copy link to this passage</MenuItem>
      {canAskTeamPage(tabs.value.tabs.find((t) => t.id === tabId)) && <MenuItem icon="users" onClick={() => { if (claim()) void askTeamPassage(tabId, selection, reviewed); }}>{POINT_OUT_LABEL}</MenuItem>}
      <MenuItem icon="code" onClick={() => run("editor")}>Open selection in Editor</MenuItem>
      {(!selection || selection.length <= 2000) && <MenuItem icon="speaker" onClick={() => run("speak")}>Read selection aloud</MenuItem>}
    </>}
    <PageLayoutItems tabId={tabId} onDone={claim} />
  </>;
}

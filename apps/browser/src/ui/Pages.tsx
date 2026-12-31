// In-app sections: start page, history, bookmarks manager.
import { identityOf, labelOf } from "../core/identity";
import { profiles } from "../profileState";
import { computed, signal, useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { ACTED_MS, Button, Chip, Dialog, Empty, Field, Icon, IconButton, MenuItem, MenuSep, PageHead, Pill, RollingTally, SETTLE_SM, Segmented, Select, inShell, inProjectLabel, isApplePlatform, keyClick, useDelayed, useListMotion, useProjectHere, useSettle, useMakesRoom } from "@mini/kit";
import { occlude } from "../shell";
import { IMPORT_MAX, mergeBookmarkImport, parseBookmarkFile, undoBookmarkImport, type BookmarkImport, type ImportBatch } from "../core/bookmarkImport";
import { bookmarksFile, bookmarksFileName } from "../core/bookmarkExport";
import { saveBlob } from "../saveText";
import { ImportPreviewDialog, ImportTabsDialog } from "./ImportPreview";
import { TAB_IMPORT_MAX, parseTabFile, selectTabs, type TabImport } from "../core/tabImport";
import { quietToast } from "../live";
import { RenameField, type RenameResult } from "./RenameField";
import { createPortal } from "preact/compat";
import { HISTORY_RANGES, countSince, groupByDay, historyDays, historySite, rangeConfirm, rangeDone, rangeStart, searchHistory, type HistoryRange, type HistoryReach } from "../core/history";
import type { Bookmark, BookmarkFolder, HistoryEntry, SearchChoice } from "../core/types";
import { hostHistoryReadScope } from "../core/hostHistory";
import { OPEN_ALL_CAP, bookmarkUrlKey, fileBookmarks, fileBookmarksBack, findBookmark, folderUrls, putBookmarksBack, takeBookmarks, type FiledBookmark, type TakenBookmark, readBookmarkOrder, sortBookmarks, type BookmarkOrder, type FolderReceipt } from "../core/bookmarks";
import { siteSearchUrl, type SiteSearch } from "../core/siteSearch";
import { hostOf, parseInput } from "../core/url";
import { linkFor } from "../core/teamLinks";
import { laterSide, teamLinks } from "../teamPages";
import { START_KEPT_MAX, START_ROW, keepSite, keptOnStart, letGoSite, putSiteBack, startTiles, takeSiteOff } from "../core/startSites";
import { changeStartSites, loadStartSites, startSites } from "../startSites";
import { bookmarkPage } from "../bookmarkActions";
import { mini } from "../mini";
import { peekLink } from "../peekLink";
import { forgetSaves } from "../collect/door";
import { forgetTyped } from "../typedGate";
import { activeTab, allHistory, bm, bookmarks, bookmarksRead, clearHistory, clearHistorySince, clearWorkspaceHistory, history, hostHistory, hostHistoryStatus, loadBookmarks, loadHostHistory, mutateBookmarks, reconcileBookmarks, restoreHistory, searchChoice, tabs, uid } from "../state";
import { Found, Popup, SiteBadge, SiteTile, anchorBelow, placeOf } from "./common";
import { copyText } from "../clipboard";
import { allSitesFor, siteSearchPanel, siteSearches } from "../siteSearches";
import { focusFell, useFocusBack } from "./focusFell";
import { usePageSearchKeys } from "./pageSearch";
import { StartWidgets } from "./startWidgetsLater";
import { setLaterReading } from "../readLater";
import { StartSlash } from "./StartSlash";
import { StartWalks } from "./StartTeam";
import { StartLate, StartUpdates, useStartNews } from "./StartUpdates";
import { StartLater, StartLaterAll, laterRows } from "./StartLater";
import { StartClosed, StartClosedAll, closedRows } from "./StartClosed";
import { StartProject, StartProjectAll, projectTabLabel } from "./StartProject";
import { useStepSettle } from "./rowMotion";
import { ClearDataPanel } from "./ClearData";
import { ProjectOnlyRow, pageOf, useProjectOnly } from "./ProjectOnly";
import { HistoryWhereRow, useHistoryWhere } from "./HistoryWhere";
import { UNPLACED_STAY, placeWords, unplacedLine } from "../core/historyWhere";
import { setEveryWorkspace, workspaceNames } from "../historyWhere";
import type { ClosedBack } from "../forgetClosed";
import type { TrailTaken } from "../projectTrail";
import { useLinkedByName, useRowLinks } from "./RowLinks";
import { useDrawnRows } from "./drawnRows";
import { LookAgainForget } from "./LookAgainForget";
import { ClosedGroupsList } from "./ClosedGroupsList";
import type { ClosedGroupRow } from "../core/closed";
import { LookAgainRowAsk, LookAgainRowForget } from "./LookAgainHistoryForget";
import { lookAgainOn, snapshots } from "../lookAgain";
import { historyChipText, historyOpensAtChange, historyRowTitle } from "../core/lookAgainHistory";
import { forgetWordsOf, pageWordsOn } from "../pageWordsLab";
import type { WordHit } from "../pageWords";
import { lazyModule } from "./lazy";
import { historyChangeFor, lookUpHistoryChanges, resetHistoryChanges, type HistoryViewer } from "../lookAgainHistory";
import { lookUpTileChanges, resetTileChanges, tileChangeFor, type TileViewer } from "../lookAgainTiles";
import { recipesHere } from "@mini/sdk/recipe-offer";
import { SEVERAL_MAX } from "@mini/sdk/run-on-several";
import { forBookmarks } from "../recipeThis";

// ---------------------------------------------------------------- start page

/** "web", or the id of a site on the list the address field uses too (siteSearches.ts). */
export type SearchScope = string;
export type StartSearchDraft = { text: string; scope: SearchScope };
/** Sites the scope list shows before "More…". */
const SCOPES_SHOWN = 7;

/**
 * What to open for what was typed on the start page: an address, or one of the team's "go/name"s, opens as is (the omnibox's rules); anything else is a
 * search, with the person's engine for Web or on the chosen site. Null when there is nothing to open.
 */
export function resolveStartInput(text: string, scope: SearchScope = "web", engine: SearchChoice = searchChoice.value, sites: readonly SiteSearch[] = siteSearches.value.items): string | null {
  const link = linkFor(text, teamLinks.value);
  if (link) return link.url;
  const p = parseInput(text, engine);
  if (p.kind === "empty") return null;
  if (p.kind !== "search") return p.url;
  const site = sites.find((x) => x.id === scope && !x.off);
  return site ? siteSearchUrl(site, p.query) : p.url;
}

/** How many tiles the start page's row holds. */
const START_TILES = START_ROW;
/** How long New Tab's "Don't show" can be undone from its toast. */
const START_UNDO_MS = 10_000;

/**
 * A few well-known places so a fresh install opens onto somewhere to go, not an empty page. The first four are the ones shown, so
 * they are for anyone; the rest were offered before, and may be bookmarked.
 */
export const STARTERS: { url: string; title: string; sub: string }[] = [
  { url: "https://en.wikipedia.org/", title: "Wikipedia", sub: "Look something up" },
  { url: "https://www.youtube.com/", title: "YouTube", sub: "Watch videos" },
  { url: "https://www.openstreetmap.org/", title: "OpenStreetMap", sub: "Find a place" },
  { url: "https://archive.org/", title: "Internet Archive", sub: "Free books and films" },
  { url: "https://github.com/", title: "GitHub", sub: "Code" },
  { url: "https://developer.mozilla.org/", title: "MDN Web Docs", sub: "Web reference" },
  { url: "https://news.ycombinator.com/", title: "Hacker News", sub: "Tech news" },
  { url: "https://stackoverflow.com/", title: "Stack Overflow", sub: "Q&A" },
  { url: "https://arxiv.org/", title: "arXiv", sub: "Papers" },
];

/** Stored per person: the start page's suggestions were hidden. */
export const HIDE_STARTERS_KEY = "browser.startHideSuggestions";
export const startersHidden = signal<boolean | null>(null);
async function loadStartersHidden() {
  if (startersHidden.peek() !== null) return;
  const hidden = await mini.kv.get<boolean>(HIDE_STARTERS_KEY).then(value => value === true, () => false);
  // Another start page or the person's Hide/Show choice may already have settled it.
  if (startersHidden.peek() === null) startersHidden.value = hidden;
}
let starterVisibilityWrites = Promise.resolve();
function setStartersHidden(v: boolean) {
  const { account, workspace, project } = mini.context ?? {};
  startersHidden.value = v;
  // Paint each deliberate choice immediately, but do not let an older save win on disk.
  starterVisibilityWrites = starterVisibilityWrites.then(async () => {
    const live = mini.context;
    if (live?.account === account && live?.workspace === workspace && live?.project === project) {
      await mini.kv.set(HIDE_STARTERS_KEY, v, workspace);
    }
  }).catch(() => { /* kept for this session */ });
}

/** The start page's one list, by tab. The rest of them are one press away, and a tab with nothing in it is not there. */
export type StartPick = "project" | "recent" | "bookmarks" | "later" | "closed";
/** In the order of the tabs. With no choice stored, the first that has something is shown. */
const START_PICKS: readonly StartPick[] = ["project", "recent", "bookmarks", "later", "closed"];
const PICK_LABELS: Record<StartPick, string> = { project: "Project", recent: "Recent", bookmarks: "Bookmarks", later: "Read later", closed: "Recently closed" };
/** Stored per person: which list the start page shows. */
export const START_PICK_KEY = "browser.startPick";
/** null until read; "none" when nothing is stored. */
export const startPick = signal<StartPick | "none" | null>(null);
async function loadStartPick() {
  if (startPick.peek() !== null) return;
  let saved: StartPick | "none" = "none";
  try {
    const v = await mini.kv.get<string>(START_PICK_KEY);
    saved = START_PICKS.find((x) => x === v) ?? "none";
  } catch { /* Start with the available list when the saved preference cannot be read. */ }
  // The list switch is usable while storage loads; its newer choice wins.
  if (startPick.peek() === null) startPick.value = saved;
}
let startPickWrites = Promise.resolve();
function setStartPick(v: StartPick) {
  const { account, workspace, project } = mini.context ?? {};
  startPick.value = v;
  // Keep switching immediate, but persist choices in the order they were made.
  startPickWrites = startPickWrites.then(async () => {
    const live = mini.context;
    if (live?.account === account && live?.workspace === workspace && live?.project === project) {
      await mini.kv.set(START_PICK_KEY, v, workspace);
    }
  }).catch(() => { /* still chosen for this session */ });
}

/** Stored per person: the Bookmarks page's sort choice. Display only; the order bookmarks are kept in never changes. */
export const BOOKMARK_ORDER_KEY = "browser.bookmarkOrder";
/** null until read. */
export const bookmarkOrder = signal<BookmarkOrder | null>(null);
/** The order shown. Reading "saved" from storage while nothing was chosen changes nothing, so it re-renders nothing. */
const shownBookmarkOrder = computed<BookmarkOrder>(() => bookmarkOrder.value ?? "saved");
async function loadBookmarkOrder() {
  if (bookmarkOrder.peek() !== null) return;
  let saved: BookmarkOrder = "saved";
  try {
    saved = readBookmarkOrder(await mini.kv.get<string>(BOOKMARK_ORDER_KEY));
  } catch { /* Show the order kept when the saved choice cannot be read. */ }
  // The Sort menu is usable while storage loads; its newer choice wins.
  if (bookmarkOrder.peek() === null) bookmarkOrder.value = saved;
}
let bookmarkOrderWrites = Promise.resolve();
function setBookmarkOrder(v: BookmarkOrder) {
  const { account, workspace, project } = mini.context ?? {};
  bookmarkOrder.value = v;
  // Keep sorting immediate, but persist choices in the order they were made.
  bookmarkOrderWrites = bookmarkOrderWrites.then(async () => {
    const live = mini.context;
    if (live?.account === account && live?.workspace === workspace && live?.project === project) {
      await mini.kv.set(BOOKMARK_ORDER_KEY, v, workspace);
    }
  }).catch(() => { /* still chosen for this session */ });
}
const BOOKMARK_ORDER_OPTIONS: { value: BookmarkOrder; label: string }[] = [
  { value: "saved", label: "Oldest first" },
  { value: "newest", label: "Newest first" },
  { value: "title", label: "Title A to Z" },
];

/** The Browser's own compass, its needle on a blue disc. A private tab shows the private glyph instead. */
function StartMark({ privateTab }: { privateTab: boolean }) {
  return (
    <div class="start-mark" aria-hidden="true">
      {privateTab ? <Icon name="eyeoff" size={40} /> : (
        <svg viewBox="12 12 40 40" width="56" height="56" fill="none" aria-hidden="true">
          <circle class="start-disc" cx="32" cy="32" r="19" />
          <path d="M32 16.5V18.5M32 45.5V47.5M16.5 32H18.5M45.5 32H47.5" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" opacity=".5" />
          <path d="M42.5 21.5L35.2 35.2L28.8 28.8Z" fill="currentColor" />
          <path d="M21.5 42.5L28.8 28.8L35.2 35.2Z" fill="currentColor" opacity=".55" />
        </svg>
      )}
    </div>
  );
}

function StartSearch({ onOpen, privateTab, viewer, draft, onDraftChange }: {
  onOpen(url: string): void; privateTab: boolean; viewer?: ListViewer; draft?: StartSearchDraft; onDraftChange?(patch: Partial<StartSearchDraft>): void;
}) {
  const [text, setText] = useState(draft?.text ?? "");
  const [scope, setScope] = useState<SearchScope>(draft?.scope ?? "web");
  const scopeListId = useId();
  const [menu, paintMenu] = useState<symbol>();
  const activeMenu = useRef<symbol>();
  useLayoutEffect(() => () => { activeMenu.current = undefined; }, []);
  const dismiss = (expected: symbol) => {
    if (activeMenu.current !== expected) return false;
    activeMenu.current = undefined;
    paintMenu(undefined);
    return true;
  };
  const toggleMenu = () => {
    const before = activeMenu.current;
    if (before) dismiss(before);
    else { activeMenu.current = Symbol(); paintMenu(activeMenu.current); }
  };
  const input = useRef<HTMLInputElement>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const currentScope = useRef<SearchScope>(draft?.scope ?? "web");
  const composing = useRef(false);
  const [unfinished, setUnfinished] = useState(false);
  const composition = (next: boolean) => { composing.current = next; setUnfinished(next); };
  const chooseScope = (next: SearchScope) => { currentScope.current = next; setScope(next); onDraftChange?.({ scope: next }); };
  const finishText = (next: string) => { setText(next); onDraftChange?.({ text: next }); };
  // The same sites as the address field, for the tab this page is in. One that was turned off or taken away gives way to the web.
  // History is only looked through once the list is open (or a site learned from it is chosen), so a new tab waits for nothing.
  const kept = siteSearches.value.items, whole = !!menu || (scope !== "web" && !kept.some((s) => s.id === scope));
  const sites = (whole ? allSitesFor({ private: privateTab, profile: viewer?.profile }) : kept).filter((s) => !s.off);
  const scopes = [{ value: "web", label: "Web" }, ...sites.map((s) => ({ value: s.id, label: s.name }))];
  const [allScopes, setAllScopes] = useState(false);
  useEffect(() => { if (!menu) setAllScopes(false); }, [menu]);
  const shownScope = scopes.some((x) => x.value === scope) ? scope : "web";
  const cutScopes = allScopes || scopes.length <= SCOPES_SHOWN + 2 ? scopes : scopes.filter((x, i) => i <= SCOPES_SHOWN || x.value === shownScope);
  const label = scopes.find((x) => x.value === shownScope)?.label ?? "Web";
  // A restored background pane must not take the keyboard from the shell or another pane.
  useEffect(() => {
    if (!draft && (!inShell() || document.hasFocus())) input.current?.focus({ preventScroll: true });
  }, []);
  // The scope list opens on its chosen row; a press outside it closes it.
  useEffect(() => {
    if (!menu || activeMenu.current !== menu) return;
    field.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
    const away = (e: PointerEvent) => { if (!field.current?.contains(e.target as Node)) dismiss(menu); };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [menu]);
  const submit = (e: Event) => {
    e.preventDefault();
    if (composing.current) return;
    const url = resolveStartInput(input.current?.value ?? "", currentScope.current, undefined, sites);
    if (url) onOpen(url);
  };
  const stepScope = (e: KeyboardEvent) => {
    if (!menu || activeMenu.current !== menu || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); dismiss(menu); chip.current?.focus(); return; }
    if (e.key === "Tab") {
      // Out of the list closes it. Its own buttons ("Edit sites…") come after the chosen row.
      const stops = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[aria-checked="true"], .start-scope-more')];
      if (!stops[stops.indexOf(e.target as HTMLElement) + (e.shiftKey ? -1 : 1)]) dismiss(menu);
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.target as HTMLElement).closest(".start-scope-more")) return;
    const i = Math.max(0, cutScopes.findIndex((x) => x.value === currentScope.current));
    const n = e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % cutScopes.length : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i - 1 + cutScopes.length) % cutScopes.length : -1;
    if (n < 0) return;
    e.preventDefault();
    const choice = cutScopes[n];
    if (!choice) return;
    chooseScope(choice.value);
    (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="radio"]')[n]?.focus();
  };
  // Scope selection moves focus; one held Enter must not also choose a scope or submit the query.
  const holdEnter = (e: KeyboardEvent) => {
    if (e.key === "Enter" && e.repeat && !e.isComposing && e.keyCode !== 229 && !composing.current) e.preventDefault();
  };
  return (
    <div class="start-field" ref={field}>
      <form role="search" aria-label="Search or enter address" class={`start-search${privateTab ? " private" : ""}`} onSubmit={submit} onKeyDown={holdEnter}>
        <span class="start-search-ic" aria-hidden="true"><Icon name="search" size={18} /></span>
        <input ref={input} type="text" name="q" value={text} aria-label="Search or enter address" aria-keyshortcuts="/" autoComplete="off" spellcheck={false}
          placeholder={shownScope === "web" ? "Search or type an address" : `Search ${label} or type an address`}
          onCompositionStart={() => composition(true)}
          onCompositionEnd={e => { composition(false); finishText(e.currentTarget.value); }}
          onInput={e => {
            if (e.isComposing) composition(true);
            if (composing.current) setText(e.currentTarget.value); else finishText(e.currentTarget.value);
          }} />
        <StartSlash />
        <button type="submit" class="start-go" aria-label={shownScope === "web" ? "Go" : `Search ${label} or open address`} title={shownScope === "web" ? "Go" : `Search ${label} or open address`} disabled={unfinished || !text.trim()}><Icon name="right" size={14} /></button>
        <button type="button" ref={chip} class="start-scope-chip" aria-expanded={!!menu} aria-controls={menu ? scopeListId : undefined} aria-label={`Search with: ${label}`} onClick={toggleMenu}>
          {label}<Icon name="down" size={12} />
        </button>
      </form>
      {menu && (
        // biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the list and its buttons, which are the controls
        <div class="start-scopes" onKeyDown={(e) => { stepScope(e); holdEnter(e); }}>
          <div id={scopeListId} role="radiogroup" aria-label="Search with" class="start-scope-list">
            {cutScopes.map((x) => (
              <button type="button" key={x.value} role="radio" aria-checked={x.value === shownScope} tabIndex={x.value === shownScope ? 0 : -1} class="start-scope"
                onClick={() => { if (dismiss(menu)) { chooseScope(x.value); input.current?.focus(); } }}>{x.label}</button>
            ))}
          </div>
          {cutScopes.length < scopes.length && <button type="button" class="start-scope start-scope-more" onClick={(e) => {
            setAllScopes(true);
            const chosen = e.currentTarget.parentElement?.querySelector<HTMLElement>('[aria-checked="true"]');
            chosen?.focus({ preventScroll: true });
          }}>More…</button>}
          {/* A private tab uses the list and changes nothing on it. */}
          {!privateTab && <button type="button" class="start-scope start-scope-more" onClick={() => { if (dismiss(menu)) siteSearchPanel.value = { view: "list" }; }}>Edit sites…</button>}
        </div>
      )}
    </div>
  );
}

/** What a private tab does, in one sentence, with the full list one press away. */
function PrivateNote() {
  const [open, setOpen] = useState(false);
  const note = useRef<HTMLDivElement>(null);
  useMakesRoom(note, open ? "open" : "", ".start-shield");
  const rows: [string, string, string][] = [
    ["history", "No history", "Pages you open here aren't saved to history or suggestions."],
    ["trash", "Cookies cleared on close", "Sign-ins and site data from this tab are deleted when it closes."],
    ["shield", "Kept from the agent", "The agent never reads, drives or remembers a private page."],
    ["download", "Downloads and bookmarks are kept", "Anything you download or bookmark here stays after the tab closes."],
  ];
  return (
    <div class="start-private" ref={note}>
      <p class="start-note">Pages you open here aren't saved, and the agent can't see them.</p>
      <button type="button" class="start-link" aria-expanded={open} aria-controls="start-shield" onClick={() => setOpen(!open)}>What this means</button>
      {open && (
        <section id="start-shield" class="start-shield" aria-label="Private browsing">
          <ul>{rows.map(([icon, t, d]) => <li><Icon name={icon} size={14} /><span><b>{t}</b><span class="muted">{d}</span></span></li>)}</ul>
        </section>
      )}
    </div>
  );
}

/** A file on its way from "Bring something in" to the Bookmarks page. */
export const broughtBookmarks = signal<File | null>(null);

/**
 * "Import bookmarks or tabs…": pick an exported bookmarks file (Safari, Chrome, Arc, Edge, Firefox), see its folders and untick
 * any to leave out (ImportPreview.tsx, flow ONB-18), then merge in what is ticked. Read here as text; nothing is sent.
 */
export function ImportBookmarksButton({ size = "sm", kind, label = "Import bookmarks or tabs…", takesBrought }: { /** The one that reads a file from "Bring something in". */ takesBrought?: boolean; size?: "" | "sm"; kind?: "" | "ghost" | "primary"; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  type Pick = { workspace: string | undefined };
  const activePick = useRef<Pick>();
  const [status, setStatus] = useState({ text: "", done: false });
  /** Only something that was done is drawn in the success colour; a refusal or "nothing found" is plain text. */
  const say = (text: string, done = false) => setStatus({ text, done });
  // What the last bookmarks import added, so one press takes it back. It stands until the next file is picked.
  type Imported = Pick & Omit<ImportBatch, "id" | "at" | "source">;
  const [imported, setImported] = useState<Imported>();
  const undoing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ file: string; imp: BookmarkImport; pick: Pick } | null>(null);
  const [tabPreview, setTabPreview] = useState<{ file: string; imp: TabImport; pick: Pick } | null>(null);
  // Keep the workspace from the file pick through the preview; a new workspace requires a fresh pick.
  const previewing = useRef(false);
  const current = (pick: Pick) => activePick.current === pick && mini.context?.workspace === pick.workspace;
  const finishPick = (pick: Pick, message: string, done = false) => {
    if (activePick.current !== pick) return;
    activePick.current = undefined;
    previewing.current = false;
    setPreview(null);
    setTabPreview(null);
    setBusy(false);
    say(message, done);
    if (input.current) input.current.value = "";
  };
  const changed = (pick: Pick) => finishPick(pick, "The bookmarks workspace changed. Choose the bookmark file again.");
  // The button is disabled while the file is read and the window is up, so it cannot hold the keyboard then. Some engines drop its focus
  // to the page body and others leave it there; `letGo` makes it the first in all of them, or the window would remember a button that
  // is still off when it closes and hand the keyboard to the one beside it. Once the button works again it takes the keyboard back,
  // unless something else has it by then.
  const root = useRef<HTMLSpanElement>(null);
  const opener = () => root.current?.querySelector<HTMLButtonElement>(":scope > button") ?? null;
  const letGo = () => { const el = opener(); if (el && document.activeElement === el) el.blur(); };
  const held = busy || !!preview || !!tabPreview;
  const wasHeld = useRef(false);
  useLayoutEffect(() => {
    const freed = wasHeld.current && !held;
    wasHeld.current = held;
    const at = document.activeElement;
    const el = opener();
    if (freed && (!at || at === document.body) && el && !el.disabled) el.focus({ preventScroll: true });
  }, [held]);
  useLayoutEffect(() => {
    const off = mini.on("context", () => {
      const pick = activePick.current;
      if (pick && !current(pick)) changed(pick);
      setImported((r) => (r && r.workspace !== mini.context?.workspace ? undefined : r));
    });
    return () => { activePick.current = undefined; off(); };
  }, []);
  const onFile = (e: Event) => {
    const el = e.currentTarget as HTMLInputElement;
    const file = el.files?.[0];
    if (!file || activePick.current) { if (file && previewing.current) el.value = ""; return; }
    void readPick(file, () => { el.value = ""; });
  };
  // A file brought to Mini's page "Bring something in" is read here as one chosen with this button.
  const waiting = takesBrought ? broughtBookmarks.value : null;
  useEffect(() => {
    if (!waiting || activePick.current) return;
    broughtBookmarks.value = null;
    void readPick(waiting, () => {});
  }, [waiting, held]);
  const readPick = async (file: File, done: () => void) => {
    const pick: Pick = { workspace: mini.context?.workspace };
    activePick.current = pick;
    setImported(undefined);
    letGo();
    setBusy(true);
    try {
      const html = await file.text();
      if (!current(pick)) { changed(pick); return; }
      // No cap yet: the preview counts every new bookmark, and the cap applies to what is left ticked (selectImport).
      const imp = parseBookmarkFile(html, { existing: bookmarks.value.items.map((b) => b.url), max: Number.POSITIVE_INFINITY });
      if (!imp.recognized) {
        // Not a bookmarks file: it may be open tabs (Arc's sidebar file, a tab list, or a list of addresses).
        const found = parseTabFile(html, { existing: tabs.value.tabs.map((t) => t.url), max: Number.POSITIVE_INFINITY });
        if (found.recognized && found.tabs.length) {
          say("");
          previewing.current = true;
          setTabPreview({ file: file.name || "tabs", imp: found, pick });
        } else {
          say(found.recognized && found.skipped.duplicate ? "Those tabs are already open" : "No bookmarks or tabs found in that file");
        }
        return;
      }
      if (!imp.items.length) { say(importSummary(0, 0, imp.skipped.duplicate, 0)); return; }
      say("");
      previewing.current = true;
      setPreview({ file: file.name || "bookmarks.html", imp, pick });
    } catch {
      if (current(pick)) say("Couldn't import that file"); else changed(pick);
    } finally {
      if (activePick.current === pick) {
        if (!previewing.current) activePick.current = undefined;
        setBusy(false);
        done();
      }
    }
  };
  const doImport = async (pick: Pick, imp: BookmarkImport) => {
    if (!current(pick)) { changed(pick); return; }
    let added = 0, foldersAdded = 0;
    let batch: Imported = { ...pick, ids: [], folderIds: [] };
    await mutateBookmarks((s) => {
      const r = mergeBookmarkImport(s, imp, uid);
      added = r.added; foldersAdded = r.foldersAdded;
      batch = { ...pick, ids: r.ids, folderIds: r.folderIds };
      return r.state;
    });
    if (!current(pick)) { changed(pick); return; }
    if (added) setImported(batch);
    finishPick(pick, importSummary(added, foldersAdded, imp.skipped.duplicate + imp.items.length - added, imp.skipped.overCap), added > 0);
  };
  const undoImport = async (batch: Imported, from: EventTarget | null) => {
    if (undoing.current || activePick.current || batch.workspace !== mini.context?.workspace) return;
    undoing.current = true;
    const focused = !!from && from === document.activeElement;
    try {
      let removed = 0;
      await mutateBookmarks((s) => { const r = undoBookmarkImport(s, batch); removed = r.removed; return r.state; });
      // Undo goes away once it has worked: the keyboard goes back to the button that started the import.
      if (focused) opener()?.focus({ preventScroll: true });
      setImported(undefined);
      say(importUndone(removed), true);
    } catch {
      if (batch.workspace === mini.context?.workspace) say("Couldn’t undo the import. Try Undo again.");
    } finally { undoing.current = false; }
  };
  const doImportTabs = async (pick: Pick, imp: TabImport, choice: { pinned: boolean; other: boolean }) => {
    if (!current(pick)) { changed(pick); return; }
    const { tabs: chosen, overCap } = selectTabs(imp, choice);
    // Loaded when a person imports tabs, not with every page that draws this button.
    const [{ openImportedTabs, closeImportedTabs }, { CLOSE_UNDO_MS }] = await Promise.all([import("../tabActions"), import("../closeUndo")]);
    const { ids } = await openImportedTabs(chosen);
    if (!current(pick)) { changed(pick); return; }
    if (!ids.length) {
      finishPick(pick, "No tabs were opened");
      mini.ui.toastError("Browser could not open those tabs just now. Nothing was opened.");
      return;
    }
    const summary = tabImportSummary(ids.length, imp.skipped.duplicate, overCap);
    finishPick(pick, summary, true);
    quietToast(summary, {
      label: "Undo",
      run: () => {
        void closeImportedTabs(ids).then((r) => {
          if (!r.closed.length) mini.ui.toastError("Those tabs can’t be closed now. They may already be closed.");
        }, () => mini.ui.toastError("Those tabs can’t be closed now. They may already be closed."));
      },
    }, CLOSE_UNDO_MS);
  };
  return (
    <span class="imp" ref={root}>
      <Button size={size} kind={kind} icon="upload" disabled={held} onClick={() => input.current?.click()}>{label}</Button>
      <input ref={input} type="file" accept=".html,.htm,.json,.txt,.csv,text/html,application/json,text/plain" class="imp-file" tabIndex={-1} aria-hidden="true" onChange={onFile} />
      <span class={`imp-status${status.done && !busy ? " done" : ""}`} role="status" aria-live="polite">{busy ? "Reading the file…" : status.text}</span>
      {imported && !busy && <Button size="sm" kind="ghost" title="Remove the bookmarks and folders this import added" onClick={(e) => void undoImport(imported, e.currentTarget)}>Undo</Button>}
      {/* On the page's body, not in here: a header can be a containing block that would trap a fixed dialog. */}
      {preview && createPortal(<ImportPreviewDialog file={preview.file} imp={preview.imp} onImport={(imp) => doImport(preview.pick, imp)} onClose={() => {
        if (current(preview.pick)) finishPick(preview.pick, "Nothing imported"); else changed(preview.pick);
      }} />, document.body)}
      {tabPreview && createPortal(<ImportTabsDialog file={tabPreview.file} imp={tabPreview.imp} onImport={(choice) => doImportTabs(tabPreview.pick, tabPreview.imp, choice)} onClose={() => {
        if (current(tabPreview.pick)) finishPick(tabPreview.pick, "Nothing imported"); else changed(tabPreview.pick);
      }} />, document.body)}
    </span>
  );
}

/** "Export bookmarks": every bookmark and folder in one file that any browser can import, saved to the person's downloads. */
function exportBookmarks() {
  const kept = bookmarks.peek(), name = bookmarksFileName(new Date()), n = kept.items.length;
  if (saveBlob(name, bookmarksFile(kept), "text/html;charset=utf-8")) quietToast(`Saving ${n.toLocaleString()} ${n === 1 ? "bookmark" : "bookmarks"} as ${name} to your downloads.`);
  else mini.ui.toastError("Mini couldn’t save the file. Try again.");
}

export function tabImportSummary(opened: number, already: number, overCap: number): string {
  const n = (k: number, w: string) => `${k.toLocaleString()} ${w}${k === 1 ? "" : "s"}`;
  let s = `Opened ${n(opened, "tab")}`;
  if (already) s += ` · ${already.toLocaleString()} ${already === 1 ? "was" : "were"} already open`;
  if (overCap) s += ` · ${overCap.toLocaleString()} more skipped (limit ${TAB_IMPORT_MAX.toLocaleString()})`;
  return s;
}

export function importSummary(added: number, folders: number, duplicates: number, overCap: number): string {
  const n = (k: number, w: string) => `${k.toLocaleString()} ${w}${k === 1 ? "" : "s"}`;
  if (!added) return duplicates ? "Those bookmarks are already here" : "No new bookmarks found in that file";
  let s = `Imported ${n(added, "bookmark")}`;
  if (folders) s += ` into ${n(folders, "new folder")}`;
  if (overCap) s += ` · ${overCap.toLocaleString()} more skipped (limit ${IMPORT_MAX.toLocaleString()})`;
  return s;
}

/** What Undo took back. A bookmark removed by hand since the import is not counted. */
export const importUndone = (removed: number): string =>
  removed ? `Removed ${removed.toLocaleString()} imported ${removed === 1 ? "bookmark" : "bookmarks"}` : "Those imported bookmarks were already gone";

/** Middle-click props for a page button: button 1 opens the page in a background tab rather than starting autoscroll. */
export function middleOpens(open: ((url: string) => void) | undefined, url: string) {
  if (!open) return {};
  return {
    onMouseDown: (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); },
    onAuxClick: (e: MouseEvent) => { if (e.button === 1) { e.preventDefault(); open(url); } },
  };
}

function StarterTile({ s, onOpen, onOpenBackground, menu }: { s: (typeof STARTERS)[number]; onOpen(url: string): void; onOpenBackground?(url: string): void; menu: RowMenu }) {
  const saved = findBookmark(bookmarks.value, s.url);
  const workspace = mini.context?.workspace;
  type Change = { workspace: string | undefined; removeId?: string };
  const busy = useSignal(false);
  const problem = useSignal<{ kind: "unknown" | "failed"; change: Change } | undefined>(undefined);
  const epoch = useRef(0);
  useLayoutEffect(() => {
    let scope = mini.context?.workspace;
    const off = mini.on("context", () => {
      const next = mini.context?.workspace;
      if (scope === next) return;
      scope = next;
      epoch.current++;
      busy.value = false;
      problem.value = undefined;
    });
    return () => { epoch.current++; off(); };
  }, []);
  const update = async () => {
    if (busy.peek() || workspace !== mini.context?.workspace) return;
    const unresolved = problem.peek();
    const checking = unresolved?.kind === "unknown" && unresolved.change.workspace === workspace;
    const change: Change = checking ? unresolved.change : { workspace, removeId: saved?.id };
    const started = epoch.current;
    const stillHere = () => epoch.current === started && mini.context?.workspace === change.workspace;
    busy.value = true;
    try {
      if (!checking) {
        problem.value = undefined;
        try {
          await mutateBookmarks((st) => {
            if (change.removeId) return st.items.some(mark => mark.id === change.removeId) ? bm.remove(st, change.removeId) : st;
            // Adding a suggestion must not rename an existing bookmark that another view saved meanwhile.
            return findBookmark(st, s.url) ? st : bm.add(st, { id: uid("b"), url: s.url, title: s.title, at: Date.now() });
          });
          return;
        } catch { if (!stillHere()) return; }
      }
      // A failed reply can follow a successful write. Check stored state, never replay the toggle.
      try {
        const now = await reconcileBookmarks(change.workspace, stillHere);
        if (!stillHere()) return;
        if (!now) { problem.value = { kind: "unknown", change }; return; }
        const confirmed = change.removeId ? !now.items.some(mark => mark.id === change.removeId) : !!findBookmark(now, s.url);
        problem.value = confirmed ? undefined : { kind: "failed", change };
      } catch {
        if (stillHere()) problem.value = { kind: "unknown", change };
      }
    } finally { if (stillHere()) busy.value = false; }
  };
  const issue = problem.value;
  const currentProblem = issue && issue.change.workspace === workspace &&
    (issue.kind === "unknown" || (issue.change.removeId ? saved?.id === issue.change.removeId : !saved)) ? issue : undefined;
  const check = currentProblem?.kind === "unknown";
  const label = check ? `Check ${s.title} bookmark` : saved ? `Remove ${s.title} from bookmarks` : `Add ${s.title} to bookmarks`;
  return (
    <div>
      <div class="qtile start-tile starter">
        <button type="button" class="starter-open" {...middleOpens(onOpenBackground, s.url)} {...menuOpens(menu, s.url)} onClick={(e) => { if (!previewClick(e, s.url)) onOpen(s.url); }} title={`${s.url} · Shift-click to preview`} aria-label={`Open ${s.title}`}>
          <SiteBadge url={s.url} title={s.title} initial={s.title[0]} /><span class="tx"><span class="n" dir="auto">{s.title}</span><span class="d">{s.sub}</span></span>
        </button>
        <button type="button" class={`starter-pin${saved && !check ? " on" : ""}`} aria-pressed={check ? undefined : !!saved}
          aria-label={label} title={check ? "Check saved bookmark" : saved ? "In bookmarks" : "Add to bookmarks"} style={check ? { opacity: 1 } : undefined}
          aria-disabled={busy.value || undefined} aria-busy={busy.value || undefined} onClick={() => void update()}>
          {check ? <Icon name="refresh" size={12} /> : <>
            <span class="starter-pin-ic" data-on={saved ? "0" : "1"}><Icon name="plus" size={12} /></span>
            <span class="starter-pin-ic" data-on={saved ? "1" : "0"}><Icon name="check" size={12} /></span>
          </>}
        </button>
      </div>
      {currentProblem && <p class="hint" role="alert">{check
        ? `Couldn’t confirm the change to your ${s.title} bookmark. Check its saved state before trying again.`
        : currentProblem.change.removeId ? `Couldn’t remove ${s.title} from bookmarks. Try again.`
          : `Couldn’t add ${s.title} to bookmarks. Try again.`}</p>}
    </div>
  );
}

/** The tab a list of pages is shown in (Look again's chips read in its profile), with its id so a list shown in another tab looks again. */
export type ListViewer = (NonNullable<TileViewer> & { id?: string; openedAt?: number }) | null;

function previewClick(e: MouseEvent, url: string, profile?: string | null) {
  if (!e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || e.button !== 0) return false;
  const source = activeTab.peek();
  return !!source && !!peekLink(source.id, url, profile);
}

export const ROW_MENU_WIDTH = 220;

/** Copy a page's address, and say how it went. */
export async function copyAddress(url: string) {
  if (await copyText(url)) mini.ui.toast("Address copied");
  else mini.ui.toastError("Could not copy the address");
}

/** The other places a page in one of Mini's own lists can open: a new tab behind this one, and beside this tab. Each is there only where the Browser can do it. */
export interface OpenWays { background?(url: string): void; beside?(url: string): void }

/** A row's own menu: which row it is for, where it opens (at the pointer, or under the row's More button) and what gets the keyboard back. */
export function useRowMenu() {
  const [at, setAt] = useState<{ id: string; x: number; y: number; opener: HTMLElement } | null>(null);
  const close = () => { const opener = at?.opener; setAt(null); if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  return {
    at, close,
    /** Close the menu, then do what its row says. */
    pick: (act: () => unknown) => () => { close(); void act(); },
    atPointer: (id: string, e: MouseEvent) => {
      e.preventDefault();
      if (e.currentTarget instanceof HTMLElement) setAt({ id, x: e.clientX, y: e.clientY, opener: e.currentTarget });
    },
    /** A More button opens its row's menu, and closes it again. */
    below: (id: string, e: Event) => {
      if (at?.id === id) setAt(null);
      else if (e.currentTarget instanceof HTMLElement) setAt({ id, ...anchorBelow(e.currentTarget, ROW_MENU_WIDTH), opener: e.currentTarget });
    },
  };
}

type RowMenu = ReturnType<typeof useRowMenu>;

/** A tile's way to its menu: right-click, or the menu key (Shift+F10) on the focused tile, which has no More button of its own. */
function menuOpens(menu: RowMenu, id: string) {
  return {
    "aria-keyshortcuts": "Shift+F10",
    onContextMenu: (e: MouseEvent) => menu.atPointer(id, e),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
      e.preventDefault();
      if (!e.repeat) menu.below(id, e);
    },
  };
}

/** The menu of a page in one of Mini's own lists: the other places it can open and its address, then what that list adds. */
export function PageRowMenu({ menu, label, url, ways, children }: { menu: RowMenu; label: string; url: string; ways: OpenWays; children?: ComponentChildren }) {
  if (!menu.at) return null;
  const { background, beside } = ways;
  return (
    <Popup x={menu.at.x} y={menu.at.y} width={ROW_MENU_WIDTH} label={label} onClose={menu.close}>
      {background && <MenuItem icon="plus" onClick={menu.pick(() => background(url))}>Open in new tab</MenuItem>}
      {beside && <MenuItem icon="beside" onClick={menu.pick(() => beside(url))}>Open beside this tab</MenuItem>}
      <MenuItem icon="copy" onClick={menu.pick(() => copyAddress(url))}>Copy address</MenuItem>
      {children}
    </Popup>
  );
}

/**
 * A click on a page in one of Mini's own lists (Look again, Labs): at the change on a plain click when it wears a chip, else as it
 * is now. Cmd- or Ctrl-click opens it in a new tab behind this one (as Look again's links do); Option-click opens it beside this tab,
 * except on a row wearing a chip, where Option-click keeps its meaning of "as it is now" in this tab.
 */
export function openPage(url: string, change: ReturnType<typeof tileChangeFor>, e: MouseEvent, onOpen: (url: string) => void, onOpenAtChange?: (url: string) => void, ways: OpenWays = {}) {
  if (previewClick(e, url)) return;
  if ((e.metaKey || e.ctrlKey) && ways.background) { ways.background(url); return; }
  if (e.altKey && ways.beside && !(onOpenAtChange && historyOpensAtChange(change, {}))) { ways.beside(url); return; }
  if (onOpenAtChange && historyOpensAtChange(change, { alt: e.altKey, meta: e.metaKey, shift: e.shiftKey })) { resetTileChanges(); onOpenAtChange(url); }
  else onOpen(url);
}

/** A row's hover text: the address (and the chip's words), then what a Cmd-click and an Option-click do here. */
export function pageRowTitle(url: string, change: ReturnType<typeof tileChangeFor>, now: number, ways: OpenWays, onOpenAtChange?: (url: string) => void): string {
  const hints: string[] = [];
  if (ways.background) hints.push(`${isApplePlatform() ? "Cmd- or Ctrl-click" : "Ctrl-click"} opens it in a new tab behind this one`);
  if (ways.beside && !(onOpenAtChange && historyOpensAtChange(change, {}))) hints.push(`${keyClick("Alt")} opens it beside this tab`);
  const title = historyRowTitle(url, change, now);
  return hints.length ? `${title}\n${hints.join(". ")}.` : title;
}

/** A start page tile. With Look again on, a page holding changes not looked at yet wears "2 changes since Tue" in place of its host. */
function PageTile({ kept, url, title, viewer, onOpen, onOpenAtChange, onOpenBackground, onOpenBeside, menu }: { /** Kept at the front of Recent by the person. */ kept?: boolean; menu: RowMenu; url: string; title: string; viewer: TileViewer; onOpen(url: string): void; onOpenAtChange?(url: string): void; onOpenBackground?(url: string): void; onOpenBeside?(url: string): void }) {
  const ch = onOpenAtChange ? tileChangeFor(url, viewer) : undefined;
  const ways = { background: onOpenBackground, beside: onOpenBeside };
  return (
    <button type="button" class="qtile start-tile" {...middleOpens(onOpenBackground, url)} {...menuOpens(menu, url)} onClick={(e) => openPage(url, ch, e, onOpen, onOpenAtChange, ways)} title={pageRowTitle(url, ch, Date.now(), ways, onOpenAtChange)}>
      <SiteBadge url={url} title={title} />
      <span class="tx"><span class="n" dir="auto">{title || hostOf(url)}</span>{ch ? <Chip class="qtile-changes" size="sm" icon="eye">{historyChipText(ch, Date.now())}</Chip> : <span class="d">{placeOf(url, title)}</span>}</span>
      {kept && <span class="start-kept" title="Kept on New Tab"><Icon name="pin" size={12} /><span class="sr-only">Kept on New Tab</span></span>}
    </button>
  );
}

/**
 * The new tab. `viewer` is the tab it is shown in: with Look again on, a Bookmarks or Recently visited tile whose page holds
 * changes not looked at yet in that tab's profile wears the count, and a plain click opens it there at the change (`onOpenAtChange`);
 * Option-click opens it as it is now. A private or Agent tab shows no counts.
 */
export function StartPage({ onOpen, onOpenAtChange, onOpenBackground, onOpenBeside, privateTab, viewer, searchDraft, onSearchDraftChange }: {
  onOpen(url: string): void; onOpenAtChange?(url: string): void; onOpenBackground?(url: string): void; onOpenBeside?(url: string): void; privateTab: boolean; viewer?: ListViewer;
  searchDraft?: StartSearchDraft; onSearchDraftChange?(patch: Partial<StartSearchDraft>): void;
}) {
  useEffect(() => { void loadStartersHidden(); void loadStartPick(); void loadStartSites(); return mini.on("context", () => void loadStartSites()); }, []);
  const chosen = startSites.value;
  const recent = useMemo(() => startTiles(history.value, chosen), [history.value, chosen]);
  const marks = bookmarks.value.items;
  // Nothing visited yet: the row offers suggestions (until hidden, or until there are bookmarks of the person's own) and the import line.
  const fresh = !privateTab && !history.value.length && !recent.length;
  const starterKeys = new Set(STARTERS.map((x) => bookmarkUrlKey(x.url)));
  const hidden = startersHidden.value;
  const showStarters = fresh && hidden === false && marks.every((b) => starterKeys.has(bookmarkUrlKey(b.url)));
  const hideSuggestions = useRef<HTMLButtonElement>(null);
  const showSuggestions = useRef<HTMLButtonElement>(null);
  const suggestionFocus = useRef<{ from: HTMLButtonElement; hidden: boolean; owner: string }>();
  const suggestionOwner = () => {
    const { account, org, workspace, project } = mini.context ?? {};
    return JSON.stringify([account, org, workspace, project, viewer?.id, viewer?.profile, privateTab]);
  };
  const toggleSuggestions = (hide: boolean, e: MouseEvent) => {
    const from = e.currentTarget;
    suggestionFocus.current = from instanceof HTMLButtonElement && from === document.activeElement
      ? { from, hidden: hide, owner: suggestionOwner() } : undefined;
    setStartersHidden(hide);
  };
  useLayoutEffect(() => {
    const focus = suggestionFocus.current;
    suggestionFocus.current = undefined;
    if (!focus || focus.hidden !== hidden || focus.owner !== suggestionOwner()) return;
    const active = document.activeElement;
    if (active !== focus.from && active !== document.body) return;
    (hidden ? showSuggestions.current : hideSuggestions.current)?.focus({ preventScroll: true });
  }, [hidden, showStarters, fresh]);
  // What only the person may see: a private tab leaves no trace, and the agent can read its own tab.
  const own = !privateTab && !viewer?.agent;
  const projectHere = useProjectHere();
  const project = own && projectHere?.pages.length ? projectHere : null;
  const news = useStartNews(!own);
  const lists = { recent: privateTab ? [] : recent, bookmarks: showStarters ? [] : marks.slice(0, START_TILES) };
  const has: Record<StartPick, boolean> = {
    project: !!project, recent: lists.recent.length > 0, bookmarks: lists.bookmarks.length > 0,
    later: own && laterRows(viewer?.profile).length > 0, closed: own && closedRows().length > 0,
  };
  const picks = START_PICKS.filter((x) => has[x]);
  const stored = startPick.value;
  const pick = picks.find((x) => x === stored) ?? picks[0];
  const tiles = pick === "recent" || pick === "bookmarks" ? lists[pick] : [];
  const nameOfPick = pick === "recent" ? "Recently visited" : pick === "project" && project ? inProjectLabel(project) : pick ? PICK_LABELS[pick] : "";
  // Another list was picked: its pages settle where the first ones stood. Only the person's pick counts, not the saved one being read.
  const tilesBox = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState(0);
  useSettle(tilesBox, picked, SETTLE_SM);
  const startBox = useRef<HTMLDivElement>(null);
  const showsNews = news.rows.length > 0 || !!news.team;
  useListMotion(startBox, [...(showsNews ? ["new"] : []), ...(showStarters ? ["starters"] : []), ...(fresh ? ["import"] : [])], { selector: ":scope > [data-flip-key]" });
  // A tile's own menu, as on History and Bookmarks. A suggested site keeps its own bookmark button, so its menu leaves that out.
  const menu = useRowMenu();
  const menuTile = menu.at ? [...tiles, ...(showStarters ? STARTERS : [])].find((t) => t.url === menu.at?.id) : undefined;
  // Keep a site at the front, or take it off Recent for good. A tile that goes gives the keyboard to the one now in its place.
  const tileGone = useRef<number>();
  const changeSites = async (change: Parameters<typeof changeStartSites>[0]) => {
    if (await changeStartSites(change)) return true;
    mini.ui.toastError("Mini couldn’t save that. Try again.");
    return false;
  };
  const nameOf = (t: { url: string; title: string }) => t.title || hostOf(t.url);
  const keep = async (t: { url: string; title: string }) => {
    if (chosen.kept.length >= START_KEPT_MAX) { quietToast(`New Tab keeps up to ${START_KEPT_MAX} sites. Stop keeping one first.`); return; }
    if (await changeSites((s) => keepSite(s, t))) quietToast(`Kept “${nameOf(t)}” on New Tab`);
  };
  const letGo = async (t: { url: string; title: string }) => {
    if (await changeSites((s) => letGoSite(s, t.url))) quietToast(`Stopped keeping “${nameOf(t)}” on New Tab`);
  };
  const takeOff = async (t: { url: string; title: string }) => {
    const was = chosen;
    tileGone.current = tiles.findIndex((x) => x.url === t.url);
    if (!await changeSites((s) => takeSiteOff(s, t.url))) { tileGone.current = undefined; return; }
    quietToast(`${hostOf(t.url)} won’t show in Recent`, { label: "Undo", run: () => { void changeSites((s) => putSiteBack(s, t.url, was)); } }, START_UNDO_MS);
  };
  const showTakenOff = async () => { if (await changeSites((s) => ({ ...s, off: [] }))) quietToast("Every site can show in Recent again"); };
  useLayoutEffect(() => {
    const at = tileGone.current;
    if (at === undefined) return;
    tileGone.current = undefined;
    if (!focusFell()) return;
    const left = tilesBox.current?.querySelectorAll<HTMLElement>(".start-tile") ?? [];
    (left[Math.min(at, left.length - 1)] ?? startBox.current?.querySelector<HTMLElement>('input[name="q"]'))?.focus({ preventScroll: true });
  }, [chosen]);
  // Look again: one local read per tile, afresh each time the page is shown, in another tab or profile, or the switch turns on.
  const lookOn = lookAgainOn.value && !!onOpenAtChange;
  const tileUrls = tiles.map((t) => t.url);
  useEffect(() => { resetTileChanges(); }, [viewer?.id, viewer?.profile, lookOn]);
  useEffect(() => { if (lookOn) void lookUpTileChanges(tileUrls, viewer); }, [tileUrls.join("\n"), lookOn, viewer?.id, viewer?.profile, viewer?.private, viewer?.agent]);
  return (
    <div class="int int-start"><div class={`start${privateTab ? " private" : ""}`}><div class="start-rise" ref={startBox}>
      {/* Mini's band already shows this tab's title, but not as a heading: this is where a screen reader lands. */}
      <h1 class="sr-only">{privateTab ? "Private tab" : "New tab"}</h1>
      <StartMark privateTab={privateTab} />
      <div class="start-top">
        <StartSearch onOpen={onOpen} privateTab={privateTab} viewer={viewer} draft={searchDraft} onDraftChange={onSearchDraftChange} />
        {own && <StartLate news={news} />}
      </div>
      {own && <StartUpdates news={news} onTeam={() => { laterSide.value = "team"; onOpen("mini://readlater"); }} />}
      {privateTab && <PrivateNote />}
      {menuTile && <PageRowMenu menu={menu} label="Page actions" url={menuTile.url} ways={{ background: onOpenBackground, beside: onOpenBeside }}>
        {!showStarters && !findBookmark(bookmarks.value, menuTile.url) && <MenuItem icon="bookmark" onClick={menu.pick(() => bookmarkPage({ url: menuTile.url, title: menuTile.title, private: privateTab }))}>Add to bookmarks</MenuItem>}
        {!showStarters && pick === "recent" && <>
          <MenuSep />
          {keptOnStart(chosen, menuTile.url)
            ? <MenuItem icon="pin" onClick={menu.pick(() => letGo(menuTile))}>Stop keeping on New Tab</MenuItem>
            : <MenuItem icon="pin" onClick={menu.pick(() => keep(menuTile))}>Keep on New Tab</MenuItem>}
          <MenuItem icon="eyeoff" onClick={menu.pick(() => takeOff(menuTile))}>Don’t show this site here</MenuItem>
          {chosen.off.length > 0 && <MenuItem icon="eye" onClick={menu.pick(showTakenOff)}>{`Show hidden sites again (${chosen.off.length})`}</MenuItem>}
        </>}
      </PageRowMenu>}
      {!privateTab && !recent.length && !fresh && chosen.off.length > 0 && (
        <div class="start-import"><button type="button" class="btn ghost sm" onClick={() => void showTakenOff()}>Show hidden sites again</button></div>
      )}
      {pick && (
        <section class="start-picks" aria-label={nameOfPick}>
          <div class="start-picks-head">
            {picks.length > 1
              ? <Segmented label="Show" value={pick} onChange={(v) => { setStartPick(v); setPicked((n) => n + 1); }} items={picks.map((value) => ({ value, label: value === "project" && project ? projectTabLabel(project) : PICK_LABELS[value] }))} />
              : <h2 class="start-picks-title">{pick === "project" ? nameOfPick : PICK_LABELS[pick]}</h2>}
            {pick === "project" && project ? <StartProjectAll project={project} />
              : pick === "closed" ? <StartClosedAll />
              : pick === "later" ? <StartLaterAll profile={viewer?.profile} onAll={() => { if (viewer?.id) setLaterReading(viewer.id, null); onOpen("mini://readlater"); }} />
              : <button type="button" class="start-link" aria-label={pick === "recent" ? "See all history" : "See all bookmarks"} onClick={() => onOpen(pick === "recent" ? "mini://history" : "mini://bookmarks")}>See all<Icon name="right" size={12} /></button>}
          </div>
          <div ref={tilesBox} class={tiles.length ? "start-tiles" : undefined} role={picks.length > 1 ? "tabpanel" : undefined}>
            {pick === "project" && project ? <StartProject project={project} />
              : pick === "closed" ? <StartClosed />
              : pick === "later" ? <StartLater profile={viewer?.profile} middle={(url) => middleOpens(onOpenBackground, url)}
                onOpen={(url, e, copy) => openPage(url, undefined, e, copy && viewer?.id ? () => { if (viewer.id) setLaterReading(viewer.id, copy); onOpen("mini://readlater"); } : onOpen, undefined, { background: onOpenBackground, beside: onOpenBeside })} />
              : tiles.map((t) => <PageTile key={"id" in t ? `bookmark:${t.id}:${t.url}` : t.url} kept={pick === "recent" && keptOnStart(chosen, t.url)} url={t.url} title={t.title} viewer={viewer} onOpen={onOpen} onOpenAtChange={onOpenAtChange} onOpenBackground={onOpenBackground} onOpenBeside={onOpenBeside} menu={menu} />)}
          </div>
        </section>
      )}
      {showStarters && (
        <section class="start-picks starters" aria-label="Suggested sites" data-flip-key="starters">
          <div class="start-picks-head">
            <h2 class="start-picks-title">Suggested</h2>
            <button ref={hideSuggestions} type="button" class="start-link" onClick={e => toggleSuggestions(true, e)}>Hide suggestions</button>
          </div>
          <div class="start-tiles">{STARTERS.slice(0, START_TILES).map((s) => <StarterTile key={s.url} s={s} onOpen={onOpen} onOpenBackground={onOpenBackground} menu={menu} />)}</div>
        </section>
      )}
      {own && <StartWalks />}
      {fresh && (
        <div class="start-import" data-flip-key="import">
          <ImportBookmarksButton kind="ghost" />
          {hidden === true && <button ref={showSuggestions} type="button" class="btn ghost sm" onClick={e => toggleSuggestions(false, e)}>Show suggestions</button>}
        </div>
      )}
      {/* Last, so it arrives under everything else and nothing above it moves when the Dashboard answers. */}
      <StartWidgets privateTab={!own} />
    </div></div></div>
  );
}

/** The marker on an agent visit: "Agent", and the run's name when the host has one. */
export const agentMarker = (h: { runName?: string }) => (h.runName ? `Agent · ${h.runName.length > 40 ? h.runName.slice(0, 39) + "…" : h.runName}` : "Agent");

// The host distinguishes individual visits by id. Local and queued mirrors lack it, so match the visit's scope too.
const sameVisit = (a: HistoryEntry, b: HistoryEntry) => a.id && b.id ? a.id === b.id :
  a.url === b.url && a.visitedAt === b.visitedAt && a.by === b.by && a.profile === b.profile && a.run === b.run;

/** Whether a visit is one of `rows`; quick for a long list. */
function isOneOf(rows: readonly HistoryEntry[]): (h: HistoryEntry) => boolean {
  const at = new Map<string, HistoryEntry[]>();
  for (const r of rows) (at.get(r.url) ?? at.set(r.url, []).get(r.url))?.push(r);
  return (h) => at.get(h.url)?.some((r) => sameVisit(h, r)) ?? false;
}

// A queued local visit can share its URL and timestamp with a visit in a different profile or Agent run.
const historyRenderKey = (h: HistoryEntry) => h.id ? `host:${h.id}` : JSON.stringify([h.url, h.visitedAt, h.by, h.profile, h.run]);

// Find pages by what they said (Labs): the pages that say what was typed, under the visits, and the line that says what is kept.
const LazyPageWordsResults = lazyModule(() => import("./PageWords").then((m) => m.PageWordsResults));
const LazyPageWordsKept = lazyModule(() => import("./PageWords").then((m) => m.PageWordsKept));
/** While pages are also found by their words, this many visits show first, so those pages are in sight. */
const VISITS_BESIDE_WORDS = 8;

/**
 * History rows say which profile a visit was in, and open again in that profile (Prompt 33). With Look again on, a row whose
 * page holds changes not looked at yet wears "2 changes since Tue", and a plain click opens it at the change (`onOpenAtChange`);
 * Option-click opens it as it is now. `viewer` is the tab History is shown in: a private or Agent tab shows no counts.
 */
export function HistoryPage({ onOpen, onOpenWords, onOpenAtChange, onOpenBackground, viewer, closedGroups, onReopenGroup, onShown }: { onOpen(url: string, profile?: string): void; /** Find pages by what they said (Labs): open a page at the sentence. */ onOpenWords?(hit: WordHit, query: string): void; onOpenAtChange?(url: string, profile?: string): void; onOpenBackground?(url: string, profile?: string): void; viewer?: HistoryViewer;
  /** Groups closed today (2 or more tabs), newest first; shown above the days with a Reopen each. Never in a private or Agent tab, nor while searching. */
  closedGroups?: readonly ClosedGroupRow[]; onReopenGroup?(id: string): Promise<void>;
  /** Called once when the page opens: the host re-reads the closed tabs, which another Browser view may have changed since this one started. */
  onShown?(): void }) {
  const [q, setQ] = useState("");
  const [by, setBy] = useState<"all" | "you" | "agent">("all");
  // Who opened it is a choice only once an agent has opened a page (docs/dev/SIMPLE_FIRST.md).
  const agentOpened = useMemo(() => allHistory.value.some((h) => h.by === "agent"), [allHistory.value]);
  // One site's visits ("More from this site" in a row's menu), and one day's (the Day list). "" is all of them.
  const [site, setSite] = useState("");
  const [pickedDay, setDay] = useState("");
  // Labs: only the pages of this workspace (History by workspace), and of the project the person is in (Projects). The search, the days
  // and who opened a page then work inside it. `total` is what a project narrows, and all that Clear history covers.
  const where = useHistoryWhere();
  const { project, list: visits, all: total } = where;
  useEffect(() => { onShown?.(); }, []);
  // BRW-18: Clear history asks which range (the last hour, today, everything), then a confirm that names the count.
  type HistoryClearReview = { workspace: string | undefined; range: HistoryRange; since: number; count: number; more: boolean; final: boolean; reach?: HistoryReach; left: boolean };
  const [choosing, setChoosing] = useState(false);
  const [clearingData, setClearingData] = useState(false);
  const [confirm, paintConfirm] = useState<HistoryClearReview>();
  const activeConfirm = useRef<HistoryClearReview>();
  const clearActions = useRef<HTMLDivElement>(null);
  const confirmNote = useId();
  type ClearStep = "clear" | "range" | "confirm";
  const clearFocus = useRef<{ from: HTMLButtonElement; to: ClearStep; workspace: string | undefined }>();
  const handoffFocus = (e: MouseEvent, to: ClearStep) => {
    const from = e.currentTarget;
    clearFocus.current = from instanceof HTMLButtonElement && from === document.activeElement
      ? { from, to, workspace: mini.context?.workspace } : undefined;
  };
  useLayoutEffect(() => {
    const focus = clearFocus.current;
    clearFocus.current = undefined;
    const active = document.activeElement;
    const step = confirm ? "confirm" : choosing ? "range" : "clear";
    if (!focus || focus.to !== step || focus.workspace !== mini.context?.workspace ||
        (active !== focus.from && active !== document.body)) return;
    // Focus the safe action in confirmation, never Delete.
    const buttons = [...(clearActions.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    buttons.find(button => !button.disabled &&
      (step !== "confirm" || button.getAttribute("aria-describedby") === confirmNote))?.focus({ preventScroll: true });
  }, [choosing, confirm, confirmNote]);
  const setConfirm = (review?: HistoryClearReview) => {
    activeConfirm.current = review;
    paintConfirm(review);
  };
  useLayoutEffect(() => () => { activeConfirm.current = undefined; }, []);
  const deleting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [deleteProblem, setDeleteProblem] = useState(false);
  /** What the last range deletion did, with what Undo can put back (only entries the host never held). */
  type HistoryClearReceipt = { text: string; workspace: string | undefined; undo?: HistoryEntry[]; trail?: TrailTaken; closed?: ClosedBack };
  const [done, paintDone] = useState<HistoryClearReceipt>();
  const activeReceipt = useRef<HistoryClearReceipt>();
  const setDone = (receipt?: HistoryClearReceipt) => {
    activeReceipt.current = receipt;
    paintDone(receipt);
  };
  useLayoutEffect(() => () => { activeReceipt.current = undefined; }, []);
  const remove = async (rows?: readonly HistoryEntry[], said?: string) => {
    if (deleting.current) return;
    deleting.current = true;
    activeConfirm.current = undefined;
    setBusy(true);
    setDeleteProblem(false);
    setDone(undefined);
    try {
      const workspace = mini.context?.workspace;
      const cleared = await clearHistory(rows && isOneOf(rows));
      if (mini.context?.workspace !== workspace) return;
      setDeleteProblem(!cleared);
      // A refused history clear must not separately discard what Look again retained.
      if (!cleared) return;
      const mine = rows?.filter((h) => h.by === "you"), pages = rows && { pages: [...new Set(rows.map((h) => h.url))] };
      if (!mine) forgetWordsOf(); else if (mine.length) forgetWordsOf({ pages: mine });
      void forgetSaves(pages ?? {}).catch(() => {});
      void forgetTyped(pages ?? {}).catch(() => {});
      if (!mine) await snapshots().forgetAll();
      else if (mine.length) void snapshots().forgetPages(mine).catch(() => {});
      if (said) setDone({ text: said, workspace });
    }
    catch { setDeleteProblem(true); }
    finally { deleting.current = false; setBusy(false); setConfirm(); }
  };
  const review = (range: HistoryRange, e: MouseEvent) => {
    if (deleting.current || activeConfirm.current) return;
    const since = rangeStart(range);
    const host = hostHistory.value;
    // The page reads the host's newest 400: past that, the count is a floor (the deletion itself is not limited).
    const more = host.length >= 400 && (range === "all" || (host[0]?.visitedAt ?? 0) >= since);
    // Mini's own history is sealed: what it deletes cannot be put back. Undo comes only when nothing in the range was kept there.
    const { hereOnly, workspace } = where;
    const final = range === "all" || !!hostHistoryStatus.peek() || host.some((h) => h.visitedAt >= since && (!hereOnly || !h.workspace || h.workspace === workspace));
    handoffFocus(e, "confirm");
    setChoosing(false);
    setConfirm({ workspace: mini.context?.workspace, range, since, count: countSince(total, since), more, final,
      ...(where.offered ? { reach: hereOnly ? "here" as const : "everywhere" as const } : {}), left: hereOnly && countSince(where.unplaced, since) > 0 });
  };
  const removeRange = async (r: HistoryClearReview) => {
    const here = r.reach === "here", everything = r.range === "all";
    if (everything && !here) { await remove(); return; }
    if (deleting.current) return;
    deleting.current = true;
    activeConfirm.current = undefined;
    setBusy(true);
    setDeleteProblem(false);
    setDone(undefined);
    const gone = (here ? where.here : allHistory.value).filter((h) => h.visitedAt >= r.since && h.by === "you");
    try {
      const res = here ? await clearWorkspaceHistory(everything ? undefined : r.since) : await clearHistorySince(r.since);
      if (mini.context?.workspace !== r.workspace) return;
      setDeleteProblem(!res.ok);
      if (!res.ok) return;
      const stays = "left" in res && res.left ? ` ${UNPLACED_STAY}` : "";
      setDone({ text: rangeDone(r.range, r.reach) + stays, workspace: r.workspace, ...(!everything && res.host === 0 && res.removed.length ? { undo: res.removed, trail: res.trail, closed: res.closed } : {}) });
      // Look again: after a confirmed clear, a removed page's kept text goes with it.
      if (everything) void snapshots().forgetAll().catch(() => {});
      else if (gone.length) void snapshots().forgetPages(gone).catch(() => {});
      void forgetSaves(everything ? {} : { since: r.since }).catch(() => {});
      forgetWordsOf(everything ? undefined : { pages: gone, since: r.since });
      void forgetTyped(everything ? {} : { since: r.since }).catch(() => {});
    }
    catch { setDeleteProblem(true); }
    finally { deleting.current = false; setBusy(false); setConfirm(); }
  };
  const undo = async (receipt: HistoryClearReceipt, e: MouseEvent) => {
    if (deleting.current || activeReceipt.current !== receipt || !receipt.undo) return;
    if (mini.context?.workspace !== receipt.workspace) { setDone(undefined); return; }
    const from = e.currentTarget;
    deleting.current = true;
    setBusy(true);
    setRestoring(true);
    try {
      await restoreHistory(receipt.undo, receipt.workspace, receipt.trail, receipt.closed);
      if (activeReceipt.current === receipt && mini.context?.workspace === receipt.workspace && document.activeElement === from) {
        historyHeading.current?.focus({ preventScroll: true });
      }
      setDone(undefined);
    } catch {
      if (activeReceipt.current === receipt) setDone({ ...receipt, text: "Couldn’t put those pages back. You can try Undo again." });
    } finally { deleting.current = false; setBusy(false); setRestoring(false); }
  };
  const rangeHasItems = useMemo(() => {
    if (!choosing) return null;
    const out: Record<string, boolean> = {};
    for (const r of HISTORY_RANGES) out[r.value] = countSince(total, rangeStart(r.value)) > 0;
    return out;
  }, [choosing, total]);
  const reachSaid = where.hereOnly ? "this workspace" : where.offered ? "all workspaces" : project.on ? "all history" : "";
  const headRight = confirm
    ? <span style={{ display: "flex", gap: "var(--sp-15)", alignItems: "center" }}>
        <span id={confirmNote} class="muted">{rangeConfirm(confirm.range, confirm.count, confirm.more, project.on ? project.name : undefined, confirm.reach)}{confirm.final ? " This can’t be undone." : ""}{confirm.left ? ` ${UNPLACED_STAY}` : ""}</span>
        <Button size="sm" kind="danger" disabled={busy}
          onClick={() => { if (activeConfirm.current === confirm && confirm.workspace === mini.context?.workspace) void removeRange(confirm); }}>Delete</Button>
        <Button size="sm" describedBy={confirmNote} disabled={busy} onClick={(e) => {
          if (activeConfirm.current === confirm) { handoffFocus(e, "clear"); setConfirm(); }
        }}>Cancel</Button>
      </span>
    : choosing
      ? <fieldset aria-label="Delete history from" style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-15)", alignItems: "center", border: 0, margin: 0, padding: 0 }}>
          <span class="muted">{`Delete from${reachSaid && ` ${reachSaid}`}${project.on ? `, not only ${project.name}` : ""}:`}</span>
          {HISTORY_RANGES.map((r) => <Button key={r.value} size="sm" disabled={busy || !rangeHasItems?.[r.value]} onClick={(e) => review(r.value, e)}>{r.label}</Button>)}
          <Button size="sm" kind="ghost" onClick={(e) => { handoffFocus(e, "clear"); setChoosing(false); }}>Cancel</Button>
        </fieldset>
      : <Button size="sm" icon="trash" onClick={(e) => {
          if (!deleting.current && !activeConfirm.current) {
            handoffFocus(e, "range");
            setDone(undefined);
            setChoosing(true);
          }
        }} disabled={busy || !total.length}>Clear history</Button>;
  // The host keeps who opened each page (and for the agent, which run): read it again whenever the page is opened.
  const scope = hostHistoryReadScope(mini.context);
  const hostRead = hostHistoryStatus.value;
  const status = hostRead?.scope === scope ? hostRead.kind : undefined;
  useLayoutEffect(() => {
    let current = hostHistoryReadScope(mini.context);
    void loadHostHistory();
    return mini.on?.("context", () => {
      const next = hostHistoryReadScope(mini.context);
      if (next === current) return;
      current = next;
      void loadHostHistory();
    });
  }, []);
  const historyHeading = useRef<HTMLSpanElement>(null);
  const retryHistory = (e: MouseEvent) => {
    const failed = hostHistoryStatus.peek();
    if (failed?.kind === "unavailable" && failed.scope === scope && hostHistoryReadScope(mini.context) === scope) {
      // Loading removes Retry. Move keyboard focus only if that control is still focused.
      if (e.currentTarget === document.activeElement) historyHeading.current?.focus({ preventScroll: true });
      void loadHostHistory();
    }
  };
  // Drawn a part at a time. One more than the part is looked for, so the list knows whether older pages are left.
  // Words are kept without the project a page was opened from, so they are left out while the list shows one project.
  const byWords = pageWordsOn.value && !!onOpenWords && !viewer?.private && !viewer?.agent && by !== "agent" && !project.on;
  const firstPart = byWords && q.trim() ? VISITS_BESIDE_WORDS : HISTORY_PAGE_STEP;
  const [limit, setLimit] = useState(HISTORY_PAGE_STEP);
  const days = useMemo(() => historyDays(visits), [visits]);
  // A day whose last page was removed is no longer in the list: every day shows again.
  const day = days.find((d) => String(d.day) === pickedDay);
  useLayoutEffect(() => { setLimit(firstPart); }, [q, by, site, day?.day, project.on, where.hereOnly, firstPart]);
  // Labs, What links to this page: a visit is also found by the title of a note or task that links to its page.
  const named = useLinkedByName(viewer, q);
  const matching = useMemo(() => searchHistory(site ? visits.filter((h) => historySite(h.url) === site) : visits, q, limit + 1, by === "all" ? undefined : by,
    day && { since: day.day, until: day.end }, named ?? undefined), [visits, q, by, limit, site, day, named]);
  const older = matching.length > limit;
  const rows = useMemo(() => older ? matching.slice(0, limit) : matching, [matching, older, limit]);
  const olderFocus = useRef<{ trigger: HTMLButtonElement; at: number }>();
  const { drawn, rest } = useDrawnRows(rows.length, `${by}\u0001${q}\u0001${site}\u0001${day?.day ?? ""}\u0001${project.on}\u0001${where.hereOnly}`, olderFocus.current ? olderFocus.current.at + 1 : 0);
  const groups = useMemo(() => groupByDay(rows.slice(0, drawn)), [rows, drawn]);
  const words = useMemo(() => q.toLowerCase().split(/\s+/).filter(Boolean), [q]);
  const links = useRowLinks(viewer, rows, named, words);
  const narrowed = !!words.length || by !== "all" || !!site || !!day;
  // Nothing on the page: there is nothing to filter by who opened it.
  const nothing = !total.length && !closedGroups?.length && !narrowed;
  // Look again: one local read per page shown, afresh each time the page is shown.
  const lookOn = lookAgainOn.value && !!onOpenAtChange;
  // A click and Enter in the search open a row the same way: in the row's own profile, at the change when Look again says so.
  const openRow = (h: HistoryEntry, ch: ReturnType<typeof historyChangeFor> | undefined, e: { altKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
    const profile = h.by === "you" ? h.profile : undefined;
    if (onOpenAtChange && historyOpensAtChange(ch, { alt: e.altKey, meta: e.metaKey, shift: e.shiftKey })) { resetHistoryChanges(); onOpenAtChange(h.url, profile); }
    else onOpen(h.url, profile);
  };
  // How many pages say it, once looked up, and the way to open the first of them.
  const [said, setSaid] = useState<{ n: number | null; open?: () => void }>({ n: null });
  const wordsShown = byWords && q.trim() ? said.n ?? 0 : 0;
  const list = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLDivElement>(null);
  usePageSearchKeys(searchBox, q, () => setQ(""));
  const slowDelete = useDelayed(busy && !restoring);
  // A removed page fades and the others close up; You, Agent or All is another list, and so is one with older pages added. The lines that come and go above push it.
  useListMotion(list, rows.map(historyRenderKey), { ready: status !== "loading", view: `${by}\u0001${q}\u0001${limit}\u0001${site}\u0001${day?.day ?? ""}\u0001${project.on}\u0001${where.hereOnly}`, layout: [slowDelete, restoring, done?.text ?? "", deleteProblem].join() });
  const pageBox = useRef<HTMLDivElement>(null);
  useMakesRoom(pageBox, clearingData ? "open" : "", ":scope > .clear-data");
  useStepSettle(confirm ? "confirm" : choosing ? "range" : "clear", () => clearActions.current?.children);
  // A removed row takes its own button with it: focus goes to the row now in its place, and to the search after the last one.
  const removedAt = useRef<number>();
  const removeRow = (from: EventTarget | null | undefined, h: HistoryEntry) => {
    const row = from instanceof Element ? from.closest<HTMLElement>(".hist-row") : null;
    removedAt.current = row ? [...(list.current?.querySelectorAll<HTMLElement>(".hist-row") ?? [])].indexOf(row) : undefined;
    void remove([h]);
  };
  // A page's own menu (right-click or its More button), as on Bookmarks. It opens a page in the profile it was visited in, as a click does.
  const rowMenu = useRowMenu();
  const menuRow = rowMenu.at ? rows.find((h) => historyRenderKey(h) === rowMenu.at?.id) : undefined;
  // "More from this site" starts from that site alone, over every day: the search and the day it was found with are done.
  // The keyboard goes to the chip that names the site, which is also the way back.
  const siteChip = useRef<HTMLSpanElement>(null);
  const toChip = useRef(false);
  const showSite = (host: string) => { toChip.current = true; setQ(""); setBy("all"); setDay(""); setSite(host); };
  useLayoutEffect(() => {
    if (!toChip.current) return;
    toChip.current = false;
    siteChip.current?.querySelector("button")?.focus({ preventScroll: true });
    siteChip.current?.scrollIntoView?.({ block: "nearest" });
  }, [site]);
  const toSearch = () => searchBox.current?.querySelector("input")?.focus();
  useLayoutEffect(() => {
    const at = removedAt.current;
    if (busy || at === undefined) return;
    removedAt.current = undefined;
    if (!focusFell()) return;
    const left = list.current?.querySelectorAll<HTMLElement>('.hist-row > .row-acts button[aria-label^="Remove "]') ?? [];
    (left[Math.min(at, left.length - 1)] ?? searchBox.current?.querySelector("input"))?.focus({ preventScroll: true });
  }, [busy, rows]);
  const rowLinks = () => Array.from(list.current?.querySelectorAll<HTMLButtonElement>(".hist-row .lnk") ?? []);
  // "Show older pages" gives its focus to the first page it brings in, so the keyboard goes on from there.
  useLayoutEffect(() => {
    const from = olderFocus.current;
    olderFocus.current = undefined;
    if (!from || (document.activeElement !== from.trigger && document.activeElement !== document.body)) return;
    rowLinks()[from.at]?.focus();
  }, [limit]);
  const showOlder = (e: MouseEvent) => {
    const trigger = e.currentTarget;
    if (trigger instanceof HTMLButtonElement && document.activeElement === trigger) olderFocus.current = { trigger, at: rows.length };
    setLimit((n) => n + HISTORY_PAGE_STEP);
  };
  // Enter opens the top match; plain Down and Up walk the rows. Modified arrows still edit the search text.
  const searchKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || choosing || activeConfirm.current) return;
    if (e.key === "Enter") {
      if (e.repeat) { e.preventDefault(); return; }
      const top = groups[0]?.entries[0];
      if (!q.trim()) return;
      // No visit is named so: the first page that says it.
      if (!top) { if (wordsShown && said.open) { e.preventDefault(); said.open(); } return; }
      e.preventDefault();
      openRow(top, lookOn ? historyChangeFor(top, viewer) : undefined, e);
    } else if (e.key === "ArrowDown" && !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      const first = rowLinks()[0];
      if (first) { e.preventDefault(); first.focus(); }
    }
  };
  const latestSearchKey = useRef(searchKey);
  latestSearchKey.current = searchKey;
  // The kit Field takes no key handler, so the search box listens on its wrapper.
  useEffect(() => {
    const box = searchBox.current;
    if (!box) return;
    const listen = (e: KeyboardEvent) => latestSearchKey.current(e);
    box.addEventListener("keydown", listen);
    return () => box.removeEventListener("keydown", listen);
  }, []);
  const rowKey = (e: KeyboardEvent) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.defaultPrevented || e.isComposing || e.keyCode === 229 ||
        e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || choosing || activeConfirm.current) return;
    const links = rowLinks();
    const at = links.indexOf(e.target as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    if (e.key === "ArrowDown") links[at + 1]?.focus();
    else if (at > 0) links[at - 1].focus();
    else searchBox.current?.querySelector("input")?.focus();
  };
  useEffect(() => { resetHistoryChanges(); }, []);
  useEffect(() => { if (lookOn) void lookUpHistoryChanges(rows, viewer); }, [rows, lookOn, viewer?.private, viewer?.agent]);
  // A search, a site or a day narrows the list: what it found can go in one step, older pages it does not show yet included.
  const view = `${by}\u0001${q}\u0001${site}\u0001${day?.day ?? ""}\u0001${project.on}\u0001${where.hereOnly}`;
  const [asked, setAsked] = useState<{ view: string; rows: HistoryEntry[] }>();
  const asking = asked?.view === view ? asked.rows : undefined;
  const foundActs = useRef<HTMLSpanElement>(null);
  const askFound = () => setAsked({ view, rows: searchHistory(site ? visits.filter((h) => historySite(h.url) === site) : visits, q, Number.POSITIVE_INFINITY, by === "all" ? undefined : by,
    day && { since: day.day, until: day.end }, named ?? undefined) });
  const removeFound = (gone: readonly HistoryEntry[]) => {
    removedAt.current = 0;
    setAsked(undefined);
    void remove(gone, `Removed ${gone.length.toLocaleString()} ${gone.length === 1 ? "page" : "pages"} from history.`);
  };
  // The question takes the place of its button, and the other way round: the keyboard goes along, to Cancel and never to Remove.
  useLayoutEffect(() => { if (removedAt.current === undefined && focusFell()) foundActs.current?.querySelector<HTMLButtonElement>("button:last-of-type")?.focus({ preventScroll: true }); }, [asked]);
  // How many pages a search found, said once the typing pauses.
  const [foundSaid, setFoundSaid] = useState("");
  const found = q.trim() && status !== "loading" ? rows.length + wordsShown : null;
  useEffect(() => {
    if (found === null) return;
    const t = setTimeout(() => setFoundSaid(older ? `More than ${found} matching pages` : found === 0 ? "No matching pages" : found === 1 ? "1 matching page" : `${found} matching pages`), 600);
    return () => clearTimeout(t);
  }, [found, older, q]);
  const now = Date.now();
  const time = (t: number) => HIST_TIME_FMT.format(t);
  return (
    <div class="int"><div class="int-in" ref={pageBox}>
      <PageHead icon="history" title={<span ref={historyHeading} tabIndex={-1}>History</span>} sub={status || !total.length ? undefined : `${total.length.toLocaleString()} ${total.length === 1 ? "page" : "pages"}`}
        right={<div class="head-acts">
          <div ref={clearActions} style={{ display: "contents" }}>{headRight}</div>
          {/* PAR10: cookies, cached files and site data, by time and site; a private or Agent tab offers none of it. */}
          {!viewer?.private && !viewer?.agent && !confirm && !choosing &&
            <Button size="sm" kind="ghost" expanded={clearingData} onClick={() => setClearingData((open) => !open)}>Clear cookies and site data</Button>}
        </div>} />
      {clearingData && <ClearDataPanel onClose={() => setClearingData(false)} />}
      <LookAgainForget />
      {/* Said at once, drawn once it takes a moment: a line that came and went would push the list down and up again. */}
      {busy && !restoring && <p role="status" class={slowDelete ? undefined : "sr-only"}>Deleting history…</p>}
      <Told words={done && (!busy || restoring) ? [restoring ? "Restoring history…" : done.text] : []} />
      {done && (!busy || restoring) && <p class="said">
        <span>{restoring ? "Restoring history…" : done.text}</span>
        {done.undo && <Button size="sm" kind="ghost" busy={restoring} onClick={(e) => void undo(done, e)}>Undo</Button>}
      </p>}
      {deleteProblem && <p role="alert">Browser couldn’t confirm the deletion. Reopen History to check what remains before retrying.</p>}
      {status === "loading" && <p role="status">Loading saved history…</p>}
      {status === "unavailable" && <div>
        <p role="alert">Browser couldn’t load Mini’s saved history.</p>
        <Button size="sm" onClick={retryHistory}>Retry history</Button>
      </div>}
      <HistoryWhereRow where={where} />
      <div class="hist-tools">
        <div ref={searchBox} data-page-search="" class="hist-search"><Field icon="search" value={q} onInput={setQ} placeholder={byWords ? "Search history and words in pages" : "Search history"} trailing={slashHint(q)} /></div>
        {(days.length > 1 || day) && <div class="hist-day"><Select ariaLabel="Day" value={day ? String(day.day) : ""} onChange={setDay} options={[{ value: "", label: "Any day" }, ...days.map((d) => ({ value: String(d.day), label: d.label }))]} /></div>}
        {!nothing && (agentOpened || by !== "all") && <Segmented kind="choice" label="Who opened it" value={by} onChange={setBy} items={[{ value: "all", label: "All" }, { value: "you", label: "You" }, { value: "agent", label: "Agent" }]} />}
        {narrowed && rows.length > 0 && !wordsShown && <span class="hist-found num" role="status">{older ? `First ${rows.length.toLocaleString()} shown` : `${rows.length.toLocaleString()} found`}</span>}
        {narrowed && rows.length > 1 && !wordsShown && !status && !choosing && !confirm && <span ref={foundActs} class="hist-found-acts">
          {asking
            ? <><span class="muted" role="status">{`Remove ${asking.length.toLocaleString()} ${asking.length === 1 ? "page" : "pages"}? This can’t be undone.`}</span>
              <Button size="sm" kind="danger" disabled={busy} onClick={() => removeFound(asking)}>Remove</Button>
              <Button size="sm" onClick={() => setAsked(undefined)}>Cancel</Button></>
            : <Button size="sm" kind="ghost" icon="trash" disabled={busy} onClick={askFound}>Remove these pages</Button>}
        </span>}
        {site && <span ref={siteChip} class="hist-site"><Button size="sm" label={`Only ${site}. Show every site`} onClick={() => { setSite(""); toSearch(); }}><span class="hist-site-n">{site}</span><Icon name="x" size={12} /></Button></span>}
      </div>
      {byWords && !q.trim() && !nothing && <LazyPageWordsKept />}
      {!rows.length && !status && !wordsShown && !(byWords && q.trim() && said.n === null) && <Empty icon="history" title={narrowed ? "No matching pages" : project.on ? project.emptyTitle : "No history yet"} sub={project.on ? project.emptySub(narrowed) : where.hereOnly ? (narrowed ? "Only this workspace was looked through." : "Pages you visit in this workspace are listed here. Private tabs never appear.") : q ? "Try fewer words." : site || day ? "Nothing here fits everything you chose." : "Pages you visit are listed here. Private tabs never appear."}
        action={project.on ? <Button size="sm" onClick={() => { project.showAll(); toSearch(); }}>{`${narrowed ? "Look in" : "Show"} ${!where.offered ? "everything" : where.every ? "all workspaces" : "this workspace"}`}</Button> : where.hereOnly ? <Button size="sm" onClick={() => { setEveryWorkspace(true); toSearch(); }}>{narrowed ? "Look in all workspaces" : "Show all workspaces"}</Button> : narrowed ? <Button size="sm" onClick={() => { setQ(""); setBy("all"); setSite(""); setDay(""); toSearch(); }}>Show all history</Button> : undefined} />}
      {onReopenGroup && !viewer?.private && !viewer?.agent && !narrowed && !project.on && !choosing && !confirm &&
        <ClosedGroupsList groups={closedGroups ?? []} onReopen={onReopenGroup} />}
      {menuRow && <PageRowMenu menu={rowMenu} label="Page actions" url={menuRow.url}
        ways={{ background: onOpenBackground && ((u) => onOpenBackground(u, menuRow.by === "you" ? menuRow.profile : undefined)) }}>
        {!findBookmark(bookmarks.value, menuRow.url) && <MenuItem icon="bookmark" onClick={rowMenu.pick(() => bookmarkPage({ url: menuRow.url, title: menuRow.title, private: viewer?.private }))}>Add to bookmarks</MenuItem>}
        {links.menuItem(menuRow, rowMenu)}
        {historySite(menuRow.url) && historySite(menuRow.url) !== site && <MenuItem icon="history" onClick={rowMenu.pick(() => showSite(historySite(menuRow.url)))}>More from this site</MenuItem>}
        <MenuSep />
        <MenuItem icon="trash" disabled={busy} onClick={rowMenu.pick(() => removeRow(rowMenu.at?.opener, menuRow))}>Remove from history</MenuItem>
      </PageRowMenu>}
      {links.panel}
      <div ref={list}>
      {groups.map((g) => (
        <section key={g.day} aria-label={g.label}>
          <h2 class="start-sec" data-flip-key={`day:${g.day}`}>{g.label}</h2>
          <ul class="hist-rows" aria-label={g.label}>
          {g.entries.map((h) => { const ch = lookOn ? historyChangeFor(h, viewer) : undefined; return (
            <li key={historyRenderKey(h)} data-flip-key={historyRenderKey(h)}>
            <div class="hist-row">
              <span class="time num">{time(h.visitedAt)}</span>
              <SiteTile url={h.url} title={h.title} />
              <button type="button" class="lnk" onKeyDown={rowKey} {...middleOpens(onOpenBackground && ((u) => onOpenBackground(u, h.by === "you" ? h.profile : undefined)), h.url)} onClick={(e) => { if (!previewClick(e, h.url, (h.by === "you" ? h.profile : undefined) ?? null)) openRow(h, ch, e); }} onContextMenu={(e) => rowMenu.atPointer(historyRenderKey(h), e)} title={historyRowTitle(h.url, ch, now)}><span class="ti" dir="auto"><Found text={h.title || hostOf(h.url)} words={words} /></span><span class="ho"><Found text={placeOf(h.url, h.title)} words={words} /></span>{links.note(h)}{ch && <Chip class="hist-changes" size="sm" icon="eye">{historyChipText(ch, now)}</Chip>}</button>
              {h.profile && h.by === "you" && <Pill><span class="hist-by" title="Visited in this project profile; opens there again">{labelOf(identityOf({ private: false, agent: false, profile: h.profile }), profiles.value).label}</span></Pill>}
              {h.by === "agent" && <Pill kind="agent"><span class="hist-by" title={h.runName ? `Opened by the agent: ${h.runName}` : "Opened by the agent"}>{agentMarker(h)}</span></Pill>}
              {where.offered && h.workspace && h.workspace !== where.workspace && <span class="hist-where">{placeWords(h, where.workspace, workspaceNames.value)}</span>}
              {lookOn && <LookAgainRowForget row={h} rowKey={h.id ?? h.url + h.visitedAt} viewer={viewer} title={h.title || hostOf(h.url)} disabled={busy} />}
              <span class="row-acts">
                <IconButton icon="more" label={`More for ${h.title || h.url}`} size={13} haspopup="menu" expanded={rowMenu.at?.id === historyRenderKey(h)} onClick={(e) => rowMenu.below(historyRenderKey(h), e)} />
                <IconButton icon="x" label={`Remove ${h.title || h.url} from history`} size={13} disabled={busy} onClick={(e) => removeRow(e.currentTarget, h)} />
              </span>
            </div>
            {lookOn && <LookAgainRowAsk row={h} rowKey={h.id ?? h.url + h.visitedAt} viewer={viewer} />}
            </li>
          ); })}
          </ul>
        </section>
      ))}
      {rest}
      {older && <div style={{ display: "flex", justifyContent: "center" }}><Button size="sm" kind="ghost" onClick={showOlder}>Show older pages</Button></div>}
      {byWords && q.trim() && onOpenWords && <LazyPageWordsResults asked={{ q, site: site || undefined, since: day?.day, until: day?.end }} onOpen={onOpenWords} onOpenBackground={onOpenBackground}
        onFound={(n, open) => setSaid({ n, open })} onKey={rowKey} />}
      </div>
      {/* Said once, where this workspace's own list ends. A search or a project is about what shows, not about these. */}
      {where.hereOnly && !project.on && !narrowed && !older && !status && where.unplaced.length > 0 && <p class="said">{unplacedLine(where.unplaced)}</p>}
      <div class="sr-only" role="status">{foundSaid}</div>
    </div></div>
  );
}

/** The "/" drawn in an empty search, as on Extensions and Downloads: the key that goes to it. */
const slashHint = (value: string) => value ? undefined : <span class="lff-key" aria-hidden="true">/</span>;
/** How many visits History draws at first, and how many more each "Show older pages" brings in. */
const HISTORY_PAGE_STEP = 400;
// The clock the person's own language uses, as the rest of Mini writes times.
const HIST_TIME_FMT = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

// Lowercasing can make Greek sigma depend on its position in the surrounding word.
export const bookmarkSearchText = (value: string) => value.toLowerCase().replaceAll("ς", "σ").normalize("NFC");
const BOOKMARKS_PAGE_STEP = 200;

/** Asks before "Open all" opens a big folder; only the first OPEN_ALL_CAP go, so the page never floods with tabs. */
function OpenAllDialog({ name, total, asGroup, onOpen, onClose }: { name: string; total: number; asGroup?: boolean; onOpen(): void; onClose(): void }) {
  useEffect(() => occlude("bookmark-open-all"), []);
  return (
    <Dialog title={`Open ${OPEN_ALL_CAP} of ${total} bookmarks${asGroup ? " as a group" : ""}?`} sub={`The first ${OPEN_ALL_CAP} in “${name}” open in the background, ${asGroup ? "at the end of your tabs" : "beside this tab"}.`} width={400} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={onOpen}>{`Open ${OPEN_ALL_CAP}`}</Button></>} />
  );
}

/** Says the newest of the receipts on the page, once. */
function Told({ words }: { words: readonly string[] }) {
  const before = useRef<readonly string[]>([]), say = useRef("");
  const fresh = words.find((w) => !before.current.includes(w));
  if (fresh !== undefined || !words.length) say.current = fresh ?? "";
  before.current = words;
  return <div class="sr-only" role="status">{say.current}</div>;
}

/** What deleting a folder did: its bookmarks are kept, and this says where they are now. */
export function folderGoneText(name: string, count: number): string {
  const gone = `Deleted the folder “${name}”.`;
  if (!count) return gone;
  return `${gone} ${count === 1 ? "Its bookmark is" : `Its ${count.toLocaleString()} bookmarks are`} in Unfiled now.`;
}

/**
 * The Bookmarks page. `viewer` is the tab it is shown in: with Look again on, a bookmark whose page holds changes not looked at
 * yet in that tab's profile wears the count, and a plain click opens it at the change in a new tab (`onOpenAtChange`); Option-click
 * opens it as it is now. A private or Agent tab shows no counts.
 */
export function BookmarksPage({ onOpen, onOpenAtChange, onOpenBackground, onOpenBeside, onOpenGroup, onEdit, viewer }: { onOpen(url: string): void; /** Open a bookmark's sheet: its name, address and folder. */ onEdit?(bookmark: Bookmark): void; onOpenAtChange?(url: string): void; onOpenBackground?(url: string, after?: string): Promise<string>; onOpenBeside?(url: string): void; onOpenGroup?(name: string, urls: string[]): Promise<{ opened: number; name: string }>; viewer?: ListViewer }) {
  const [selectedFolder, setFolder] = useState("all");
  useEffect(() => { void loadBookmarkOrder(); }, []);
  const order = shownBookmarkOrder.value;
  const [openAllAsk, setOpenAllAsk] = useState<{ id: string; name: string; urls: string[]; asGroup?: true } | null>(null);
  const [groupOpened, setGroupOpened] = useState("");
  const [openProblem, setOpenProblem] = useState("");
  const openingAll = useRef(false);
  const bulkOpenVisit = useRef<symbol>();
  const bulkOpenScope = () => {
    const { account, org, workspace, project } = mini.context ?? {};
    return JSON.stringify([account, org, workspace, project]);
  };
  useLayoutEffect(() => {
    let scope = bulkOpenScope();
    bulkOpenVisit.current = Symbol();
    const off = mini.on("context", () => {
      const next = bulkOpenScope();
      if (next !== scope) { scope = next; bulkOpenVisit.current = Symbol(); }
    });
    return () => { bulkOpenVisit.current = undefined; off(); };
  }, [viewer?.id, viewer?.openedAt, viewer?.profile]);
  const [opening, setOpening] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(BOOKMARKS_PAGE_STEP);
  const [name, paintName] = useState("");
  const folderDraft = useRef({ name: "" });
  const folderComposing = useRef(false);
  const setName = (next: string) => {
    // Some input methods emit the same final value again after compositionend.
    if (folderDraft.current.name === next) return;
    folderDraft.current = { name: next };
    paintName(next);
  };
  const [creating, setCreating] = useState(false);
  const [folderProblem, setFolderProblem] = useState("");
  const [deletingFolder, setDeletingFolder] = useState(false);
  const folderWrite = useRef(false);
  const removalFlights = useRef(new Set<string>());
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  // BRW-17: search, and rename in place (a bookmark or a folder) with an Undo that stands until the next change.
  const [search, setSearch] = useState("");
  const searchBox = useRef<HTMLDivElement>(null);
  usePageSearchKeys(searchBox, search, () => setSearch(""));
  type Renamed = { kind: "bookmark" | "folder"; id: string; from: string; to: string };
  type RenameDraft = Omit<Renamed, "to"> & { opener: HTMLButtonElement; scope: string; tabId?: string };
  const [renaming, paintRename] = useState<RenameDraft | null>(null);
  const renameDraft = useRef<RenameDraft | null>(null);
  const renameScope = () => {
    const { account, workspace, project } = mini.context ?? {};
    return JSON.stringify([account, workspace, project]);
  };
  const setRenaming = (draft: RenameDraft | null) => {
    renameDraft.current = draft;
    paintRename(draft);
  };
  const currentRename = (draft: RenameDraft) => renameDraft.current === draft && draft.opener.isConnected
    && draft.scope === renameScope() && draft.tabId === viewer?.id;
  useLayoutEffect(() => {
    if (renameDraft.current && !currentRename(renameDraft.current)) setRenaming(null);
    return mini.on("context", () => {
      if (renameDraft.current && !currentRename(renameDraft.current)) setRenaming(null);
    });
  }, [viewer?.id]);
  useLayoutEffect(() => () => { renameDraft.current = null; }, []);
  const [renamed, setRenamed] = useState<Renamed | null>(null);
  // The last bookmark removed, kept with its place in the list so Undo puts it back there. It stands until the next change, and
  // not into another workspace's list.
  type Removed = { item: Bookmark; index: number; workspace: string | undefined };
  const [removed, setRemoved] = useState<Removed | null>(null);
  // The last folder deleted, kept with its place and the bookmarks that were in it, so Undo puts all of it back.
  type FolderGone = FolderReceipt & { workspace: string | undefined };
  const [folderGone, setFolderGone] = useState<FolderGone | null>(null);
  // The last bookmark filed from its row: in a folder's own list the row goes, so this says where, and Undo files it back.
  type Moved = { item: Bookmark; from: string | null; /** Absent: Unfiled. */ toName?: string; workspace: string | undefined };
  const [moved, setMoved] = useState<Moved | null>(null);
  // Several bookmarks changed together: what they were, so one Undo takes all of it back.
  type Several = { text: string; workspace: string | undefined } & ({ taken: TakenBookmark[] } | { filed: FiledBookmark[]; to: string | null });
  const [several, setSeveral] = useState<Several | null>(null);
  useEffect(() => mini.on("context", () => {
    setRemoved((r) => (r && r.workspace !== mini.context?.workspace ? null : r));
    setFolderGone((r) => (r && r.workspace !== mini.context?.workspace ? null : r));
    setMoved((r) => (r && r.workspace !== mini.context?.workspace ? null : r));
    setSeveral((r) => (r && r.workspace !== mini.context?.workspace ? null : r));
  }), []);
  /** One Undo at a time: each change takes the place of the one before it. */
  const clearReceipts = () => { setRenamed(null); setRemoved(null); setFolderGone(null); setMoved(null); setSeveral(null); };
  // A bookmark's own menu (right-click or its More button): Open in new tab, Open beside this tab, Copy address, Edit.
  const rowMenu = useRowMenu();
  const openBackground = onOpenBackground && ((url: string) => { void onOpenBackground(url).catch(() => setOpenProblem("Could not open that bookmark in the background.")); });
  const ways: OpenWays = { background: openBackground, beside: onOpenBeside };
  const b = bookmarks.value;
  // Labs, Projects: only the bookmarks of the project the person is in. Folders keep their whole counts, as they do in a search,
  // and what is ticked, moved or removed is only ever what shows.
  const project = useProjectOnly(b.items, pageOf);
  const menuRow = rowMenu.at ? b.items.find((item) => item.id === rowMenu.at?.id) : undefined;
  const read = bookmarksRead.value;
  // Mini tells every Browser view to read the list again after a change, this one too. Right after the person's own change that
  // read has nothing new to say: the list stays as it is, with its counts, unless the read takes long enough to be worth a word.
  const savedAt = useRef(Number.NEGATIVE_INFINITY);
  const save: typeof mutateBookmarks = (change) => { savedAt.current = performance.now(); return mutateBookmarks(change); };
  const readingLong = useDelayed(read?.kind === "loading");
  const ownRead = read?.kind === "loading" && !readingLong && performance.now() - savedAt.current < ACTED_MS;
  const readStatus = !ownRead && read?.workspace === mini.context?.workspace ? read?.kind : undefined;
  const showCounts = !readStatus;
  const bookmarksHeading = useRef<HTMLSpanElement>(null);
  const retryBookmarks = (e: MouseEvent) => {
    if (read?.kind === "unavailable" && bookmarksRead.peek() === read && mini.context?.workspace === read.workspace) {
      // Loading replaces Retry, so give its keyboard focus to the heading that remains.
      if (e.currentTarget === document.activeElement) bookmarksHeading.current?.focus({ preventScroll: true });
      void loadBookmarks().catch(() => {});
    }
  };
  const folder = selectedFolder === "none" || b.folders.some(f => f.id === selectedFolder) ? selectedFolder : "all";
  useEffect(() => { setVisibleLimit(BOOKMARKS_PAGE_STEP); }, [folder, search, order]);
  useEffect(() => { setOpenAllAsk(null); setOpenProblem(""); setGroupOpened(""); }, [folder, search]);
  // Open all: each page opens in the background right after the one before it, so the folder keeps its order. Mini's live-tab
  // limit keeps the extra background pages asleep until they are visited, so nothing here loads them all at once.
  const openAll = async (urls: string[], from = "this folder") => {
    const open = onOpenBackground, visit = bulkOpenVisit.current, scope = bulkOpenScope();
    const current = () => visit !== undefined && bulkOpenVisit.current === visit && bulkOpenScope() === scope;
    if (!open || openingAll.current || !current()) return;
    openingAll.current = true;
    setOpening(true);
    setOpenAllAsk(null);
    setOpenProblem("");
    setGroupOpened("");
    try {
      let after: string | undefined, opened = 0;
      for (const url of urls.slice(0, OPEN_ALL_CAP)) {
        // An already-issued open may finish, but this visit owns only the remaining opens.
        if (!current()) break;
        after = await open(url, after);
        opened++;
      }
      return current() ? opened : 0;
    } catch {
      if (current()) setOpenProblem(`Couldn’t open every bookmark in ${from}. Check which tabs opened, then try again.`);
    } finally {
      openingAll.current = false;
      if (bulkOpenVisit.current !== undefined) setOpening(false);
    }
  };
  // Open as a group: the folder's pages become one new tab group in one write, so the folder keeps its order and nothing
  // lands half-grouped. It shares Open all's guards: one open at a time, and nothing once this visit has ended.
  const openGroup = async (name: string, urls: string[]) => {
    const open = onOpenGroup, visit = bulkOpenVisit.current, scope = bulkOpenScope();
    const current = () => visit !== undefined && bulkOpenVisit.current === visit && bulkOpenScope() === scope;
    if (!open || openingAll.current || !current()) return;
    openingAll.current = true;
    setOpening(true);
    setOpenAllAsk(null);
    setOpenProblem("");
    setGroupOpened("");
    try {
      const done = await open(name, urls.slice(0, OPEN_ALL_CAP));
      if (!current()) return;
      if (done.opened > 0) setGroupOpened(`Opened ${done.opened} tabs as a group “${done.name}”.`);
      else setOpenProblem("Nothing opened. Those pages can’t be opened as a group.");
    } catch {
      if (current()) setOpenProblem("Could not open this folder as a group. Check your tabs, then try again.");
    } finally {
      openingAll.current = false;
      if (bulkOpenVisit.current !== undefined) setOpening(false);
    }
  };
  const confirmOpenAll = () => {
    if (!openAllAsk) return;
    // The saved list may refresh while the confirmation is open, even before this pane repaints.
    const current = bookmarks.peek();
    const reviewed = current.folders.find(f => f.id === openAllAsk.id);
    const urls = reviewed ? folderUrls(current, reviewed.id) : [];
    if (reviewed?.name !== openAllAsk.name || urls.length !== openAllAsk.urls.length ||
        urls.slice(0, OPEN_ALL_CAP).some((url, index) => url !== openAllAsk.urls[index])) {
      setOpenAllAsk(null);
      setOpenProblem(`This folder changed. Review ${openAllAsk.asGroup ? "Open as a group" : "Open all"} again before opening tabs.`);
      return;
    }
    void (openAllAsk.asGroup ? openGroup(reviewed.name, urls) : openAll(urls));
  };
  const folderRecord = folder !== "all" && folder !== "none" ? b.folders.find(f => f.id === folder) : undefined;
  const openAllUrls = folderRecord && !search.trim() && !project.on && onOpenBackground ? folderUrls(b, folderRecord.id) : [];
  const groupUrls = folderRecord && !search.trim() && !project.on && onOpenGroup ? folderUrls(b, folderRecord.id) : [];
  const words = useMemo(() => bookmarkSearchText(search).split(/\s+/).filter(Boolean), [search]);
  // Labs, What links to this page: a bookmark is also found by the title of a note or task that links to its page.
  const named = useLinkedByName(viewer, search);
  // Sorting is display only and follows the filter, so search, folders and Show more all page through the chosen order. It
  // re-runs only when the choice or the saved list changes; a rename draft is not in the list, so its row never jumps mid-edit.
  const items = useMemo(() => sortBookmarks(project.list.filter((x) => {
    if (folder !== "all" && (folder === "none" ? x.folder : x.folder !== folder)) return false;
    if (!words.length) return true;
    const title = bookmarkSearchText(x.title), url = bookmarkSearchText(x.url);
    return words.every(w => title.includes(w) || url.includes(w)) || !!named?.(x);
  }), order), [project.list, folder, words, order, named]);
  const shownItems = useMemo(() => items.length > visibleLimit ? items.slice(0, visibleLimit) : items, [items, visibleLimit]);
  const links = useRowLinks(viewer, shownItems, named, words);
  // The inline field owns the exact draft and an in-flight write. Filters can hide the bookmark, not unmount its editor.
  const editingBookmark = renaming?.kind === "bookmark" && currentRename(renaming)
    ? b.items.find((item) => item.id === renaming.id)
    : undefined;
  const retainedDraft = editingBookmark && !shownItems.some((item) => item.id === editingBookmark.id) ? editingBookmark : undefined;
  const revealFocus = useRef<{ trigger: HTMLButtonElement; id: string }>();
  const broughtBack = useRef<string>();
  // Drawn wherever they are in the list: the name being written, and the row that takes the keyboard after this draw.
  const needed = [editingBookmark?.id, revealFocus.current?.id, broughtBack.current].filter((id) => id !== undefined);
  const { drawn, rest } = useDrawnRows(shownItems.length, [folder, search, order, project.on].join("\u0001"),
    needed.length ? shownItems.reduce((last, item, i) => (needed.includes(item.id) ? i + 1 : last), 0) : 0);
  const drawnItems = drawn < shownItems.length ? shownItems.slice(0, drawn) : shownItems;
  const visibleRows = retainedDraft ? [...drawnItems, retainedDraft] : drawnItems;
  const bookmarkList = useRef<HTMLDivElement>(null);
  // The rows, with the line above them that says what was just done (its Undo). All matches are named, not only those drawn so
  // far: "Show more" adds rows under the last one and moves nothing.
  const rowsBox = useRef<HTMLDivElement>(null);
  useListMotion(rowsBox, [...(renamed ? ["said:renamed"] : []), ...(removed ? ["said:removed"] : []), ...(moved ? ["said:moved"] : []), ...(several ? ["said:several"] : []), ...(folderGone ? ["said:folder"] : []), ...(items.length ? [] : ["none"]), ...items.map((x) => x.id)],
    { ready: readStatus !== "loading", view: [folder, search, order, project.on].join("\u0001"), layout: [openProblem, groupOpened, renaming?.id ?? ""].join("\u0001") });
  const foldersBox = useRef<HTMLElement>(null);
  useListMotion(foldersBox, [...b.folders.map((f) => f.id), "new"], { ready: readStatus !== "loading", layout: `${creating}${deletingFolder}` });
  useLayoutEffect(() => {
    const reveal = revealFocus.current;
    revealFocus.current = undefined;
    if (!reveal || (document.activeElement !== reveal.trigger && document.activeElement !== document.body)) return;
    [...(bookmarkList.current?.querySelectorAll<HTMLButtonElement>("button[data-bookmark-id]") ?? [])]
      .find(button => button.dataset.bookmarkId === reveal.id)?.focus();
  }, [shownItems]);
  // As in History: plain Up and Down walk the bookmarks, whose rows each hold several controls.
  const bookmarkKey = (e: KeyboardEvent) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.defaultPrevented || e.isComposing || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const links = [...(bookmarkList.current?.querySelectorAll<HTMLElement>("button[data-bookmark-id]") ?? [])];
    const at = links.indexOf(e.currentTarget as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    links[at + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
  };
  // A removed bookmark takes its own button with it: focus goes to the one now in its place, and to the heading after the last.
  const removedRow = useRef<number>();
  useLayoutEffect(() => {
    const at = removedRow.current;
    if (removing.size || at === undefined) return;
    removedRow.current = undefined;
    if (!focusFell()) return;
    const left = bookmarkList.current?.querySelectorAll<HTMLElement>('button[aria-label^="Remove bookmark "]') ?? [];
    (left[Math.min(at, left.length - 1)] ?? bookmarksHeading.current)?.focus({ preventScroll: true });
  }, [removing]);
  // A deleted folder does too: focus goes to the folder now in its place, or the last row left, never to another Delete.
  const deletedFolderAt = useRef<number>();
  useLayoutEffect(() => {
    const at = deletedFolderAt.current;
    if (deletingFolder || at === undefined) return;
    deletedFolderAt.current = undefined;
    if (!focusFell()) return;
    const rows = foldersBox.current?.querySelectorAll<HTMLElement>("button.row") ?? [];
    // The first two rows are All bookmarks and Unfiled.
    rows[Math.min(at + 2, rows.length - 1)]?.focus({ preventScroll: true });
  }, [deletingFolder, folderGone]);
  // The name of a new folder waits while it is saved, and Add with it: the keyboard comes back to the field, for the next name.
  useFocusBack(creating, () => foldersBox.current?.querySelector<HTMLElement>(".bm-new input"));
  // Open all and Open as a group wait until their tabs are open.
  useFocusBack(opening);
  // A bookmark filed out of the folder in view takes its folder picker with it: focus goes to the bookmark now in its place.
  const movedRow = useRef<number>();
  useLayoutEffect(() => {
    const at = movedRow.current;
    if (at === undefined) return;
    movedRow.current = undefined;
    if (!focusFell()) return;
    const left = bookmarkList.current?.querySelectorAll<HTMLElement>("button[data-bookmark-id]") ?? [];
    (left[Math.min(at, left.length - 1)] ?? bookmarksHeading.current)?.focus({ preventScroll: true });
  }, [moved]);
  // Undo goes away once it has worked: focus goes to the bookmark it brought back.
  useLayoutEffect(() => {
    const id = broughtBack.current;
    if (removed || moved || several || renamed || id === undefined) return;
    broughtBack.current = undefined;
    if (!focusFell()) return;
    const row = [...(bookmarkList.current?.querySelectorAll<HTMLElement>("button[data-bookmark-id]") ?? [])].find((el) => el.dataset.bookmarkId === id)
      ?? foldersBox.current?.querySelector<HTMLElement>(`[data-flip-key="${CSS.escape(id)}"] button.row`);
    (row ?? bookmarksHeading.current)?.focus({ preventScroll: true });
  }, [removed, moved, several, renamed]);
  const folderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let unfiled = 0;
    for (const { folder: f } of b.items) {
      if (!f) unfiled++;
      else counts.set(f, (counts.get(f) ?? 0) + 1);
    }
    return { unfiled, counts };
  }, [b.items]);
  const folderOptions = useMemo(() => [{ value: "", label: "Unfiled" }, ...b.folders.map((f) => ({ value: f.id, label: f.name }))], [b.folders]);
  const itemsUrlKey = useMemo(() => shownItems.map((x) => x.url).join("\n"), [shownItems]);
  // Look again: one local read per row shown, afresh each time the page is shown.
  const lookOn = lookAgainOn.value && !!onOpenAtChange;
  useEffect(() => { resetTileChanges(); }, [viewer?.id, viewer?.profile, lookOn]);
  useEffect(() => { if (lookOn) void lookUpTileChanges(shownItems.map((x) => x.url), viewer); }, [itemsUrlKey, lookOn, viewer?.id, viewer?.profile, viewer?.private, viewer?.agent]);
  const rename = async (r: Renamed, undoing = false, draft?: RenameDraft): Promise<RenameResult> => {
    if (draft && !currentRename(draft)) return;
    if (undoing) setRenaming(null);
    setFolderProblem("");
    try {
      const nameIn = (state: typeof b) => r.kind === "bookmark"
        ? state.items.find(item => item.id === r.id)?.title
        : state.folders.find(folder => folder.id === r.id)?.name;
      let changedAgain = false;
      const next = await save(state => {
        if (draft && !currentRename(draft)) return state;
        const current = nameIn(state);
        changedAgain = current !== undefined && current !== r.from && (!undoing || current !== r.to);
        if (changedAgain) return state;
        return r.kind === "bookmark" ? bm.rename(state, r.id, r.to) : bm.renameFolder(state, r.id, r.to);
      });
      const now = nameIn(next);
      if (draft) {
        if (!currentRename(draft)) return;
        if (r.kind === "folder" && !changedAgain && now !== undefined && now !== r.to) return "duplicate-folder";
        setRenaming(null);
      }
      if (undoing) broughtBack.current = r.id;
      if (changedAgain) {
        setRenamed(null);
        setFolderProblem(`That ${r.kind} was renamed again. Kept its current name.`);
        return;
      }
      if (now === undefined) { setRenamed(null); setFolderProblem(`That ${r.kind} is no longer there.`); return; }
      if (now !== r.to) { setFolderProblem(r.kind === "folder" ? "A folder with that name already exists." : "Couldn’t rename the bookmark."); return; }
      if (undoing) setRenamed(null);
      else { clearReceipts(); setRenamed(r); }
    } catch {
      if (draft) return currentRename(draft) ? "unconfirmed" : undefined;
      setFolderProblem(`Couldn’t rename the ${r.kind}. Check its name before retrying.`);
    }
  };
  const startRename = (event: MouseEvent, kind: Renamed["kind"], id: string, from: string) => {
    const previous = renameDraft.current;
    if (previous?.kind === kind && previous.id === id && currentRename(previous)) return;
    if (event.currentTarget instanceof HTMLButtonElement) setRenaming({
      kind, id, from, opener: event.currentTarget, scope: renameScope(), tabId: viewer?.id,
    });
  };
  const renameInput = (draft: RenameDraft) => (
    <RenameField value={draft.from} label={`New name for ${draft.kind} ${draft.from}`} opener={draft.opener}
      onCancel={() => { if (currentRename(draft)) setRenaming(null); }}
      onSave={(to) => rename({ kind: draft.kind, id: draft.id, from: draft.from, to }, false, draft)} />
  );
  // Nothing saved yet, and known to be so: nothing to search.
  const nothingSaved = !readStatus && b.items.length === 0 && !search;
  const nav = (id: string | "all" | "none", label: string, count: number) => (
    <button type="button" class="row bm-nav" title={label} aria-current={folder === id ? "page" : undefined} onClick={() => setFolder(id)}>
      <Icon name={id === "all" ? "bookmark" : "folder"} size={14} /><span class="t">{label}</span>{showCounts && <RollingTally class="muted num bm-count" style={{ fontSize: "var(--fs-meta)" }} value={count} />}
    </button>
  );
  const addFolder = async () => {
    const requested = folderDraft.current;
    if (folderWrite.current || folderComposing.current || !requested.name.trim()) return;
    folderWrite.current = true;
    setCreating(true);
    setFolderProblem("");
    const id = uid("f");
    try {
      const next = await save(s => bm.addFolder(s, id, requested.name));
      if (folderDraft.current !== requested) return;
      if (next.folders.some(f => f.id === id)) setName("");
      else setFolderProblem("A folder with that name already exists.");
    } catch {
      if (folderDraft.current === requested) setFolderProblem("Couldn’t save the folder. The name is still in the field.");
    } finally {
      folderWrite.current = false;
      setCreating(false);
    }
  };
  const removeFolder = async (reviewed: BookmarkFolder) => {
    if (folderWrite.current) return;
    folderWrite.current = true;
    deletedFolderAt.current = b.folders.indexOf(reviewed);
    setDeletingFolder(true);
    setFolderProblem("");
    try {
      const taken: { receipt?: FolderReceipt } = {};
      const next = await save(s => {
        const index = s.folders.findIndex(folder => folder.id === reviewed.id);
        const current = s.folders[index];
        taken.receipt = current?.name === reviewed.name
          ? { folder: current, index, ids: s.items.filter(item => item.folder === reviewed.id).map(item => item.id) } : undefined;
        return taken.receipt ? bm.removeFolder(s, reviewed.id) : s;
      });
      if (next.folders.some(folder => folder.id === reviewed.id)) {
        setFolderProblem("That bookmark folder was renamed. Choose the current folder to delete it.");
      } else if (taken.receipt) {
        deletedFolderAt.current = taken.receipt.index;
        clearReceipts();
        setFolderGone({ ...taken.receipt, workspace: mini.context?.workspace });
      }
    }
    catch { setFolderProblem("Couldn’t delete the folder. Check that it’s still there before retrying."); }
    finally { folderWrite.current = false; setDeletingFolder(false); }
  };
  const undoRemoveFolder = async (r: FolderGone) => {
    if (folderWrite.current) return;
    setFolderProblem("");
    if (r.workspace !== mini.context?.workspace) { setFolderGone(null); return; }
    folderWrite.current = true;
    try {
      const next = await save(state => bm.restoreFolder(state, r));
      deletedFolderAt.current = r.index;
      setFolderGone(null);
      if (!next.folders.some(f => f.id === r.folder.id)) setFolderProblem(`Another folder is named “${r.folder.name}” now, so the old one was not put back.`);
    }
    catch { setFolderProblem("Couldn’t bring the folder back. Check the list, then try Undo again."); }
    finally { folderWrite.current = false; }
  };
  const removeBookmark = async (id: string) => {
    if (removalFlights.current.has(id) || !bookmarks.value.items.some(item => item.id === id)) return;
    removalFlights.current.add(id);
    setRemoving(new Set(removalFlights.current));
    setFolderProblem("");
    try {
      const taken: { item?: Bookmark; index: number } = { index: 0 };
      const next = await save(state => {
        const index = state.items.findIndex(item => item.id === id);
        taken.item = state.items[index];
        taken.index = index;
        return index < 0 ? state : bm.remove(state, id);
      });
      if (taken.item && !next.items.some(item => item.id === id)) {
        clearReceipts();
        setRemoved({ item: taken.item, index: taken.index, workspace: mini.context?.workspace });
      }
    }
    catch { setFolderProblem("Couldn’t remove the bookmark. Check that it’s still there before retrying."); }
    finally { removalFlights.current.delete(id); setRemoving(new Set(removalFlights.current)); }
  };
  const undoRemove = async (r: Removed) => {
    setFolderProblem("");
    if (r.workspace !== mini.context?.workspace) { setRemoved(null); return; }
    try {
      const next = await save(state => bm.restore(state, r.item, r.index));
      broughtBack.current = r.item.id;
      setRemoved(null);
      if (!next.items.some(item => item.id === r.item.id)) setFolderProblem("That page is already in your bookmarks.");
    }
    catch { setFolderProblem("Could not bring the bookmark back. Check the list, then try Undo again."); }
  };
  const moveToFolder = async (reviewed: Bookmark, destination: string | null, undoing = false) => {
    const itemIn = (state: typeof b) => state.items.find(item =>
      item.id === reviewed.id && item.url === reviewed.url && item.addedAt === reviewed.addedAt);
    const destinationExists = (state: typeof b) => destination === null || state.folders.some(f => f.id === destination);
    setFolderProblem("");
    try {
      const next = await save(current => {
        const item = itemIn(current);
        // A retry sees the latest state. Don't overwrite a move from another pane or replay an already-confirmed filing.
        if (!item || item.folder !== reviewed.folder || item.folder === destination || !destinationExists(current)) return current;
        return bm.move(current, item.id, destination);
      });
      const item = itemIn(next);
      if (!item) setFolderProblem("That bookmark is no longer there.");
      else if (!destinationExists(next)) setFolderProblem("That bookmark folder no longer exists. Choose a current folder.");
      else if (item.folder !== destination) setFolderProblem("That bookmark moved to another folder. Choose again.");
      if (item?.folder === destination && !undoing && destination !== reviewed.folder) {
        movedRow.current = shownItems.findIndex(x => x.id === item.id);
        clearReceipts();
        setMoved({ item, from: reviewed.folder, toName: next.folders.find(f => f.id === destination)?.name, workspace: mini.context?.workspace });
      } else if (undoing) {
        if (item) broughtBack.current = item.id;
        setMoved(null);
      }
    } catch {
      setFolderProblem("Couldn’t move the bookmark. Check where it is before retrying.");
    }
  };
  // Select: rows become boxes to tick, and what can be done with the ticked ones shows once there is one. Only ticked bookmarks
  // that the folder and the search still show count, so nothing out of sight is ever moved or removed.
  const [selecting, setSelecting] = useState(false);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const tickedItems = selecting ? items.filter((x) => ticked.has(x.id)) : [];
  const tickFrom = useRef<string>();
  const selectButton = useRef<HTMLSpanElement>(null);
  const severalBusy = useRef(false);
  const tick = (id: string, range: boolean) => {
    const at = shownItems.findIndex((x) => x.id === id), from = range ? shownItems.findIndex((x) => x.id === tickFrom.current) : -1;
    const on = !ticked.has(id);
    const ids = from < 0 ? [id] : shownItems.slice(Math.min(at, from), Math.max(at, from) + 1).map((x) => x.id);
    tickFrom.current = id;
    setTicked((was) => { const next = new Set(was); for (const x of ids) { if (on) next.add(x); else next.delete(x); } return next; });
  };
  const startSelecting = () => { setRenaming(null); setTicked(new Set()); tickFrom.current = undefined; setSelecting(true); };
  // The keyboard goes back to Select, which stands where Done was.
  const toSelect = useRef(false);
  const stopSelecting = () => { toSelect.current = true; setSelecting(false); };
  useLayoutEffect(() => {
    if (selecting || !toSelect.current) return;
    toSelect.current = false;
    (selectButton.current?.querySelector("button") ?? bookmarksHeading.current)?.focus({ preventScroll: true });
  }, [selecting]);
  useEffect(() => { if (selecting && b.items.length === 0) stopSelecting(); }, [selecting, b.items.length]);
  // Escape anywhere in the list is Done, except in a field or list that has its own use for it.
  useEffect(() => {
    const box = bookmarkList.current;
    if (!selecting || !box) return;
    const leave = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || (e.target instanceof HTMLElement && e.target.matches("input, select"))) return;
      e.preventDefault();
      stopSelecting();
    };
    box.addEventListener("keydown", leave);
    return () => box.removeEventListener("keydown", leave);
  }, [selecting]);
  const countText = (n: number) => `${n.toLocaleString()} ${n === 1 ? "bookmark" : "bookmarks"}`;
  const changeSeveral = async (change: (state: typeof b, ids: ReadonlySet<string>) => { state: typeof b; done: Several | null }) => {
    if (severalBusy.current) return;
    severalBusy.current = true;
    setOpenProblem("");
    const ids = new Set(tickedItems.map((x) => x.id));
    try {
      const out: { done: Several | null } = { done: null };
      await save((state) => { const r = change(state, ids); out.done = r.done; return r.state; });
      clearReceipts();
      setSeveral(out.done);
      stopSelecting();
    } catch { setOpenProblem("Couldn’t change those bookmarks. Check the list, then try again."); }
    finally { severalBusy.current = false; }
  };
  const removeTicked = () => changeSeveral((state, ids) => {
    const { state: next, taken } = takeBookmarks(state, ids);
    return { state: next, done: taken.length ? { text: `Removed ${countText(taken.length)}.`, workspace: mini.context?.workspace, taken } : null };
  });
  const fileTicked = (to: string | null) => changeSeveral((state, ids) => {
    const { state: next, filed } = fileBookmarks(state, ids, to);
    const name = state.folders.find((f) => f.id === to)?.name;
    return { state: next, done: filed.length ? { text: `Moved ${countText(filed.length)} to ${name ? `“${name}”` : "Unfiled"}.`, workspace: mini.context?.workspace, filed, to } : null };
  });
  const undoSeveral = async (r: Several) => {
    if (severalBusy.current) return;
    if (r.workspace !== mini.context?.workspace) { setSeveral(null); return; }
    severalBusy.current = true;
    setOpenProblem("");
    try {
      await save((state) => "taken" in r ? putBookmarksBack(state, r.taken) : fileBookmarksBack(state, r.filed, r.to));
      broughtBack.current = "taken" in r ? r.taken[0]?.item.id : r.filed[0]?.id;
      setSeveral(null);
    } catch { setOpenProblem("Could not put those bookmarks back. Check the list, then try Undo again."); }
    finally { severalBusy.current = false; }
  };
  const openTicked = async () => {
    const opened = await openAll(tickedItems.map((x) => x.url), "your selection");
    if (opened) { setGroupOpened(`Opened ${countText(opened)} in the background.`); stopSelecting(); }
  };
  /** What the last change did, with its Undo. */
  // What a receipt says is spoken from one line that is always on the page: a receipt comes with its words in it, which can be missed.
  const told: string[] = [];
  const receipt = (key: string, text: string, undo: () => void) => {
    told.push(text);
    return (
      <p class="said" data-flip-key={`said:${key}`}>
        <span>{text}</span>
        <Button size="sm" kind="ghost" onClick={undo}>Undo</Button>
      </p>
    );
  };
  // "Run a recipe on these…": asked once Select is on, so the button is there when the first bookmark is ticked.
  const [recipes, setRecipes] = useState(false);
  useEffect(() => { let live = true; if (selecting) void recipesHere(mini).then((here) => { if (live) setRecipes(here); }); return () => { live = false; }; }, [selecting]);
  const recipe = recipes && tickedItems.length ? forBookmarks(tickedItems) : null;
  const now = Date.now();
  return (
    <div class="int"><div class="int-in bm-manager" style={{ maxWidth: 960 }}>
      <PageHead icon="bookmark" title={<span ref={bookmarksHeading} tabIndex={-1}>Bookmarks</span>} count={showCounts ? b.items.length : undefined} right={<div class="bm-head">
        {/* With nothing saved, bringing bookmarks over is the thing to do here. The button stays in its place, so its Undo does too. */}
        <ImportBookmarksButton takesBrought kind={nothingSaved ? "primary" : undefined} />
        {b.items.length > 0 && !readStatus && <Button size="sm" icon="download" title="Save every bookmark in a file that other browsers can import" onClick={exportBookmarks}>Export bookmarks</Button>}
      </div>} />
      {readStatus === "loading" && <p role="status">Loading saved bookmarks…</p>}
      {readStatus === "unavailable" && <div>
        <p role="alert">Couldn’t load saved bookmarks.</p>
        <Button size="sm" onClick={retryBookmarks}>Retry bookmarks</Button>
      </div>}
      <div class="bm-layout">
        <nav ref={foldersBox} aria-label="Folders" class="bm-folders">
          {nav("all", "All bookmarks", b.items.length)}
          {nav("none", "Unfiled", folderCounts.unfiled)}
          {b.folders.map((f) => (
            <div class={`bm-folder${renaming?.kind === "folder" && renaming.id === f.id ? " renaming" : ""}`} key={f.id} data-flip-key={f.id}>
              {renaming?.kind === "folder" && renaming.id === f.id
                ? renameInput(renaming)
                : <div style={{ flex: 1, minWidth: 0 }}>{nav(f.id, f.name, folderCounts.counts.get(f.id) ?? 0)}</div>}
              <span class="row-acts">
              <IconButton icon="edit" label={`Rename folder ${f.name}`} size={13} disabled={creating || deletingFolder} onClick={(e) => startRename(e, "folder", f.id, f.name)} />
              <IconButton icon="trash" label={`Delete folder ${f.name}`} size={13} disabled={creating || deletingFolder} onClick={() => void removeFolder(f)} />
              </span>
            </div>
          ))}
          <div data-flip-key="new" class="bm-new">
            <Field value={name} onInput={setName} placeholder="New folder" disabled={creating}
              onCompositionStart={() => { folderComposing.current = true; }}
              onCompositionEnd={(committed) => { setName(committed); folderComposing.current = false; }}
              onEnter={() => void addFolder()} trailing={<IconButton icon="plus" label="Add folder" disabled={creating || deletingFolder || !name.trim()} onClick={() => void addFolder()} />} />
            {creating && <p role="status">Saving folder…</p>}
            {deletingFolder && <p role="status">Deleting folder…</p>}
            {folderProblem && <p role="alert">{folderProblem}</p>}
          </div>
        </nav>
        <div ref={bookmarkList} style={{ flex: 1, minWidth: 0 }}>
          <ProjectOnlyRow project={project} noun={["bookmark", "bookmarks"]} />
          <div class="bm-tools">
            {!nothingSaved && <div ref={searchBox} data-page-search="" class="bm-search"><Field icon="search" value={search} onInput={setSearch} placeholder="Search bookmarks" trailing={slashHint(search)} /></div>}
            {b.items.length > 1 && <div style={{ width: 150 }}><Select ariaLabel="Sort bookmarks" value={order} onChange={(v) => setBookmarkOrder(readBookmarkOrder(v))} options={BOOKMARK_ORDER_OPTIONS} /></div>}
            {folderRecord && openAllUrls.length > 1 && (
              <Button size="sm" disabled={opening || !!openAllAsk} onClick={() => {
                if (openAllUrls.length > OPEN_ALL_CAP) setOpenAllAsk({ id: folderRecord.id, name: folderRecord.name, urls: openAllUrls });
                else void openAll(openAllUrls);
              }}>{`Open all ${openAllUrls.length}`}</Button>
            )}
            {folderRecord && groupUrls.length > 1 && (
              <Button size="sm" disabled={opening || !!openAllAsk} onClick={() => {
                if (groupUrls.length > OPEN_ALL_CAP) setOpenAllAsk({ id: folderRecord.id, name: folderRecord.name, urls: groupUrls, asGroup: true });
                else void openGroup(folderRecord.name, groupUrls);
              }}>Open as a group</Button>
            )}
            {!selecting && items.length > 1 && <span ref={selectButton} class="bm-select"><Button size="sm" title="Choose several bookmarks to move, open or remove together" onClick={startSelecting}>Select</Button></span>}
          </div>
          {selecting && <fieldset class="bm-picked" aria-label="Selected bookmarks">
            <span class="bm-picked-n num" role="status">{tickedItems.length ? `${tickedItems.length.toLocaleString()} selected` : "Choose bookmarks"}</span>
            {tickedItems.length > 0 && <>
              {b.folders.length > 0 && <div class="bm-picked-move"><Select ariaLabel="Move the selected bookmarks to a folder" value="" onChange={(v) => { if (v) void fileTicked(v === "none" ? null : v); }}
                options={[{ value: "", label: "Move to…" }, { value: "none", label: "Unfiled" }, ...b.folders.map((f) => ({ value: f.id, label: f.name }))]} /></div>}
              {onOpenBackground && <Button size="sm" disabled={opening} onClick={() => void openTicked()}>{tickedItems.length > OPEN_ALL_CAP ? `Open the first ${OPEN_ALL_CAP}` : "Open"}</Button>}
              {recipe && <Button size="sm" title={recipe.label} onClick={() => mini.ui.openView(recipe.view)}>{tickedItems.length > SEVERAL_MAX ? recipe.label : "Run a recipe…"}</Button>}
              <Button size="sm" icon="trash" onClick={() => void removeTicked()}>Remove</Button>
            </>}
            <span class="bm-picked-end">
              {tickedItems.length < items.length && <Button size="sm" kind="ghost" onClick={() => setTicked(new Set(items.map((x) => x.id)))}>Select all</Button>}
              <Button size="sm" kind="ghost" onClick={stopSelecting}>Done</Button>
            </span>
          </fieldset>}
          {openProblem && <p role="alert">{openProblem}</p>}
          {groupOpened && <p class="said">{groupOpened}</p>}
          {menuRow && <PageRowMenu menu={rowMenu} label="Bookmark actions" url={menuRow.url} ways={ways}>
            {links.menuItem(menuRow, rowMenu)}
            {onEdit && <MenuItem icon="edit" onClick={rowMenu.pick(() => onEdit(menuRow))}>Edit bookmark…</MenuItem>}
          </PageRowMenu>}
          {links.panel}
          {openAllAsk && createPortal(<OpenAllDialog name={openAllAsk.name} total={openAllAsk.urls.length} asGroup={openAllAsk.asGroup} onOpen={confirmOpenAll} onClose={() => setOpenAllAsk(null)} />, document.body)}
          <div ref={rowsBox}>
          {renamed && receipt("renamed", `Renamed “${renamed.from}” to “${renamed.to}”.`, () => void rename({ ...renamed, from: renamed.to, to: renamed.from }, true))}
          {removed && receipt("removed", `Removed “${removed.item.title || hostOf(removed.item.url) || removed.item.url}”.`, () => void undoRemove(removed))}
          {moved && receipt("moved", `Moved “${moved.item.title || hostOf(moved.item.url) || moved.item.url}” to ${moved.toName ? `“${moved.toName}”` : "Unfiled"}.`, () => void moveToFolder(moved.item, moved.from, true))}
          {several && receipt("several", several.text, () => void undoSeveral(several))}
          {folderGone && receipt("folder", folderGoneText(folderGone.folder.name, folderGone.ids.length), () => void undoRemoveFolder(folderGone))}
          {!items.length && !readStatus && <div data-flip-key="none">{(words.length
            ? <Empty icon="search" title="No matching bookmarks" sub={project.on ? project.emptySub(true) : folder === "all" ? "Try fewer words." : "Only this folder was searched."}
                action={project.on ? <Button size="sm" onClick={project.showAll}>Look in everything</Button> : <Button size="sm" onClick={() => { if (folder === "all") setSearch(""); else setFolder("all"); }}>{folder === "all" ? "Show all bookmarks" : "Search all bookmarks"}</Button>} />
            : project.on ? <Empty icon="bookmark" title={project.emptyTitle} sub={project.emptySub(folder !== "all")} action={<Button size="sm" onClick={project.showAll}>Show everything</Button>} />
            : folder === "all" ? <Empty icon="bookmark" title="No bookmarks yet" sub={`Press ${isApplePlatform() ? "⌘D" : "Ctrl+D"} on a page to bookmark it, or import the ones you have in another browser.`} />
              : folder === "none" ? <Empty icon="folder" title="Nothing unfiled" sub={b.items.length ? "Every bookmark is in a folder." : "Bookmarks that are in no folder show up here."} />
                : <Empty icon="folder" title="This folder is empty" sub="Pick this folder on a bookmark's row to move it here." />)}</div>}
          {visibleRows.length > 0 && <ul class="hist-rows" aria-label={folderRecord?.name ?? "Bookmarks"}>
          {visibleRows.map((x) => (
            <li class={`hist-row${renaming?.kind === "bookmark" && renaming.id === x.id ? " renaming" : ""}`} key={x.id} data-flip-key={x.id}>
              {selecting && <span class="mini-check bm-tick" aria-hidden="true"><span class="box" data-checked={ticked.has(x.id) ? "" : undefined}>{ticked.has(x.id) && <Icon name="check" size={11} />}</span></span>}
              <SiteTile url={x.url} title={x.title} />
              {renaming?.kind === "bookmark" && renaming.id === x.id
                ? <>{renameInput(renaming)}{x === retainedDraft && <small class="muted">Rename draft outside these results</small>}</>
                : (() => { const ch = lookOn ? tileChangeFor(x.url, viewer) : undefined; return (
                  <button type="button" class="lnk" data-bookmark-id={x.id} onKeyDown={bookmarkKey} aria-pressed={selecting ? ticked.has(x.id) : undefined}
                    onClick={(e) => { if (selecting) tick(x.id, e.shiftKey); else openPage(x.url, ch, e, onOpen, onOpenAtChange, ways); }}
                    {...(selecting ? {} : middleOpens(openBackground, x.url))}
                    onContextMenu={(e) => rowMenu.atPointer(x.id, e)}
                    title={selecting ? x.url : pageRowTitle(x.url, ch, now, ways, onOpenAtChange)}><span class="ti" dir="auto"><Found text={x.title || hostOf(x.url) || x.url} words={words} /></span><span class="ho"><Found text={placeOf(x.url, x.title)} words={words} /></span>{links.note(x)}{ch && <Chip class="hist-changes" size="sm" icon="eye">{historyChipText(ch, now)}</Chip>}</button>
                ); })()}
              {!selecting && <span class="row-acts">
              <IconButton icon="edit" label={`Rename bookmark ${x.title || hostOf(x.url) || x.url}`} size={13} onClick={(e) => startRename(e, "bookmark", x.id, x.title)} />
              {x !== retainedDraft && <IconButton icon="more" label={`More for ${x.title || hostOf(x.url) || x.url}`} size={13} haspopup="menu" expanded={rowMenu.at?.id === x.id} onClick={(e) => rowMenu.below(x.id, e)} />}
              {x !== retainedDraft && b.folders.length > 0 && (
                <div style={{ width: 130 }}><Select ariaLabel={`Folder for ${x.title || hostOf(x.url) || x.url}`} value={x.folder ?? ""} onChange={(v) => void moveToFolder(x, v || null)} options={folderOptions} /></div>
              )}
              {x !== retainedDraft && <IconButton icon="trash" label={`Remove bookmark ${x.title || hostOf(x.url) || x.url}`} size={13} disabled={removing.has(x.id)} onClick={() => { removedRow.current = shownItems.indexOf(x); void removeBookmark(x.id); }} />}
              </span>}
            </li>
          ))}</ul>}
          {rest}
          <Told words={groupOpened ? [...told, groupOpened] : told} />
          </div>
          {items.length > shownItems.length && (
            <div style={{ marginTop: "var(--sp-3)", display: "flex", justifyContent: "center" }}>
              <Button size="sm" kind="ghost" onClick={(e) => {
                const first = items[shownItems.length];
                const trigger = e.currentTarget;
                if (first && trigger instanceof HTMLButtonElement && document.activeElement === trigger) revealFocus.current = { trigger, id: first.id };
                setVisibleLimit((n) => n + BOOKMARKS_PAGE_STEP);
              }}>
                {`Show more (${items.length - shownItems.length} remaining)`}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div></div>
  );
}


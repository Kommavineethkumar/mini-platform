// What the Browser tells the shell's top band about itself (docs/design/browser-chrome-in-topbar.md). Pure: the state and the menu are
// built from plain inputs, so the same facts that drew the in-pane bar draw the band's, and a test can pin them.
import { MAKE_APP_LABEL } from "@mini/sdk";
import { TOOLBAR_LIMITS } from "@mini/types/toolbar";
import type { ToolbarItem, ToolbarMenuEntry, ToolbarState, ToolbarSuggestion } from "@mini/types/toolbar";
import type { Suggestion } from "./suggest";
import { completion } from "./suggest";
import { fieldText, securityOf } from "./url";
import { SAVE_LATER_KEY, SEND_PAGE_KEY } from "./tabMenuKeys";
import { LOOK_AGAIN_LABEL, lookAgainTitle } from "./lookAgain";

/** The `toolbar.item` id the band sends when its Reload is Look again (the same as the Browser's own button: reload, then show changes). */
export const LOOK_AGAIN_ITEM = "lookAgain";
/** The `toolbar.item` id the band's change chip sends: open (or close) the diff panel, as the Browser's own chip does. */
export const LOOK_AGAIN_CHANGES_ITEM = "lookAgainChanges";
/** The `toolbar.item` id of the extension-shaped hole (Labs): the band's piece on a store listing; a press opens its panel. */
export const EXT_HOLE_ITEM = "exthole";
/** The `toolbar.item` id of the saved-login offer (flow BRW-31): shown while a sign-in field has focus; a press lists the Vault's logins. */
export const LOGIN_OFFER_ITEM = "vaultLogin";
/** The `toolbar.item` id of the offer to save a login (core/loginSave.ts): shown after a sign-in form is sent; a press opens the question. */
export const LOGIN_SAVE_ITEM = "vaultSave";
/** The `toolbar.item` id of the hand that says Mini answered this page's cookie notice (Labs, noticesLab.ts); a press opens Site information. */
export const NOTICE_ITEM = "notices";
/** The `toolbar.item` id of Fill in your details (Labs): shown while a field that asks for one has focus; a press lists what goes in. */
export const DETAILS_ITEM = "details";
/** The same, and the details themselves, from the menu. */
export const DETAILS_ROW = "menu:details";
/** The `toolbar.item` id of the count of things in Mini that link to this page (Labs, pageLinks.ts): a press opens the list. */
export const PAGE_LINKS_ITEM = "pageLinks";
/** The `toolbar.item` id of Keep what you type (Labs): shown while words typed on this page before are not in their box; a press opens them. */
export const TYPED_ITEM = "typed";
/** Everything kept, from the menu. */
export const TYPED_LIST_ROW = "menu:typed";
/** The `toolbar.item` id of the mark that says parts of this page are hidden (Labs, hidePartsLab.ts); a press opens the list. */
export const HIDDEN_ITEM = "hiddenParts";
/** The `toolbar.item` id of Notes on a video (Labs): shown while the page in front has a long video; a press opens the panel beside it. */
export const VIDEO_NOTES_ITEM = "videoNotes";
/** The same, from the menu. */
export const VIDEO_NOTES_ROW = "menu:videoNotes";
export const VIDEO_NOTES_LABEL = "Notes on this video";
/** The `toolbar.item` id of Kept About This Page in the band's menu: opens Notes' panel about the tab in front (keptAbout.ts). */
export const KEPT_ABOUT_ITEM = "menu:keptAbout";
/** The `toolbar.item` id of the row the Articles app brings (src/articles.ts): follow this page's site. */
export const FOLLOW_SITE_ITEM = "menu:followSite";
/** Voice reads the article in front (src/readAloud.ts). */
export const READ_ALOUD_ITEM = "menu:readAloud";
/** Get a table from this page (pageTables.ts): the same row in the band's menu and the Browser's own. */
export const TABLES_ITEM = "menu:tables";
/** Collections (collectCard.ts): the page in front onto one of them, and the page that shows them all. */
export const COLLECT_ITEM = "menu:addToCollection";
export const COLLECTIONS_ITEM = "menu:collections";
export const COLLECT_LABEL = "Add to collection…";
export const TABLES_LABEL = "Get a table from this page…";
/** Add dates from this page (pageDates.ts), to look at in Schedule: the same row in both menus. */
export const DATES_ITEM = "menu:dates";
export const DATES_LABEL = "Add dates from this page…";
/** Save files from this page (pageFiles.ts), in both menus as well. */
export const FILES_ITEM = "menu:files";
export const FILES_LABEL = "Save files from this page…";
/** Over the rows that need words selected on the page first: the same in the band's menu and the Browser's own. */
export const SELECTED_TITLE = "Text you selected";
/** Add this site's search, or change the one it has (siteSearches.ts): the same row in the band's menu and the Browser's own. */
export const SITE_SEARCH_ITEM = "menu:siteSearch";
/** The `toolbar.item` id of Pin this place (Gravity, Labs; core/pagePlace.ts `toolbarPlaceStep`): a press runs the page menu's own step. */
export const PLACE_ITEM = "pinPlace";

export interface ToolbarInput {
  tabId?: string | null;
  url: string;
  title: string;
  color?: string;
  /** No page answers at this address (yet, or at all), so nobody knows what its connection is. */
  noConnection?: boolean;
  isPrivate: boolean;
  agentHeld: boolean;
  agentDriving: boolean;
  web: boolean;
  /** The tab is on a site agents can keep notes for (a web page, not a private tab): the one question the Agent storage entry asks, answered by `agentSiteOf` so every menu agrees. Left out means no site to show, so no entry. */
  agentStorage?: boolean;
  /** `pages[tab].canBack` and `canForward`: false = known not to be possible, undefined = unknown (allowed). */
  canBack?: boolean;
  canForward?: boolean;
  loading: boolean;
  engineBadge?: string;
  engineName: string;
  tabCount: number;
  bookmarked: boolean;
  /** The page is on the Read later list and not read yet: the item offers "Mark as read" in place of saving it. */
  waitsToBeRead?: boolean;
  reader: "off" | "loading" | "ready";
  zoom: number;
  downloadsBusy: number;
  downloadsUnseen: number;
  closedCount: number;
  inspectable: boolean;
  /** What the page's print entry says (printPage.ts `printLabel`), where its engine can print this page. Absent: no entry, as in the Browser's own menu. */
  print?: string;
  /** "Refresh when files are saved" (src/refreshOnSave.ts), on a page this computer serves: whether it is on. Absent: no entry. */
  refreshOnSave?: boolean;
  standalone: boolean;
  canShare: boolean;
  /** Mini is in a team's workspace or project, and this page can go on its reading list. */
  teamPage?: boolean;
  /** The page belongs to a group the team shares: what picking it is called now. */
  pick?: string;
  /** A live walkthrough is already running here, so starting or joining another is not offered. */
  walkthroughOn: boolean;
  /** Point it out to the Agent (Labs) is on and this tab may be read: not private, not held by an agent. */
  designPick?: boolean;
  /** Labs, Live cards for websites: this page can have a card (siteCards.ts `mayHaveCard`). */
  liveCard?: boolean;
  /** Labs, Translate a page: this tab's words may be translated (src/translateLab.ts): the menu offers Translate page. */
  translate?: boolean;
  /** Labs, Dark websites: whether this page is shown dark (ui/DarkPageItem.tsx `darkOffer`). Absent: nothing to offer. */
  darkPage?: boolean;
  /** Labs, Practice copy: the page can be copied to build an action on (core/practice.ts). */
  practice?: boolean;
  /** Labs, Page checks (pagecheck/): the list is offered everywhere, recording only on a page of the person's own. */
  pageChecks?: "list" | "record";
  /** Labs, Calls this page makes (pagecalls/). */
  pageCalls?: boolean;
  /** Labs, Compare pages: two pages or more are open to set side by side (compareOpen.ts). */
  comparePages?: boolean;
  /** Labs, Fill in your details: the words of the menu row (detailsGate.ts `detailsRow`), and the site a field on the page asks for a detail for. */
  detailsRow?: string;
  detailsOffer?: { host: string };
  /** Labs, Keep what you type: the words of the menu row, and the site whose page has words to bring back (typedGate.ts). */
  typedRow?: string;
  typedOffer?: { host: string };
  /** Labs, Hide parts of a site: parts of this page may be hidden, and what the mark says while some are (hidePartsLab.ts). */
  hideParts?: boolean;
  hiddenParts?: { title: string; text: string };
  /** Labs, Notes on a video (videoNotesGate.ts): the page in front has a long video. `framed`: in another site's frame, so only the menu says so. */
  videoNotes?: { chip: string; open: boolean; framed?: true };
  /** Flow BRW-22: this tab's page may be pictured for the person (core/regionLasso.ts `canLassoRegion`): the menu offers Lasso a region. */
  lassoRegion?: boolean;
  /** Articles is installed and on, and this tab's site seems to have posts to follow (src/articles.ts `canFollow`). */
  followSite?: boolean;
  /** Labs, Make an app from this: Mini says it is on and Builder is here (@mini/kit makeApp.ts). */
  makeApp?: boolean;
  /** The tab shows a PDF and Reader is here (openPdf.ts). */
  openPdf?: boolean;
  /** Labs, Mark up a page (markup/): this tab's page may be pictured whole and marked up. */
  markPage?: boolean;
  /** Labs, Make a how-to guide (guide/): what is done on this tab's page may be turned into steps with pictures. */
  makeGuide?: boolean;
  /** Labs, Save what's on this page (collect/): the files and pictures this page holds can be kept in one folder. */
  collect?: boolean;
  /** The tab's page can be read for its tables (pageTables.ts `canTakeTables`): the menu offers Get a table from this page. */
  tables?: boolean;
  /** The tab's page can be read for its dates and Schedule is here (pageDates.ts `canTakeDates`): the menu offers Add dates from this page. */
  dates?: boolean;
  /** The page may go on a collection (collectCard.ts `canAddCard`): never a private tab's or an agent's. */
  addCard?: boolean;
  /** Its files can be listed and saved together (pageFiles.ts `canTakeFiles`). */
  files?: boolean;
  /** This page's site can be searched from the address field, or already is (siteSearches.ts `siteMenuLabel`): the words of the menu row. */
  siteSearch?: string;
  /** Snooze: offered for a tab the person owns. */
  canSnooze: boolean;
  snoozed: { id: string; title: string; until: string }[];
  hasPrivateTabs: boolean;
  /** Two or more unpinned tabs would close (tabActions.ts `canCloseUnpinned`): the menu offers Close unpinned tabs. */
  canCloseUnpinned?: boolean;
  /** At least one tab on a page another tab already shows could close (tabActions.ts `canCloseDuplicateTabs`): the menu offers Close duplicate tabs. */
  canCloseDuplicates?: boolean;
  /** The shell carries this view's bar (and tab strip): reported back so the shell can tell whether it was heard. */
  hosted: boolean;
  hostedTabs: boolean;
  tabStrip?: ToolbarState["tabStrip"];
  /** Look again (Labs) is what Reload does on this page (src/lookAgain.ts `hasKeptReading`): the band says so in Reload's place. */
  lookAgain?: boolean;
  /** Look again (Labs) found changes the person has not looked at (src/lookAgain.ts `noteFor`): the chip's sentence, how many, and
   *  whether its panel is open. The band draws the chip by the address pill while it carries the bar. */
  changes?: { label: string; count: number; open: boolean };
  /** The extension-shaped hole (Labs) is on and this tab shows a store listing (src/extHole.ts `holeLink`): the piece's sentence, and
   *  the name of what fills it once "Use this" was pressed. The band shows it as a page item; a press opens the Browser's panel. */
  extHole?: { label: string; filled?: string };
  /** Flow BRW-31: a sign-in field has focus on this page (src/loginOffer.ts): the band shows "Use saved login" for the site. */
  loginOffer?: { host: string };
  /** A sign-in form was sent on this tab (src/loginSave.ts): the band shows "Save login" or "Update saved login" for the site. */
  loginSave?: { host: string; update: boolean };
  /** Labs, Say no to cookie notices: Mini said no on this page (src/noticesLab.ts). */
  saidNo?: boolean;
  /** Labs, What links to this page (core/pageLinks.ts): the count's short words and its whole sentence. Absent: nothing links here. */
  pageLinks?: { label: string; sentence: string };
  /** The tab's identity (core/identity.ts `labelOf`): non-personal profiles stay visible by default. Absent = not drawn. */
  identity?: { label: string; detail: string; kind: string };
  /** Gravity (Labs) is on and this tab offers a place step (core/pagePlace.ts `toolbarPlaceStep`): the pin button's words, and
   *  whether the tab is pinned at its place (drawn pressed). Absent: no pin button. */
  place?: { label: string; active: boolean };
}

const IDENTITY_ICON: Record<string, string> = { personal: "user", project: "folder", agent: "agent", private: "eyeoff" };
const MENU_NEW_TAB_ITEM: ToolbarItem = { id: "menu:newTab", name: "New tab", title: "New tab", icon: "plus", default: "menu", shortcut: "Mod+T" };
const MENU_NEW_PRIVATE: ToolbarMenuEntry = { id: "menu:newPrivate", label: "New private tab", icon: "eyeoff", shortcut: "Mod+Shift+N" };
const MENU_REOPEN_ENABLED: ToolbarMenuEntry = { id: "menu:reopen", label: "Reopen closed tab", icon: "undo", shortcut: "Mod+Shift+T" };
const MENU_REOPEN_DISABLED: ToolbarMenuEntry = { id: "menu:reopen", label: "Reopen closed tab", icon: "undo", shortcut: "Mod+Shift+T", disabled: true };
const MENU_HISTORY: ToolbarMenuEntry = { id: "menu:history", label: "History", icon: "history" };
const MENU_BOOKMARKS: ToolbarMenuEntry = { id: "menu:bookmarks", label: "Bookmarks", icon: "bookmark" };
const MENU_READ_LATER: ToolbarMenuEntry = { id: "menu:readLater", label: "Read later", icon: "book" };
const MENU_SEP_2: ToolbarMenuEntry = { id: "s2", kind: "sep" };
const MENU_COPY_LINK: ToolbarMenuEntry = { id: "menu:copyLink", label: "Copy link", icon: "link" };
const MENU_TEAM_PAGE: ToolbarMenuEntry = { id: "menu:teamPage", label: "Add to team reading list…", icon: "share" };
const MENU_SITE_NOTE: ToolbarMenuEntry = { id: "menu:siteNote", label: "Note about this site…", icon: "edit" };
const MENU_TEAM_LINK: ToolbarMenuEntry = { id: "menu:teamLink", label: "Short link for this page…", icon: "link" };
const MENU_SEND_PAGE: ToolbarMenuEntry = { id: "menu:sendPage", label: "Send to a teammate…", icon: "users" };
const MENU_WT_ON: ToolbarMenuEntry = { id: "menu:walkthrough", label: "Live walkthrough…", icon: "users" };
const MENU_WT_OFF: ToolbarMenuEntry = { id: "menu:walkthrough", label: "Live walkthrough…", icon: "users", disabled: true };
const MENU_OPEN_SYSTEM: ToolbarMenuEntry = { id: "menu:openSystem", label: "Open in system browser", icon: "popout" };
const MENU_POP_ELEMENT: ToolbarMenuEntry = { id: "menu:popElement", label: "Pop out part of page…", icon: "pip" };
const MENU_COMPARE: ToolbarMenuEntry = { id: "menu:compare", label: "Compare pages…", icon: "columns" };
const MENU_CARD_PARTS: ToolbarMenuEntry = { id: "menu:cardParts", label: "Make a live card from parts of this page…", icon: "plus" };
const MENU_LIVE_CARD: ToolbarMenuEntry = { id: "menu:liveCard", label: "Live card for this site…", icon: "eye" };
const MENU_HIDE_PARTS: ToolbarMenuEntry = { id: "menu:hideParts", label: "Hide parts of this page…", icon: "eyeoff" };
const MENU_PRACTICE: ToolbarMenuEntry = { id: "menu:practice", label: "Practice copy of this page…", icon: "copy" };
const MENU_PAGE_CHECKS: ToolbarMenuEntry = { id: "menu:pageChecks", label: "Page checks", icon: "list" };
const MENU_PAGE_CALLS: ToolbarMenuEntry = { id: "menu:pageCalls", label: "Calls this page makes", icon: "server" };
const MENU_RECORD_CHECK: ToolbarMenuEntry = { id: "menu:recordCheck", label: "Record a page check", icon: "play" };
const MENU_DESIGN_PICK: ToolbarMenuEntry = { id: "menu:designPick", label: "Point out part of the page to the agent…", icon: "hand" };
const MENU_LASSO_REGION: ToolbarMenuEntry = { id: "menu:lassoRegion", label: "Select part of the page…", icon: "window" };
const MENU_TRANSLATE: ToolbarMenuEntry = { id: "menu:translate", label: "Translate page", icon: "globe" };
const MENU_MARK_PAGE: ToolbarMenuEntry = { id: "menu:markPage", label: "Take a picture of this page…", icon: "image" };
const MENU_MAKE_GUIDE: ToolbarMenuEntry = { id: "menu:makeGuide", label: "Make a how-to guide…", icon: "list" };
const MENU_COLLECT: ToolbarMenuEntry = { id: "menu:collect", label: "Save what’s on this page…", icon: "folder" };
const MENU_TABLES: ToolbarMenuEntry = { id: TABLES_ITEM, label: TABLES_LABEL, icon: "grid" };
const MENU_DATES: ToolbarMenuEntry = { id: DATES_ITEM, label: DATES_LABEL, icon: "cal" };
const MENU_ADD_CARD: ToolbarMenuEntry = { id: COLLECT_ITEM, label: COLLECT_LABEL, icon: "layers" };
const MENU_COLLECTIONS: ToolbarMenuEntry = { id: COLLECTIONS_ITEM, label: "Collections", icon: "layers" };
const MENU_FILES: ToolbarMenuEntry = { id: FILES_ITEM, label: FILES_LABEL, icon: "download" };
const MENU_FIND: ToolbarMenuEntry = { id: "menu:find", label: "Find in page", icon: "search", shortcut: "Mod+F" };
const MENU_FIND_TABS: ToolbarMenuEntry = { id: "menu:findInTabs", label: "Find in all tabs…", icon: "search", shortcut: "Mod+Alt+F" };
/** The one row of src/refreshOnSave.ts, here and in the Browser's own More menu. */
export const REFRESH_ITEM = "menu:refreshOnSave";
export const REFRESH_LABEL = "Refresh when files are saved";
export const REFRESH_SUB = "Files you save in the Editor";
const MENU_PAGE_ENTRIES: readonly ToolbarMenuEntry[] = [
  { id: "page:askPage", label: "Ask the agent about this page", icon: "agent" },
  { id: "page:notePage", label: "Save page to Notes", icon: "note" },
  { id: READ_ALOUD_ITEM, label: "Read this page aloud", icon: "speaker" },
  { id: "page:recipe", label: "Run a recipe on this page…", icon: "wand" },
  // Kept About This Page sits with the page's actions, as in the Browser's own menu (ui/PageActions.tsx).
  { id: KEPT_ABOUT_ITEM, label: "Where you used this page", icon: "sidepanel" },
  { id: "page:askSelection", label: "Ask the agent about the selection", icon: "agent" },
  { id: "page:noteSelection", label: "Save selection to Notes", icon: "note" },
  // The page's own "Send to…" is in this menu too, so this one names what it sends.
  { id: "page:sendSelection", label: "Send selection to…", icon: "send" },
  { id: "page:editor", label: "Open selection in Editor", icon: "code" },
  { id: "page:speak", label: "Read selection aloud", icon: "speaker" },
];
const MENU_MAKE_APP: ToolbarMenuEntry = { id: "page:makeApp", label: MAKE_APP_LABEL, icon: "puzzle" };
const MENU_OPEN_PDF: ToolbarMenuEntry = { id: "menu:openPdf", label: "Open in Reader", icon: "reader" };
const MENU_THIS_PAGE: readonly ToolbarMenuEntry[] = [{ id: "s8", kind: "sep" }, { id: "t3", kind: "title", label: "This page" }];
const MENU_SELECTED: readonly ToolbarMenuEntry[] = [{ id: "s9", kind: "sep" }, { id: "t4", kind: "title", label: SELECTED_TITLE }];
const MENU_SEP_10: ToolbarMenuEntry = { id: "s10", kind: "sep" };
const MENU_FOLLOW_SITE: ToolbarMenuEntry = { id: FOLLOW_SITE_ITEM, label: "Follow this site", icon: "plus" };
const MENU_INSPECT: ToolbarMenuEntry = { id: "menu:inspect", label: "Developer tools", icon: "code", shortcut: "Mod+Alt+I" };
const MENU_INSPECT_PICK: ToolbarMenuEntry = { id: "menu:inspectPick", label: "Inspect element…", icon: "cursor", shortcut: "Mod+Shift+C" };
const MENU_AGENT_STORAGE: ToolbarMenuEntry = { id: "menu:agentStorage", label: "Agent storage", icon: "db" };
const MENU_SNOOZE_ENTRIES: readonly ToolbarMenuEntry[] = [
  { id: "s3", kind: "sep" },
  { id: "t1", kind: "title", label: "Snooze this tab" },
  { id: "snooze:tonight", label: "Tonight", icon: "clock" },
  { id: "snooze:tomorrow", label: "Tomorrow", icon: "clock" },
  { id: "snooze:nextweek", label: "Next week", icon: "clock" },
];
const MENU_SEP_4: ToolbarMenuEntry = { id: "s4", kind: "sep" };
const MENU_SEP_6: ToolbarMenuEntry = { id: "s6", kind: "sep" };
const MENU_SEP_7: ToolbarMenuEntry = { id: "s7", kind: "sep" };
const MENU_CLOSE_UNPINNED: ToolbarMenuEntry = { id: "menu:closeUnpinned", label: "Close unpinned tabs", icon: "x", danger: true };
const MENU_CLOSE_DUPLICATES: ToolbarMenuEntry = { id: "menu:closeDuplicates", label: "Close duplicate tabs", icon: "x", danger: true };
const MENU_CLOSE_PRIVATE: ToolbarMenuEntry = { id: "menu:closePrivate", label: "Close all private tabs", icon: "eyeoff", danger: true };

export function toolbarItems(i: ToolbarInput): ToolbarItem[] {
  const pct = Math.round(i.zoom * 100);
  const list: ToolbarItem[] = [];
  if (i.identity) {
    list.push({
      id: "identity",
      name: "Profile",
      title: `Profile: ${i.identity.label}`.slice(0, 120),
      icon: IDENTITY_ICON[i.identity.kind] ?? "user",
      // A private tab already says so in the address field, so its chip waits in the menu rather than saying it twice.
      default: i.identity.kind === "personal" || i.identity.kind === "private" ? "menu" : "band",
      text: i.identity.label.slice(0, 16),
      shortcut: "Mod+Alt+P",
    });
  }
  list.push(MENU_NEW_TAB_ITEM);
  const closeTab: ToolbarItem = { id: "closeTab", name: "Close tab", title: "Close tab", icon: "x", default: "menu", shortcut: "Mod+W" };
  if (i.tabId === null) closeTab.disabled = true;
  list.push(closeTab);
  if (i.place && i.web && i.place.label.trim()) {
    const placeItem: ToolbarItem = { id: PLACE_ITEM, name: "Pin this place", title: i.place.label.slice(0, 120), icon: "pin", default: i.place.active ? "band" : "menu" };
    if (i.place.active) placeItem.active = true;
    list.push(placeItem);
  }
  const bookmark: ToolbarItem = { id: "bookmark", name: "Bookmark", title: i.bookmarked ? "Edit bookmark" : "Bookmark this page", icon: "star", default: "band", shortcut: "Mod+D" };
  if (i.bookmarked) bookmark.active = true;
  if (!i.web) bookmark.disabled = true;
  list.push(bookmark);
  // A page item, so it is in More at rest and can be put in the bar with Customize toolbar. Its place never holds a private tab's page.
  const later: ToolbarItem = { id: "readLater", name: "Read later", title: i.waitsToBeRead ? "Mark as read" : "Read page later", icon: i.waitsToBeRead ? "check" : "book", default: "menu", shortcut: SAVE_LATER_KEY };
  if (i.waitsToBeRead) delete later.shortcut;
  if (!i.web || i.isPrivate) later.disabled = true;
  // A page this computer serves is there to be built, not read: its own row (REFRESH_ITEM) has the place in sight, and saving keeps its key.
  if (i.refreshOnSave === undefined || i.waitsToBeRead) list.push(later);
  // The page to any app: a page item too, so it is one press away in More and can stand in the bar.
  if (!i.standalone && i.canShare) list.push({ id: "menu:share", name: "Send to…", title: "Send to…", icon: "send", default: "menu", shortcut: SEND_PAGE_KEY });
  const downloads: ToolbarItem = { id: "downloads", name: "Downloads", title: i.downloadsBusy ? `Downloads, ${i.downloadsBusy} in progress` : "Downloads", icon: "download", default: i.downloadsBusy || i.downloadsUnseen ? "band" : "menu" };
  if (i.downloadsBusy) downloads.dot = "busy"; else if (i.downloadsUnseen) downloads.dot = "new";
  list.push(downloads);
  const reader: ToolbarItem = { id: "reader", name: "Reader mode", title: i.reader === "off" ? "Reader mode" : "Leave reader mode", icon: "reader", default: i.reader === "off" ? "menu" : "band", shortcut: "Mod+Shift+R" };
  if (i.reader !== "off") reader.active = true;
  if (!i.web) reader.disabled = true;
  list.push(reader);
  list.push({ id: "readerSettings", name: "Reader appearance", title: "Reader appearance", icon: "sliders", default: "band", text: "Appearance", live: i.reader === "ready" });
  list.push({ id: "zoom", name: "Zoom", title: `Zoom ${pct} percent. Reset zoom`, icon: "search", default: "band", text: `Zoom ${pct}%`, live: i.web && i.zoom !== 1 });
  list.push({ id: "engine", name: "How Mini browses", title: "How Mini browses", icon: "cpu", default: "menu", text: i.engineName.slice(0, 16) });
  if (i.saidNo && i.web) list.push({ id: NOTICE_ITEM, name: "Cookie notices", title: "Mini said no to cookies here", icon: "hand", default: "band" });
  if (i.hiddenParts && i.web) list.push({ id: HIDDEN_ITEM, name: "Hidden parts", title: i.hiddenParts.title, icon: "eyeoff", default: "band", text: i.hiddenParts.text });
  if (i.loginOffer) {
    list.push({ id: LOGIN_OFFER_ITEM, name: "Saved login", title: `Fill a saved login for ${i.loginOffer.host}`.slice(0, 120), icon: "key", default: "band", text: "Use saved login" });
  }
  if (i.detailsOffer && !i.loginOffer) {
    list.push({ id: DETAILS_ITEM, name: "Your details", title: `Fill in your details on ${i.detailsOffer.host}`.slice(0, 120), icon: "user", default: "band", text: "Fill in details" });
  }
  if (i.typedOffer && !i.loginOffer && !i.detailsOffer) {
    list.push({ id: TYPED_ITEM, name: "What you typed", title: `Bring back what you typed on ${i.typedOffer.host}`.slice(0, 120), icon: "edit", default: "band", text: "Bring back text" });
  }
  if (i.videoNotes && !i.videoNotes.framed) {
    list.push({ id: VIDEO_NOTES_ITEM, name: VIDEO_NOTES_LABEL, title: VIDEO_NOTES_LABEL, icon: "note", default: "band", text: i.videoNotes.chip.slice(0, 16), ...(i.videoNotes.open ? { active: true } : {}) });
  }
  if (i.loginSave) {
    // The band's text holds 16 characters (sdk/types/toolbar.ts), so the update reads shorter here than on the pane's chip.
    const text = i.loginSave.update ? "Update login" : "Save login";
    list.push({ id: LOGIN_SAVE_ITEM, name: i.loginSave.update ? "Update saved login" : "Save login", title: `${i.loginSave.update ? "Update the saved login for" : "Save this login for"} ${i.loginSave.host}`.slice(0, 120), icon: "key", default: "band", text });
  }
  if (i.pageLinks) {
    list.push({ id: PAGE_LINKS_ITEM, name: "Links to this page", title: i.pageLinks.sentence.slice(0, 120), icon: "link", default: "band", text: i.pageLinks.label });
  }
  if (i.extHole) {
    const ext: ToolbarItem = { id: EXT_HOLE_ITEM, name: "Extension hole", title: i.extHole.label.slice(0, 120), icon: "puzzle", default: "band", text: (i.extHole.filled ?? "Extension").slice(0, 16) };
    if (!i.extHole.filled) ext.hollow = true;
    list.push(ext);
  }
  return list;
}

const HEADINGS: ReadonlySet<ToolbarMenuEntry> = new Set([...MENU_THIS_PAGE, ...MENU_SELECTED, MENU_SEP_10]);
/**
 * The shell takes a set number of rows and cuts the rest off the end, where the rows that close tabs are. With nearly every Lab on
 * the headings go first, then the last snoozed tabs, which come back by themselves.
 */
function fitMenu(m: ToolbarMenuEntry[]): ToolbarMenuEntry[] {
  if (m.length <= TOOLBAR_LIMITS.menu) return m;
  const plain = m.filter((e) => !HEADINGS.has(e));
  for (let k = plain.length - 1; k >= 0 && plain.length > TOOLBAR_LIMITS.menu; k--) if (plain[k]?.id.startsWith("unsnooze:")) plain.splice(k, 1);
  // With none of them left, their title has nothing under it.
  return plain.some((e) => e.id.startsWith("unsnooze:")) ? plain : plain.filter((e) => e.id !== "t2" && e.id !== "s4");
}

export function toolbarMenu(i: ToolbarInput): ToolbarMenuEntry[] {
  // The daily rows come first, in the same order as the Browser's own More menu; the rest follow after a separator.
  const m: ToolbarMenuEntry[] = [
    MENU_NEW_PRIVATE,
    MENU_HISTORY,
    MENU_BOOKMARKS,
    MENU_READ_LATER,
    MENU_SEP_2,
  ];
  // Only on a page this computer serves, and what a person building that page comes for: first, so the band's fold leaves it in sight.
  if (i.web && i.refreshOnSave !== undefined) m.unshift({ id: REFRESH_ITEM, label: REFRESH_LABEL, icon: "refresh", sub: REFRESH_SUB, ...(i.refreshOnSave ? { check: true } : {}) });
  if (i.web) m.push({ id: "zoom", kind: "zoom", label: "Zoom", sub: `${Math.round(i.zoom * 100)}%` });
  m.push(MENU_FIND);
  if (i.web && i.openPdf) m.push(MENU_OPEN_PDF);
  if (i.web && i.translate) m.push(MENU_TRANSLATE);
  if (i.web && i.darkPage !== undefined) m.push({ id: "menu:darkPage", label: "Dark page", icon: "moon", ...(i.darkPage ? { check: true } : {}) });
  // A blank tab or a built-in page has no address to copy, and nothing another browser could open.
  if (i.web) m.push(MENU_COPY_LINK);
  m.push(MENU_SEP_7);
  m.push(MENU_FIND_TABS);
  m.push(MENU_COLLECTIONS);
  m.push(i.closedCount === 0 ? MENU_REOPEN_DISABLED : MENU_REOPEN_ENABLED);
  if (i.web) m.push(...MENU_THIS_PAGE);
  if (i.web && i.addCard) m.push(MENU_ADD_CARD);
  if (!i.standalone) {
    if (i.teamPage) m.push(MENU_TEAM_PAGE, MENU_SEND_PAGE, MENU_TEAM_LINK, MENU_SITE_NOTE);
    if (i.pick) m.push({ id: "menu:pickPage", label: i.pick, icon: "star" });
    m.push(i.walkthroughOn ? MENU_WT_OFF : MENU_WT_ON);
  }
  if (i.web) m.push(MENU_OPEN_SYSTEM);
  if (i.web && i.print) m.push({ id: "menu:print", label: i.print, icon: "doc", shortcut: "Mod+P" });
  if (i.web && i.hideParts) m.push(MENU_HIDE_PARTS);
  if (i.web && !i.standalone) m.push(MENU_POP_ELEMENT);
  if (i.web && !i.standalone && i.designPick) m.push(MENU_DESIGN_PICK);
  if (i.web && !i.standalone && i.liveCard) m.push(MENU_CARD_PARTS, MENU_LIVE_CARD);
  if (i.web && !i.standalone && i.practice) m.push(MENU_PRACTICE);
  if (!i.standalone && i.pageChecks) m.push(MENU_PAGE_CHECKS);
  if (i.web && !i.standalone && i.pageChecks === "record") m.push(MENU_RECORD_CHECK);
  if (i.web && !i.standalone && i.pageCalls) m.push(MENU_PAGE_CALLS);
  if (i.comparePages) m.push(MENU_COMPARE);
  if (i.videoNotes) m.push({ id: VIDEO_NOTES_ROW, label: VIDEO_NOTES_LABEL, icon: "note" });
  if (i.detailsRow) m.push({ id: DETAILS_ROW, label: i.detailsRow, icon: "user" });
  if (i.typedRow) m.push({ id: TYPED_LIST_ROW, label: i.typedRow, icon: "edit" });
  if (i.web && i.lassoRegion) m.push(MENU_LASSO_REGION);
  if (i.web && !i.standalone && i.markPage) m.push(MENU_MARK_PAGE);
  if (i.web && !i.standalone && i.makeGuide) m.push(MENU_MAKE_GUIDE);
  if (i.web && !i.standalone && i.collect) m.push(MENU_COLLECT);
  if (i.web && i.tables) m.push(MENU_TABLES);
  if (i.web && i.dates) m.push(MENU_DATES);
  if (i.web && i.files) m.push(MENU_FILES);
  if (i.web && i.siteSearch) m.push({ id: SITE_SEARCH_ITEM, label: i.siteSearch, icon: "search" });
  if (i.web) {
    for (const entry of MENU_PAGE_ENTRIES) {
      if (entry.id === "page:askSelection") m.push(...MENU_SELECTED);
      m.push(entry);
      if (entry.id === "page:notePage" && i.followSite) m.push(MENU_FOLLOW_SITE);
      if (entry.id === "page:recipe" && i.makeApp) m.push(MENU_MAKE_APP);
    }
  }
  if (i.web && (i.inspectable || i.agentStorage)) m.push(MENU_SEP_10);
  if (i.inspectable) {
    m.push(MENU_INSPECT, MENU_INSPECT_PICK);
  }
  // Agent storage sits directly below Inspect, on a site agents can keep notes for; a private tab keeps nothing for agents, so it offers nothing.
  if (i.agentStorage) m.push(MENU_AGENT_STORAGE);
  if (i.canSnooze) {
    for (const entry of MENU_SNOOZE_ENTRIES) m.push(entry);
  }
  if (i.snoozed.length) {
    m.push(MENU_SEP_4, { id: "t2", kind: "title", label: `Snoozed (${i.snoozed.length})` });
    const lim = Math.min(6, i.snoozed.length);
    for (let j = 0; j < lim; j++) {
      const t = i.snoozed[j];
      if (!t) continue;
      m.push({ id: `unsnooze:${t.id}`, label: t.title.slice(0, 26), icon: "clock", sub: t.until });
    }
  }
  // The rows that close tabs sit together at the end, under one separator.
  if (i.canCloseUnpinned || i.canCloseDuplicates || i.hasPrivateTabs) m.push(MENU_SEP_6);
  if (i.canCloseUnpinned) m.push(MENU_CLOSE_UNPINNED);
  if (i.canCloseDuplicates) m.push(MENU_CLOSE_DUPLICATES);
  if (i.hasPrivateTabs) m.push(MENU_CLOSE_PRIVATE);
  return fitMenu(m);
}

export function toolbarState(i: ToolbarInput): ToolbarState {
  const blank = !i.url || i.url === "mini://newtab";
  const state: ToolbarState = {
    v: 1,
    url: i.url,
    text: blank ? "" : fieldText(i.url),
    security: i.url && !i.noConnection ? securityOf(i.url) : "none",
    web: i.web,
    private: i.isPrivate,
    agent: i.agentDriving,
    canBack: i.canBack !== false,
    canForward: i.canForward !== false,
    loading: i.loading,
    tabs: i.tabCount,
    items: toolbarItems(i),
    menu: toolbarMenu(i),
  };
  if (i.tabId !== undefined) state.tabId = i.tabId;
  if (i.engineBadge) state.engine = i.engineBadge;
  const title = blank ? "" : i.title.trim().slice(0, TOOLBAR_LIMITS.text);
  if (title && title !== state.text && title !== i.url) state.title = title;
  if (i.web && !i.loading && i.color && i.color.length <= TOOLBAR_LIMITS.color) state.color = i.color;
  if (i.hosted) state.hosted = true;
  if (i.hostedTabs) state.hostedTabs = true;
  if (i.tabStrip) state.tabStrip = i.tabStrip;
  // Only where the Browser's own control would read Look again: a web page, not loading, with a kept earlier reading.
  if (i.lookAgain && i.web && !i.loading) state.reload = { id: LOOK_AGAIN_ITEM, label: LOOK_AGAIN_LABEL, title: lookAgainTitle(), dot: true };
  // The change chip: where the Browser's own bar would show it (a web page with unseen changes), not while the page loads.
  const ch = i.changes;
  if (ch && i.web && !i.loading && ch.count > 0 && ch.label.trim()) {
    state.changes = { id: LOOK_AGAIN_CHANGES_ITEM, label: ch.label, count: Math.min(9999, Math.round(ch.count)) };
    if (ch.open) state.changes.open = true;
  }
  return state;
}

/**
 * The rows the band's address field shows: what the app's own field would, with what Tab completes each to. `notes` (by row index)
 * is what a row wears at its end: Look again's "2 changes since Tue" (Labs), as the app's own field shows it.
 */
export function suggestionRows(text: string, rows: readonly Suggestion[], notes?: ReadonlyMap<number, { text: string; title: string }>, enter?: Suggestion): ToolbarSuggestion[] {
  return rows.map((r, i) => {
    const out: ToolbarSuggestion = { kind: r.kind, title: r.title, url: r.url, label: r.label };
    if (r.sub) out.sub = r.sub;
    if (r.top) out.top = true;
    if (r.tabId) out.tabId = r.tabId;
    const c = completion(text, r);
    if (c) out.complete = c;
    const note = notes?.get(i);
    if (note) out.note = note;
    if (enter && r === enter) out.enter = true;
    if (r.site) out.scope = { ...r.site };
    return out;
  });
}

/** An anchor the shell sends (px in this view); a popup hangs from its bottom-right, or the view's top-right corner without one. */
export function popupAt(anchor: unknown, width: number, viewW: number): { x: number; y: number } {
  const a = anchor && typeof anchor === "object" ? (anchor as Record<string, unknown>) : null;
  const right = a && typeof a.right === "number" && Number.isFinite(a.right) ? a.right : viewW - 8;
  const bottom = a && typeof a.bottom === "number" && Number.isFinite(a.bottom) ? a.bottom : -2;
  return { x: Math.max(8, Math.min(right - width, viewW - width - 8)), y: Math.max(0, bottom) + 6 };
}

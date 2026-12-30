// What the Browser tells the shell's top band about itself (docs/design/browser-chrome-in-topbar.md). Pure: the state and the menu are
// built from plain inputs, so the same facts that drew the in-pane bar draw the band's, and a test can pin them.
import { MAKE_APP_LABEL } from "@mini/sdk";
import { TOOLBAR_LIMITS } from "@mini/types/toolbar";
import type { ToolbarItem, ToolbarMenuEntry, ToolbarState, ToolbarSuggestion } from "@mini/types/toolbar";
import { SNOOZE_CHANGE, SNOOZE_PICK, SNOOZE_STOP } from "./sidebar";
import { WHEN_CHANGED } from "./snoozeChange";
import type { Suggestion } from "./suggest";
import { completion } from "./suggest";
import { fieldText, isInternal, pageTitle, securityOf } from "./url";
import { SAVE_LATER_KEY, SEND_PAGE_KEY } from "./tabMenuKeys";
import { LOOK_AGAIN_LABEL, lookAgainTitle } from "./lookAgain";
import { POINT_OUT_LABEL } from "./teamPassages";

/** The `toolbar.item` id the band sends when its Reload is Look again (the same as the Browser's own button: reload, then show changes). */
export const LOOK_AGAIN_ITEM = "lookAgain";
/** The `toolbar.item` id the band's change chip sends: open (or close) the diff panel, as the Browser's own chip does. */
export const LOOK_AGAIN_CHANGES_ITEM = "lookAgainChanges";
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
export const TAKE_NOTES_ITEM = "menu:takeNotes";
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
/** Get one thing from this page (pageAnswer/ask.ts): the same row in the band's menu and the Browser's own. */
export const ANSWER_ITEM = "menu:pageAnswer";
export const ANSWER_LABEL = "Get one thing from this page…";
/** Rows of their own once, "Add dates from this page…" and "Add a booking to Trips…". OFFERS_ITEM has both now; the ids still do what they did. */
export const DATES_ITEM = "menu:dates";
export const BOOKING_ITEM = "menu:booking";
/** Save files from this page (pageFiles.ts), in both menus as well. */
export const FILES_ITEM = "menu:files";
export const FILES_LABEL = "Save files from this page…";
/** Over the rows that need words selected on the page first: the same in the band's menu and the Browser's own. */
export const SELECTED_TITLE = "Text you selected";
/** Whatever a page holds that an app here can keep (offersOpen.ts): one row, the same in the band's menu, the Browser's own and the page's. */
export const OFFERS_ITEM = "menu:offers";
export const OFFERS_LABEL = "Add from this page…";

/**
 * Where a tool lives in More once it is not an everyday row (docs/design/browser-menus.md): a few named groups that open in place,
 * the same ones in the band's menu and in the Browser's own. A new tool joins the group a person would look in; a new group needs a
 * reason. `id` is also the group's place in the menu's memory (the kit's `useMenuGroups`), so it stays when the words change.
 */
export const MENU_GROUPS = {
  kept: { id: "g:kept", label: "Your lists", icon: "book" },
  agent: { id: "g:agent", label: "Agent and recipes", icon: "agent" },
  save: { id: "g:save", label: "Save from this page", icon: "folder" },
  read: { id: "g:read", label: "Read and listen", icon: "speaker" },
  share: { id: "g:share", label: "Share with others", icon: "share" },
  page: { id: "g:page", label: "More for this page", icon: "globe" },
  selected: { id: "g:selected", label: SELECTED_TITLE, icon: "cursor" },
  snooze: { id: "g:snooze", label: "Snooze this tab", icon: "clock" },
  tabs: { id: "g:tabs", label: "All your tabs", icon: "layers" },
  dev: { id: "g:dev", label: "For developers", icon: "code" },
} as const;
type MenuGroupKey = keyof typeof MENU_GROUPS;
/** What comes back without being asked, tabs that wait and sets of pages alike. It says how many, so it is not one of the fixed groups. */
export const backGroup = (n: number) => ({ id: "g:back", label: `Comes back by itself (${n})`, icon: "cal" });
/** Add this site's search, or change the one it has (siteSearches.ts): the same row in the band's menu and the Browser's own. */
export const SITE_SEARCH_ITEM = "menu:siteSearch";
/** Page watches (watchPages.ts): the form for the page in front, and the list of them all. */
export const WATCH_PAGE_ITEM = "menu:watchPage";
export const WATCHED_ITEM = "menu:watched";
/** Website data (websiteData.ts): the panel for the page in front, and the list of what is saved. */
export const USE_DATA_ITEM = "menu:useData", DATA_ITEM = "menu:websiteData";
/** Website APIs (websiteApi.ts): the panel that listens to the page in front, and the list of what is saved. */
export const MAKE_API_ITEM = "menu:makeApi", APIS_ITEM = "menu:websiteApis";
/** Send a pack of pages, look at one that was sent, and change this site's layout: the same rows in the band's menu and the Browser's own. */
export const PACK_ITEM = "menu:pack";
export const PACK_CHECKS_ITEM = "menu:packChecks";
export const LAYOUT_ITEM = "menu:layout";
/** The `toolbar.item` id of Pin this place (Gravity, Labs; core/pagePlace.ts `toolbarPlaceStep`): a press runs the page menu's own step. */
export const PLACE_ITEM = "pinPlace";
/** Open the code for this part (Labs): the bar's button, only on a page served from this computer. */
export const PART_CODE_ITEM = "partCode";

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
  /** Some page is watched, so there is a list of what changed to open. */
  watchesPages?: boolean;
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
  /** Labs, Open the code for this part: this tab's page is served from this computer (partcode/door.ts). */
  partCode?: boolean;
  /** Labs, Change the words on your page: this page is one of theirs. */
  pageWords?: boolean;
  /** Labs, Change how it looks: the same. */
  pageLook?: boolean;
  /** Labs, Live cards for websites: this page can have a card (siteCards.ts `mayHaveCard`). */
  liveCard?: boolean;
  /** Labs, Live pieces: the row that takes a part of the page offers every place for it, not only a window. */
  pieces?: boolean;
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
  /** Labs, Open links together: the words of the way back while the tab in front is in a group whose links came from another app (groupBack.ts). */
  groupBack?: string;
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
  /** This tab's site seems to have posts to follow, in Articles or as a watch (src/articles.ts `canFollow`). */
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
  /** Something here can take something from the tab's page (offersOpen.ts `mayAdd`): the menu offers Add from this page. */
  offers?: boolean;
  /** The page is the person's own and on the web (pageAnswer/ask.ts `canAsk`): the menu offers Get one thing from this page. */
  pageAnswer?: boolean;
  /** The page may go on a collection (collectCard.ts `canAddCard`): never a private tab's or an agent's. */
  addCard?: boolean;
  /** Its files can be listed and saved together (pageFiles.ts `canTakeFiles`). */
  files?: boolean;
  /** This page can be watched, or is (watchPages.ts `watchLabel`): the words of the menu row. */
  watchPage?: string;
  /** Some page is watched, so there is a list to open. */
  watchedPages?: boolean;
  /** The page in front can be read for its data (websiteData.ts `canUseData`), and something is saved already. */
  useData?: boolean; savedData?: boolean;
  /** The same for website APIs (websiteApi.ts `canMakeApi`). */
  makeApi?: boolean; savedApis?: boolean;
  /** One part of the tab's page can be watched (watchPart.ts): the menu offers it. */
  watchPart?: boolean;
  /** This page's site can be searched from the address field, or already is (siteSearches.ts `siteMenuLabel`): the words of the menu row. */
  siteSearch?: string;
  /** This site's layout can be changed, or already was (ui/PageActions.tsx `layoutLabel`): the words of the menu row. */
  layout?: string;
  /** Snooze: offered for a tab the person owns. */
  canSnooze: boolean;
  /** Snooze until the page changes: offered for a page Mini may look at by itself. */
  canWait?: boolean;
  /** When the tab in front comes back again and again: its rule in words ("every weekday at 9:00 AM"). */
  repeats?: string;
  snoozed: { id: string; title: string; until: string }[];
  /** The sets of pages that open by themselves (core/pageSets.ts), and when each does next. */
  sets?: { id: string; name: string; next: string }[];
  hasPrivateTabs: boolean;
  /** Two or more unpinned tabs would close (tabActions.ts `canCloseUnpinned`): the menu offers Close unpinned tabs. */
  canCloseUnpinned?: boolean;
  /** At least one tab on a page another tab already shows could close (tabActions.ts `canCloseDuplicateTabs`): the menu offers Close duplicate tabs. */
  canCloseDuplicates?: boolean;
  /** The person gave Mini a job from the address field at least once, and kept it: the menu has its page. */
  answers?: boolean;
  /** The shell carries this view's bar (and tab strip): reported back so the shell can tell whether it was heard. */
  hosted: boolean;
  hostedTabs: boolean;
  tabStrip?: ToolbarState["tabStrip"];
  /** Look again (Labs) is what Reload does on this page (src/lookAgain.ts `hasKeptReading`): the band says so in Reload's place. */
  lookAgain?: boolean;
  /** Look again (Labs) found changes the person has not looked at (src/lookAgain.ts `noteFor`): the chip's sentence, how many, and
   *  whether its panel is open. The band draws the chip by the address pill while it carries the bar. */
  changes?: { label: string; count: number; open: boolean };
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
const MENU_WATCHED: ToolbarMenuEntry = { id: WATCHED_ITEM, label: "Watched pages", icon: "eye" };
const MENU_DATA: ToolbarMenuEntry = { id: DATA_ITEM, label: "Website data", icon: "globe" };
const MENU_APIS: ToolbarMenuEntry = { id: APIS_ITEM, label: "Website APIs", icon: "server" };
/** What the person asked Mini to do from the address field (core/jobs.ts). Only once there is one. */
const MENU_ANSWERS: ToolbarMenuEntry = { id: "menu:answers", label: "Answers", icon: "agent" };
/** Only while a page is watched (docs/design/page-updates.md). */
const MENU_UPDATES: ToolbarMenuEntry = { id: "menu:updates", label: "Page updates", icon: "eye" };
const MENU_SEP_2: ToolbarMenuEntry = { id: "s2", kind: "sep" };
const MENU_COPY_LINK: ToolbarMenuEntry = { id: "menu:copyLink", label: "Copy link", icon: "link" };
const MENU_TEAM_PAGE: ToolbarMenuEntry = { id: "menu:teamPage", label: "Add to team reading list…", icon: "share" };
const MENU_SITE_NOTE: ToolbarMenuEntry = { id: "menu:siteNote", label: "Note about this site…", icon: "edit" };
const MENU_OLD_PAGE: ToolbarMenuEntry = { id: "menu:oldPage", label: "This page is out of date…", icon: "history" };
const MENU_TEAM_WATCH: ToolbarMenuEntry = { id: "menu:teamWatch", label: "Watch with the team…", icon: "eye" };
const MENU_TEAM_LINK: ToolbarMenuEntry = { id: "menu:teamLink", label: "Short link for this page…", icon: "link" };
const MENU_SEND_PAGE: ToolbarMenuEntry = { id: "menu:sendPage", label: "Send to a teammate…", icon: "send" };
const MENU_PACK: ToolbarMenuEntry = { id: PACK_ITEM, label: "Send a pack of pages…", icon: "send" };
const MENU_PACK_CHECKS: ToolbarMenuEntry = { id: PACK_CHECKS_ITEM, label: "Check a sent pack…", icon: "clock" };
const MENU_WT_ON: ToolbarMenuEntry = { id: "menu:walkthrough", label: "Live walkthrough…", icon: "users" };
const MENU_WT_OFF: ToolbarMenuEntry = { id: "menu:walkthrough", label: "Live walkthrough…", icon: "users", disabled: true };
const MENU_OPEN_SYSTEM: ToolbarMenuEntry = { id: "menu:openSystem", label: "Open in system browser", icon: "popout" };
const MENU_POP_ELEMENT: ToolbarMenuEntry = { id: "menu:popElement", label: "Open part of the page in a window…", icon: "pip" };
/** "Back to Trip plan" (Labs, Open links together). */
export const GROUP_BACK_ITEM = "menu:groupBack";
const MENU_SEP_BACK: ToolbarMenuEntry = { id: "sBack", kind: "sep" };
const MENU_USE_PART: ToolbarMenuEntry = { ...MENU_POP_ELEMENT, label: "Use part of this page…" };
const MENU_COMPARE: ToolbarMenuEntry = { id: "menu:compare", label: "Compare pages…", icon: "columns" };
const MENU_WATCH_PART: ToolbarMenuEntry = { id: "menu:watchPart", label: "Watch a part of this page…", icon: "eye" };
const MENU_CARD_PARTS: ToolbarMenuEntry = { id: "menu:cardParts", label: "Make a live card from parts of this page…", icon: "plus" };
const MENU_LIVE_CARD: ToolbarMenuEntry = { id: "menu:liveCard", label: "Live card for this site…", icon: "eye" };
const MENU_HIDE_PARTS: ToolbarMenuEntry = { id: "menu:hideParts", label: "Hide parts of this page…", icon: "eyeoff" };
const MENU_PRACTICE: ToolbarMenuEntry = { id: "menu:practice", label: "Practice copy of this page…", icon: "copy" };
const MENU_PAGE_CHECKS: ToolbarMenuEntry = { id: "menu:pageChecks", label: "Page checks", icon: "list" };
const MENU_PAGE_CALLS: ToolbarMenuEntry = { id: "menu:pageCalls", label: "Calls this page makes", icon: "server" };
const MENU_RECORD_CHECK: ToolbarMenuEntry = { id: "menu:recordCheck", label: "Record a page check", icon: "play" };
const MENU_PART_CODE: ToolbarMenuEntry = { id: "menu:partCode", label: "Open the code for a part…", icon: "code" };
const MENU_PAGE_WORDS: ToolbarMenuEntry = { id: "menu:pageWords", label: "Change words on this page…", icon: "edit" };
const MENU_PAGE_LOOK: ToolbarMenuEntry = { id: "menu:pageLook", label: "Change how a part looks…", icon: "sliders" };
const MENU_DESIGN_PICK: ToolbarMenuEntry = { id: "menu:designPick", label: "Point out part of the page to the agent…", icon: "hand" };
const MENU_LASSO_REGION: ToolbarMenuEntry = { id: "menu:lassoRegion", label: "Select part of the page…", icon: "window" };
const MENU_TRANSLATE: ToolbarMenuEntry = { id: "menu:translate", label: "Translate page", icon: "globe" };
const MENU_MARK_PAGE: ToolbarMenuEntry = { id: "menu:markPage", label: "Take a picture of this page…", icon: "image" };
const MENU_MAKE_GUIDE: ToolbarMenuEntry = { id: "menu:makeGuide", label: "Make a how-to guide…", icon: "list" };
const MENU_COLLECT: ToolbarMenuEntry = { id: "menu:collect", label: "Save what’s on this page…", icon: "folder" };
const MENU_TABLES: ToolbarMenuEntry = { id: TABLES_ITEM, label: TABLES_LABEL, icon: "grid" };
const MENU_USE_DATA: ToolbarMenuEntry = { id: USE_DATA_ITEM, label: "Use data from this page…", icon: "globe" };
const MENU_MAKE_API: ToolbarMenuEntry = { id: MAKE_API_ITEM, label: "Turn this page into an API…", icon: "server" };
const MENU_OFFERS: ToolbarMenuEntry = { id: OFFERS_ITEM, label: OFFERS_LABEL, icon: "box" };
const MENU_PAGE_ANSWER: ToolbarMenuEntry = { id: ANSWER_ITEM, label: ANSWER_LABEL, icon: "eye" };
const MENU_ADD_CARD: ToolbarMenuEntry = { id: COLLECT_ITEM, label: COLLECT_LABEL, icon: "layers" };
const MENU_COLLECTIONS: ToolbarMenuEntry = { id: COLLECTIONS_ITEM, label: "Collections", icon: "layers" };
const MENU_FILES: ToolbarMenuEntry = { id: FILES_ITEM, label: FILES_LABEL, icon: "download" };
const MENU_FIND: ToolbarMenuEntry = { id: "menu:find", label: "Find in page", icon: "search", shortcut: "Mod+F" };
const MENU_FIND_TABS: ToolbarMenuEntry = { id: "menu:findInTabs", label: "Find in all tabs…", icon: "search", shortcut: "Mod+Alt+F" };
/** The one row of src/refreshOnSave.ts, here and in the Browser's own More menu. */
export const REFRESH_ITEM = "menu:refreshOnSave";
export const REFRESH_LABEL = "Refresh when files are saved";
export const REFRESH_SUB = "Files you save in the Editor";
const MENU_ASK_PAGE: ToolbarMenuEntry = { id: "page:askPage", label: "Ask the agent about this page", icon: "agent" };
const MENU_NOTE_PAGE: ToolbarMenuEntry = { id: "page:notePage", label: "Save page to Notes", icon: "note" };
const MENU_TAKE_NOTES: ToolbarMenuEntry = { id: TAKE_NOTES_ITEM, label: "Take notes beside this", icon: "beside" };
const MENU_READ_ALOUD: ToolbarMenuEntry = { id: READ_ALOUD_ITEM, label: "Read this page aloud", icon: "speaker" };
const MENU_RECIPE: ToolbarMenuEntry = { id: "page:recipe", label: "Run a recipe on this page…", icon: "wand" };
const MENU_KEPT_ABOUT: ToolbarMenuEntry = { id: KEPT_ABOUT_ITEM, label: "Where you used this page", icon: "sidepanel" };
const MENU_SELECTION: readonly ToolbarMenuEntry[] = [
  { id: "page:askSelection", label: "Ask the agent about the selection", icon: "agent" },
  { id: "page:noteSelection", label: "Save selection to Notes", icon: "note" },
  // The page's own "Send to…" is in this menu too, so this one names what it sends.
  { id: "page:sendSelection", label: "Send selection to…", icon: "send" },
  { id: "menu:copySource", label: "Copy with source", icon: "copy" },
  { id: "menu:copyPassage", label: "Copy link to this passage", icon: "link" },
  { id: "page:editor", label: "Open selection in Editor", icon: "code" },
  { id: "page:speak", label: "Read selection aloud", icon: "speaker" },
];
/** The same press as in the menu on selected words, for a page whose right click is the web engine's own (Linux). */
const MENU_TEAM_PASSAGE: ToolbarMenuEntry = { id: "menu:teamPassage", label: POINT_OUT_LABEL, icon: "share" };
const MENU_MAKE_APP: ToolbarMenuEntry = { id: "page:makeApp", label: MAKE_APP_LABEL, icon: "puzzle" };
const MENU_OPEN_PDF: ToolbarMenuEntry = { id: "menu:openPdf", label: "Open in Reader", icon: "reader" };
const MENU_FOLLOW_SITE: ToolbarMenuEntry = { id: FOLLOW_SITE_ITEM, label: "Follow this site", icon: "plus" };
const MENU_INSPECT: ToolbarMenuEntry = { id: "menu:inspect", label: "Developer tools", icon: "code", shortcut: "Mod+Alt+I" };
const MENU_INSPECT_PICK: ToolbarMenuEntry = { id: "menu:inspectPick", label: "Inspect element…", icon: "cursor", shortcut: "Mod+Shift+C" };
const MENU_AGENT_STORAGE: ToolbarMenuEntry = { id: "menu:agentStorage", label: "Agent storage", icon: "db" };
const MENU_SNOOZE_CHANGE: ToolbarMenuEntry = { id: SNOOZE_CHANGE, label: WHEN_CHANGED, icon: "eye" };
const MENU_SNOOZE_PICK: ToolbarMenuEntry = { id: SNOOZE_PICK, label: "Pick a time or repeat…", icon: "cal" };
const MENU_SNOOZE: readonly ToolbarMenuEntry[] = [
  { id: "snooze:tonight", label: "Tonight", icon: "clock" },
  { id: "snooze:tomorrow", label: "Tomorrow", icon: "clock" },
  { id: "snooze:nextweek", label: "Next week", icon: "clock" },
];
/** Ask for a time at which pages open by themselves; `pageSet:<id>` opens the same dialog for a set there is. */
const MENU_PAGE_SET: ToolbarMenuEntry = { id: "pageSet:new", label: "Open pages at a set time…", icon: "cal" };
const MENU_SEP_4: ToolbarMenuEntry = { id: "s4", kind: "sep" };
const MENU_SEP_5: ToolbarMenuEntry = { id: "s5", kind: "sep" };
const MENU_SEP_6: ToolbarMenuEntry = { id: "s6", kind: "sep" };
const MENU_CLOSE_UNPINNED: ToolbarMenuEntry = { id: "menu:closeUnpinned", label: "Close unpinned tabs", icon: "x", danger: true };
const MENU_CLOSE_DUPLICATES: ToolbarMenuEntry = { id: "menu:closeDuplicates", label: "Close duplicate tabs", icon: "x", danger: true };
const MENU_CLOSE_PRIVATE: ToolbarMenuEntry = { id: "menu:closePrivate", label: "Close all private tabs", icon: "eyeoff", danger: true };

/** What the Downloads button is called: its dot (one runs, something new to see) in words. */
export const downloadsLabel = (busy: number, unseen: number): string => (busy ? `Downloads, ${busy} in progress` : unseen ? "Downloads, something new" : "Downloads");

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
      rare: true,
    });
  }
  list.push(MENU_NEW_TAB_ITEM);
  const closeTab: ToolbarItem = { id: "closeTab", name: "Close tab", title: "Close tab", icon: "x", default: "menu", rare: true, shortcut: "Mod+W" };
  if (i.tabId === null) closeTab.disabled = true;
  list.push(closeTab);
  if (i.place && i.web && i.place.label.trim()) {
    const placeItem: ToolbarItem = { id: PLACE_ITEM, name: "Pin this place", title: i.place.label.slice(0, 120), icon: "pin", default: i.place.active ? "band" : "menu", ...(i.place.active ? {} : { rare: true }) };
    if (i.place.active) placeItem.active = true;
    list.push(placeItem);
  }
  if (i.partCode && i.web && !i.standalone) list.push({ id: PART_CODE_ITEM, name: "Code for a part", title: "Open the code for a part of this page", icon: "code", default: "band" });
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
  const downloads: ToolbarItem = { id: "downloads", name: "Downloads", title: downloadsLabel(i.downloadsBusy, i.downloadsUnseen), icon: "download", default: i.downloadsBusy || i.downloadsUnseen ? "band" : "menu" };
  if (i.downloadsBusy) downloads.dot = "busy"; else if (i.downloadsUnseen) downloads.dot = "new";
  list.push(downloads);
  const reader: ToolbarItem = { id: "reader", name: "Reader mode", title: i.reader === "off" ? "Reader mode" : "Leave reader mode", icon: "reader", default: i.reader === "off" ? "menu" : "band", rare: true, shortcut: "Mod+Shift+R" };
  if (i.reader !== "off") reader.active = true;
  if (!i.web) reader.disabled = true;
  list.push(reader);
  list.push({ id: "readerSettings", name: "Reader appearance", title: "Reader appearance", icon: "sliders", default: "band", text: "Appearance", live: i.reader === "ready" });
  list.push({ id: "zoom", name: "Zoom", title: `Zoom ${pct} percent. Reset zoom`, icon: "search", default: "band", text: `Zoom ${pct}%`, live: i.web && i.zoom !== 1 });
  list.push({ id: "engine", name: "How Mini browses", title: "How Mini browses", icon: "cpu", default: "menu", rare: true, text: i.engineName.slice(0, 16) });
  if (i.saidNo && i.web) list.push({ id: NOTICE_ITEM, name: "Cookie notices", title: "Mini said no to cookies here", icon: "hand", default: "band" });
  if (i.hiddenParts && i.web) list.push({ id: HIDDEN_ITEM, name: "Hidden parts", title: i.hiddenParts.title, icon: "eyeoff", default: "band", text: i.hiddenParts.text });
  // An offer waits for the person now, so it goes before what stands there always (`live`): the bar keeps one item at rest.
  if (i.loginOffer) {
    list.push({ id: LOGIN_OFFER_ITEM, name: "Saved login", title: `Fill a saved login for ${i.loginOffer.host}`.slice(0, 120), icon: "key", default: "band", text: "Use saved login", live: true });
  }
  if (i.detailsOffer && !i.loginOffer) {
    list.push({ id: DETAILS_ITEM, name: "Your details", title: `Fill in your details on ${i.detailsOffer.host}`.slice(0, 120), icon: "user", default: "band", text: "Fill in details", live: true });
  }
  if (i.typedOffer && !i.loginOffer && !i.detailsOffer) {
    list.push({ id: TYPED_ITEM, name: "What you typed", title: `Bring back what you typed on ${i.typedOffer.host}`.slice(0, 120), icon: "edit", default: "band", text: "Bring back text", live: true });
  }
  if (i.videoNotes && !i.videoNotes.framed) {
    list.push({ id: VIDEO_NOTES_ITEM, name: VIDEO_NOTES_LABEL, title: VIDEO_NOTES_LABEL, icon: "note", default: "band", text: i.videoNotes.chip.slice(0, 16), live: true, ...(i.videoNotes.open ? { active: true } : {}) });
  }
  if (i.loginSave) {
    // The band's text holds 16 characters (sdk/types/toolbar.ts), so the update reads shorter here than on the pane's chip.
    const text = i.loginSave.update ? "Update login" : "Save login";
    list.push({ id: LOGIN_SAVE_ITEM, name: i.loginSave.update ? "Update saved login" : "Save login", title: `${i.loginSave.update ? "Update the saved login for" : "Save this login for"} ${i.loginSave.host}`.slice(0, 120), icon: "key", default: "band", text, live: true });
  }
  if (i.pageLinks) {
    list.push({ id: PAGE_LINKS_ITEM, name: "Links to this page", title: i.pageLinks.sentence.slice(0, 120), icon: "link", default: "band", text: i.pageLinks.label });
  }
  return list;
}

/**
 * The shell takes a set number of rows and cuts the rest off the end. With nearly every Lab on, the last snoozed tabs give way: they
 * come back by themselves, and the sidebar lists them too. Then the rows for pages that open at a set time, which the command bar has.
 */
function fitMenu(m: ToolbarMenuEntry[]): ToolbarMenuEntry[] {
  for (const rows of ["unsnooze:", "pageSet:"]) for (let k = m.length - 1; k >= 0 && m.length > TOOLBAR_LIMITS.menu; k--) if (m[k]?.id.startsWith(rows)) m.splice(k, 1);
  // With none of them left, their name has nothing under it.
  if (!m.some((e) => /^(?:unsnooze|pageSet):/.test(e.id))) m = m.filter((e) => e.id !== "g:back");
  return m;
}

/** The tools of each group that apply to this tab now, in the order the group lists them. */
function groupRows(i: ToolbarInput): Record<MenuGroupKey, ToolbarMenuEntry[]> {
  const own = i.web && !i.standalone;
  const when = (on: unknown, ...rows: ToolbarMenuEntry[]) => (on ? rows : []);
  return {
    kept: [MENU_READ_LATER, MENU_COLLECTIONS, ...when(i.answers, MENU_ANSWERS), ...when(i.watchesPages, MENU_UPDATES), ...when(i.watchedPages, MENU_WATCHED), ...when(i.savedData, MENU_DATA), ...when(i.savedApis, MENU_APIS)],
    agent: [
      ...when(i.web, MENU_ASK_PAGE), ...when(own && i.designPick, MENU_DESIGN_PICK), ...when(i.web && i.lassoRegion, MENU_LASSO_REGION),
      ...when(i.web, MENU_RECIPE), ...when(i.web && i.makeApp, MENU_MAKE_APP), ...when(own && i.practice, MENU_PRACTICE), ...when(i.agentStorage, MENU_AGENT_STORAGE),
    ],
    save: [
      ...when(i.web, MENU_NOTE_PAGE), ...when(i.web && i.addCard, MENU_ADD_CARD), ...when(own && i.markPage, MENU_MARK_PAGE), ...when(own && i.collect, MENU_COLLECT),
      ...when(own && i.pageAnswer, MENU_PAGE_ANSWER), ...when(i.web && i.offers, MENU_OFFERS),
      ...when(i.web && i.tables, MENU_TABLES), ...when(own && i.useData, MENU_USE_DATA), ...when(own && i.makeApi, MENU_MAKE_API), ...when(i.web && i.files, MENU_FILES), ...when(own && i.makeGuide, MENU_MAKE_GUIDE),
    ],
    read: [
      ...when(i.web && !i.isPrivate, MENU_READ_ALOUD), ...when(i.web && i.translate, MENU_TRANSLATE),
      ...when(i.web && i.darkPage !== undefined, { id: "menu:darkPage", label: "Dark page", icon: "moon", ...(i.darkPage ? { check: true } : {}) }),
      ...when(i.videoNotes, { id: VIDEO_NOTES_ROW, label: VIDEO_NOTES_LABEL, icon: "note" }),
    ],
    share: [
      ...when(!i.standalone && i.teamPage, MENU_SEND_PAGE, MENU_TEAM_PAGE, MENU_TEAM_WATCH, MENU_TEAM_LINK, MENU_OLD_PAGE, MENU_SITE_NOTE),
      ...when(!i.standalone && i.pick, { id: "menu:pickPage", label: i.pick, icon: "star" }),
      ...when(!i.standalone, i.walkthroughOn ? MENU_WT_OFF : MENU_WT_ON, MENU_PACK, MENU_PACK_CHECKS),
    ],
    page: [
      ...when(i.web, MENU_OPEN_SYSTEM), ...when(own, i.pieces ? MENU_USE_PART : MENU_POP_ELEMENT), ...when(own && i.watchPart, MENU_WATCH_PART),
      ...when(i.web && i.hideParts, MENU_HIDE_PARTS), ...when(i.typedRow, { id: TYPED_LIST_ROW, label: i.typedRow, icon: "edit" }),
      ...when(i.detailsRow, { id: DETAILS_ROW, label: i.detailsRow, icon: "user" }),
      ...when(i.web && i.siteSearch, { id: SITE_SEARCH_ITEM, label: i.siteSearch, icon: "search" }),
      ...when(own && i.liveCard, MENU_CARD_PARTS, MENU_LIVE_CARD),
      ...when(i.web, MENU_TAKE_NOTES, MENU_KEPT_ABOUT), ...when(i.web && i.layout, { id: LAYOUT_ITEM, label: i.layout, icon: "layers" }),
    ],
    selected: when(i.web, ...when(!i.standalone && i.teamPage, MENU_TEAM_PASSAGE), ...MENU_SELECTION),
    snooze: when(i.canSnooze, ...MENU_SNOOZE, ...when(i.canWait, MENU_SNOOZE_CHANGE), MENU_SNOOZE_PICK, ...when(i.repeats, { id: SNOOZE_STOP, label: "Stop repeating", icon: "refresh", sub: i.repeats }), ...when(!i.sets?.length && !i.snoozed.length, MENU_PAGE_SET)),
    tabs: [MENU_FIND_TABS, ...when(i.comparePages, MENU_COMPARE), ...when(i.canCloseUnpinned, MENU_CLOSE_UNPINNED), ...when(i.canCloseDuplicates, MENU_CLOSE_DUPLICATES)],
    dev: [
      ...when(own && i.partCode, MENU_PART_CODE), ...when(own && i.pageWords, MENU_PAGE_WORDS), ...when(own && i.pageLook, MENU_PAGE_LOOK),
      ...when(i.inspectable, MENU_INSPECT, MENU_INSPECT_PICK), ...when(!i.standalone && i.pageChecks, MENU_PAGE_CHECKS),
      ...when(own && i.pageChecks === "record", MENU_RECORD_CHECK), ...when(own && i.pageCalls, MENU_PAGE_CALLS),
    ],
  };
}

export function toolbarMenu(i: ToolbarInput): ToolbarMenuEntry[] {
  // The everyday rows come first, as in the Browser's own More menu: with New tab, Read page later, Send to… and Downloads (page items,
  // above) they fill the menu at rest. Behind More… come a few single rows, then the groups.
  // The way back of a group opened from another app leads them: Mini's top bar puts its own rows before these.
  const m: ToolbarMenuEntry[] = [
    ...(i.groupBack ? [{ id: GROUP_BACK_ITEM, label: i.groupBack, icon: "left" }, MENU_SEP_BACK] : []),
    MENU_NEW_PRIVATE, MENU_HISTORY, MENU_BOOKMARKS, MENU_SEP_2,
  ];
  // Only on a page this computer serves, and what a person building that page comes for: first, so the band's fold leaves it in sight.
  // Only the way back to where the tab's group came from goes before it.
  if (i.web && i.refreshOnSave !== undefined) m.splice(i.groupBack ? 2 : 0, 0, { id: REFRESH_ITEM, label: REFRESH_LABEL, icon: "refresh", sub: REFRESH_SUB, ...(i.refreshOnSave ? { check: true } : {}) });
  if (i.web) m.push({ id: "zoom", kind: "zoom", label: "Zoom", sub: `${Math.round(i.zoom * 100)}%` });
  m.push(MENU_FIND);
  if (i.web && i.openPdf) m.push(MENU_OPEN_PDF);
  m.push(MENU_SEP_4);
  // A blank tab or a built-in page has no address to copy.
  if (i.web && i.watchPage) m.push({ id: WATCH_PAGE_ITEM, label: i.watchPage, icon: "eye" });
  if (i.web && i.followSite) m.push(MENU_FOLLOW_SITE);
  if (i.web) m.push(MENU_COPY_LINK);
  m.push(i.closedCount === 0 ? MENU_REOPEN_DISABLED : MENU_REOPEN_ENABLED);
  if (i.web && i.print) m.push({ id: "menu:print", label: i.print, icon: "doc", shortcut: "Mod+P" });
  const rows = groupRows(i), groups: ToolbarMenuEntry[] = [];
  for (const key of Object.keys(MENU_GROUPS) as MenuGroupKey[]) {
    const own = rows[key];
    // A group of one is a press for nothing: its row stands by itself.
    if (own.length < 2) m.push(...own);
    else groups.push({ ...MENU_GROUPS[key], kind: "title", fold: true }, ...own);
  }
  if (groups.length) m.push(MENU_SEP_5, ...groups);
  const sets = i.sets ?? [], back = i.snoozed.length + sets.length;
  if (back) {
    m.push({ ...backGroup(back), kind: "title", fold: true });
    for (const t of i.snoozed.slice(0, 6)) m.push({ id: `unsnooze:${t.id}`, label: t.title.slice(0, 26), icon: "clock", sub: t.until });
    for (const set of sets) m.push({ id: `pageSet:${set.id}`, label: set.name.slice(0, 26), icon: "layers", sub: set.next });
    m.push(MENU_PAGE_SET);
  }
  // It cannot be undone, so it never waits inside a group.
  if (i.hasPrivateTabs) m.push(MENU_SEP_6, MENU_CLOSE_PRIVATE);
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
  // A page of the Browser's own has a fixed name; the tab may still carry the title of the page that was there before.
  const title = blank ? "" : (isInternal(i.url) ? pageTitle(i) : i.title).trim().slice(0, TOOLBAR_LIMITS.text);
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

// Shared data model. Pure types, used by the UI and the worker.
import type { SnoozeRepeat } from "@mini/types/snoozeRepeat";
import type { GivenPlace, MorePlace, Spot } from "./place";
import type { GroupFrom } from "./groupFrom";
import type { SnoozeBack, SnoozeChange } from "./snoozeChange";

export interface Tab {
  id: string;
  url: string;
  title: string;
  /**
   * A name the person gave this tab with "Rename tab…": shown instead of the page title wherever the tab is listed, kept across
   * navigation, restart and ordinary Undo close or Reopen until they clear it. Never on a private or agent tab.
   */
  name?: string;
  group?: string | null;
  pinned: boolean;
  private: boolean;
  agent: boolean;
  /** Who currently drives an agent tab. "person" = the person took over; agent actions are refused. */
  control?: "agent" | "person";
  /** With `control: "person"`: the person only paused the agent (Pause) rather than taking the page (Take over). */
  paused?: boolean;
  lastActive: number;
  sleeping?: boolean;
  /** Per-tab zoom factor (1 = 100%). */
  zoom?: number;
  /** Persisted per-tab audio preference, reapplied after a page moves or changes engines. */
  muted?: boolean;
  /**
   * Bumped by "try again" on a mute that failed or was never confirmed, from any Browser view: the view that runs the
   * page sends the same `muted` state again when it sees a new value (a request for an unchanged state is otherwise
   * sent once). Absent = 0.
   */
  muteAsk?: number;
  /** When the tab was opened (ms). Day places tabs on its time spine with it. */
  openedAt?: number;
  /** The tab that opened this one (link, pop-up, agent follow-up), so the sidebar can nest it. */
  parentId?: string | null;
  /** A live Peek page belongs to this pane only until promoted. Never restored from disk. */
  peek?: true;
  /**
   * Kin: the row in another app this tab was opened from (a link followed in a Terminal session, a pinned PDF or a pinned
   * file, handed over as `open.url` with the host-stamped sender; core/kinOpened.ts). Never on a private or agent tab.
   */
  openedBy?: { appId: string; id: string };
  /**
   * Kin: the tab this one is a copy of, when Passing paper's Copy opened it (`view.duplicate`, core/duplicate.ts): the id of the
   * tab in front of the view when the person pressed Copy, set by the Browser itself, never from the request. Published as a
   * `forked` link while that tab is open, so the copy reads "Copied from …". Never on a private or agent tab.
   */
  forkedFrom?: string;
  /** Hidden from every list until this time (ms); the tab then comes back. */
  snoozedUntil?: number | null;
  /**
   * The tab comes back again and again: a time on the wall and the days it holds for (@mini/types/snoozeRepeat). It stays on the
   * tab while the tab is open, and closing the open tab puts it away until its next time (tabActions.ts `closeTabOutcome`).
   */
  snoozeRepeat?: SnoozeRepeat | null;
  /**
   * The calendar day (`2026-12-28`) of a repeating tab's return, set only while it is snoozed until one of the rule's own times.
   * `snoozedUntil` was worked out in the time zone of that moment; the day keeps "9:00 on Monday" true after a trip (core/snooze.ts).
   */
  snoozeDay?: string;
  /** While snoozed: the tab waits for its page to change, and `snoozedUntil` is the latest it stays away (core/snoozeChange.ts). */
  snoozeChange?: SnoozeChange;
  /** Why a tab that waited for a change is back, and what changed. Gone once the person has put the line away or snoozes the tab again. */
  snoozeBack?: SnoozeBack;
  /** When the tab last came back from Snooze by the clock. News on the new tab page until the tab is looked at (startUpdates.ts). */
  backAt?: number;
  /** Where the person was on the page when it was snoozed, to be there again when it is back (snoozeSpot.ts). */
  snoozeSpot?: Spot;
  /**
   * Agent tabs: the run that drives the tab now, so its visits carry the run's name in History. `foundBy` (Kin): the chat
   * whose run that is, when the Agent may name it (core/kinFound.ts); the tab publishes it as a `found` link.
   */
  run?: { id: string; name?: string; foundBy?: { appId: string; id: string } };
  /**
   * The project profile the tab lives in (`project-<key>`, core/identity.ts); absent = the personal profile. Set when the tab
   * opens and never changed: a tab does not move between profiles. Never set on private or agent tabs.
   */
  profile?: string;
  /** Engine the person picked for this tab ("Reopen in Chromium"): `"system"` or an engine pack's id. Null/absent = the usual rules. */
  engine?: string | null;
  /**
   * Pins as places (core/place.ts): the page a pinned tab was pinned on, which it comes back to with "Back to …". Kept only on
   * a pinned tab that is neither private nor the agent's; `settleHome` adds and drops it as the pin changes. `spot` is where the
   * person was on that page when they last kept it (core/place.ts `Spot`), and `moved` says the page lost it when last opened.
   * `more` holds other places kept on the same page (two pins on one page are two places, at most `MAX_MORE_PLACES`), and
   * `gone` the one most recently forgotten, so Undo can bring it back for a short while.
   */
  home?: { url: string; title: string; spot?: Spot; moved?: boolean; more?: MorePlace[]; gone?: { place: MorePlace; at: number } };
  /**
   * Pins as places: the place this tab gave up last (unpinned, or swapped by "Pin this page instead"), kept on this device for a
   * minute so Mini's Undo can bring it back (core/place.ts `givePlace`). Never published; never on a private or agent tab.
   */
  given?: GivenPlace;
}

/**
 * A tab group. `autoNamed` is set only on a group the Browser named from its tabs (not renamed since): the name then follows the
 * tabs as they come and go. Absent on every other group, so groups saved before it keep the names they have. `team` is set on a
 * group that follows a tab group the team shares (core/teamGroups.ts): the ids of the team's pages it was handed, so that one the
 * person closed does not come back. `from` says what its links came from (Labs, Open links together; core/groupFrom.ts): set only by
 * the Browser when an app hands it links, never by an agent.
 */
export interface Group { id: string; name: string; color: string; collapsed: boolean; autoNamed?: true; team?: string[]; from?: GroupFrom }

/** A page of a set. `id` is the id of its tab, which it has again each time the set opens. */
export interface SetPage { id: string; url: string; title: string; profile?: string }

/**
 * A set of pages that opens by itself (core/pageSets.ts), as one tab group whose id it shares. `when` is the rule for the time and
 * `day` the calendar day it holds for next, kept instead of a moment so that it moves with the clock on the wall. `ready`: the day its
 * tabs were made for already, snoozed until the time. `opened`: when it last opened, and how many times in a row before that nobody
 * looked at it.
 */
export interface PageSet { id: string; name: string; color: string; pages: SetPage[]; when: SnoozeRepeat; day: string; ready?: string; opened?: { at: number; unread: number }; /** When its last time was found to be missed for good. */ missed?: number }

export interface TabsState {
  tabs: Tab[];
  groups: Group[];
  activeId: string | null;
  rev: number;
  /** Pages that open by themselves at a time the person chose (core/pageSets.ts). Never a private tab's. */
  sets?: PageSet[];
}

/**
 * One visit. `run` / `runName` say which agent run opened it (agent visits only; `runName` is the task's name when the
 * Agent sent one). `id` is the host history entry's id, set on entries that came from the host's history API (data-protection.md DP12).
 */
export interface HistoryEntry { url: string; title: string; visitedAt: number; by: "you" | "agent"; run?: string; runName?: string; id?: string; /** `project-<key>` (core/identity.ts); absent = personal. */ profile?: string; /** The workspace of a visit from the host, when it says one (Labs: History by workspace). Never in the Browser's own list, which is one workspace's. */ workspace?: string }

export interface BookmarkFolder { id: string; name: string }
export interface Bookmark {
  id: string; url: string; title: string; folder: string | null; addedAt: number;
  /** Saved from a private tab. Kept and listed here like any bookmark, but never handed to another app as a kept thing (core/kept.ts). Stays once set. */
  private?: true;
}
export interface BookmarksState { folders: BookmarkFolder[]; items: Bookmark[] }

export type TabStripMode = "auto" | "always" | "never";
export type SearchEngine = "duckduckgo" | "google" | "bing";
/** A search engine the person added: a plain name and an https address holding `%s` where the words go. */
export interface CustomSearch { name: string; template: string }
export type SearchChoice = SearchEngine | CustomSearch;
export interface Settings {
  searchEngine: SearchEngine;
  /** A search engine the person added (core/url.ts parseCustomSearch). Null = use searchEngine. */
  customSearch: CustomSearch | null;
  homePage: string;
  /** Show the first few Dashboard widgets under the new tab page's tiles (L2). Off hides the row and never asks the Dashboard. */
  startWidgets: boolean;
  sleepAfterMinutes: number;
  /** Most background pages kept open at once (tabManager.ts); the least recently used beyond it sleep. 0 = no limit. */
  maxLiveTabs: number;
  /** Tidy inactive tabs (core/tidy.ts): a tab unused for this many whole days counts as inactive. 0 = off (default), at most 365. */
  tidyAfterDays: number;
  /** Tidy inactive tabs by itself, once a day (autoTidy.ts). Off by default; it does nothing while `tidyAfterDays` is 0. */
  autoTidy: boolean;
  blockThirdPartyCookies: boolean;
  /** Warn before opening an address that looks like a fake of another site (core/linkSafety.ts). On by default. */
  linkSafety: boolean;
  /** Compact tab strip inside the Browser: `auto` shows it only while Mini's own sidebar is hidden. */
  tabStrip: TabStripMode;
  /** New tabs opened with no place named go under the pinned tabs instead of at the end. Links opened beside a tab, pop-ups, Duplicate, reopened tabs, peek, private and agent-panel tabs keep their place. */
  newTabsOnTop: boolean;
  /** A tab opened with no place named, while an ordinary tab in a group is active, joins that group (after its last tab). Wins over `newTabsOnTop`; private, peek, pinned and agent opens keep their place. */
  newTabsInGroup: boolean;
  /** Ask before a site rule ("Always open in Chromium") opens a tab in another engine. */
  askBeforeEngineSwitch: boolean;
  /** Flow BRW-33 (core/pdfLinks.ts): a PDF a link downloads opens in Reader, is offered, or is only kept as a download. */
  pdfLinks: "reader" | "ask" | "keep";
  /** Labs, Visible hands (core/hands.ts): press the agent's cursor to pause the run, and a short trail of its last targets. Off by default. */
  labsHands: boolean;
  /** Labs, Look again (core/lookAgain.ts): keep the Reader text of pages you visit on this device for 30 days. Off by default; off = nothing read or kept. */
  labsLookAgain: boolean;
  /** Labs, Ask from where it asked (core/prompts.ts): a permission is answered Allow once, Allow for this task or Don't allow, under the address. Off by default. */
  labsAskWhere: boolean;
  /** Labs, Gathered highlights (core/highlights.ts): mark passages in Reader and see them gathered beside the article. Off by default. */
  labsGathered: boolean;
  /** Labs, Pinch to shorten (ui/Reader.tsx, @mini/kit zoom): pinch an article in Reader to shorten it. Off by default. */
  labsZoom: boolean;
  /** Labs, Downloads land (core/landing.ts): a finished download lands as a card at the bottom of the pane, with a shelf of recent ones. Off by default. */
  labsDownloads: boolean;
  /** Labs, Typeset Reader (core/typeset.ts): Reader sets the article as a typeset page, notes in the margin, figures kept. Off by default. */
  labsTypeset: boolean;
  /** Labs, X-ray (core/xray.ts): site information lists the other sites this page sent requests to, as counts the engine keeps. Off by default. */
  labsXray: boolean;
  /** Labs, The web, rewritten for you (core/rewrite.ts, ui/Rewrite.tsx): in Reader, rewrite the article shorter, plainer or for a goal, every sentence tied to its source. Off by default. */
  labsRewrite: boolean;

  /** Labs, Point it out to the Agent (core/designPick.ts): pick a part of a page, write what should change, and hand it to the Agent as a draft. Off by default. */
  labsDesignPick: boolean;
  /** Labs, Open the code for this part (partcode/): on a page served from this computer, press a part and the Editor opens the lines that draw it. Off by default. */
  labsPartCode: boolean;
  /** Labs, Change the words on your page (pagewords/): on a page served from this computer, press words, type others, and the file that has them changes. Off by default. */
  labsEditWords: boolean;
  /** Labs, Change how it looks (pagelook/): on a page served from this computer, press a part and change its colors, sizes and corners; its style sheet changes. Off by default. */
  labsPageLook: boolean;
  /** Labs, Practice copy (core/practice.ts): build an action for a site on a copy of the page's fields and buttons, and save it as a recipe. Off by default. */
  labsPractice: boolean;
  /** Labs, Mark up a page (markup/): picture a page, number what to look at, cover what is private, and hand it on. Off by default. */
  labsMarkup: boolean;
  /** Labs, Make a how-to guide (guide/): record the steps of doing something on a site as a guide. Off by default. */
  labsGuide: boolean;
  /** Labs, Save what's on this page (collect/): pick the files and pictures a page holds and keep them in one folder. Off by default. */
  labsCollect: boolean;
  /** Say when a site can't be shown (frameRefused.ts, flow SET-39): when pages open in a frame, a site that refuses to be shown inside another page gets a note and a way to open it instead of a blank frame. On since it came out of Labs. */
  labsFrameRefused: boolean;
  /** Labs, Page checks (pagecheck/): record what you do on a page and run it again later as a check that passes or fails. Off by default. */
  labsPageChecks: boolean;
  /** Labs, Calls this page makes (pagecalls/): what a page asks its server for, which failed or were slow, and what one press caused. Off by default. */
  labsPageCalls: boolean;
  /** Labs, Controls for what's playing (player.ts, core/player.ts): the shell's top bar shows what plays in a tab that is not in front, with its controls. Off by default. */
  labsPlayer: boolean;
  /** Labs, Translate a page (translateLab.ts, pageTranslate.ts): the page's own words change into another language in place, through the person's model, when they press Translate. Off by default. */
  labsTranslate: boolean;
  /** The language pages were last translated into (a code such as `fr`). Empty: this device's language. */
  translateTo: string;
  /** Labs, Compare pages (core/compare.ts, comparePages.ts): what several open pages state, side by side, every value a way back to its place. Off by default. */
  labsComparePages: boolean;
  /** Labs, Say no to cookie notices (noticesLab.ts, notices.ts): Mini presses the site's own "no" in a cookie notice. Off by default. */
  labsNotices: boolean;
  /** Labs, Dark websites (darkPagesLab.ts, darkPages.ts): while Mini is dark, pages with no dark look of their own are shown dark. Off by default. */
  labsDarkPages: boolean;
  /** Labs, Fill in your details (detailsGate.ts, details.ts): a form's name, address, phone and email fields filled in one press. Off by default. */
  labsDetails: boolean;
  /** Labs, What links to this page (pageLinks.ts, core/pageLinks.ts): the bar counts the person's own things in other apps that link to the page in front. Off by default; off = no app is asked. */
  labsPageLinks: boolean;
  /** Labs, Add from a page (core/pageOffers.ts, pageOffers.ts): a page's event, recipe, contact, address or table, handed to the app that keeps it. Off by default. */
  labsPageOffers: boolean;
  /** Labs, Keep what you type (typedGate.ts, typed.ts): longer texts typed on pages are kept on this device for a while and offered back. Off by default. */
  labsTyped: boolean;
  /** Labs, Find pages by what they said (pageWordsLab.ts, pageWords.ts): the words of pages read are kept on this device, for History's search. Off by default. */
  labsPageWords: boolean;
  /** Labs, Hide parts of a site (hidePartsLab.ts, hideParts.ts): parts of a page the person pointed at stay hidden on that site. Off by default. */
  labsHideParts: boolean;
  /** Labs, Notes on a video (videoNotesGate.ts, videoNotes.ts): notes beside a long video, each with its time as the way back. Off by default. */
  labsVideoNotes: boolean;
  /** Labs, A link goes to the page you already have open (sameTab.ts, core/sameTab.ts): a link from another app shows the tab already on that page. Off by default. */
  labsSameTab: boolean;
  /** Labs, History by workspace (historyWhere.ts): History opens on the pages of this workspace, with every workspace one choice away. Off by default. */
  labsWorkspaceHistory: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  searchEngine: "duckduckgo",
  customSearch: null,
  homePage: "mini://newtab",
  startWidgets: true,
  sleepAfterMinutes: 3,
  maxLiveTabs: 8,
  tidyAfterDays: 0,
  autoTidy: false,
  blockThirdPartyCookies: true,
  linkSafety: true,
  tabStrip: "auto",
  newTabsOnTop: false,
  newTabsInGroup: false,
  askBeforeEngineSwitch: true,
  pdfLinks: "reader",
  labsHands: false,
  labsLookAgain: false,
  labsAskWhere: false,
  labsGathered: true,
  labsZoom: false,
  labsDownloads: true,
  labsTypeset: false,
  labsXray: false,
  labsRewrite: false,

  labsDesignPick: false,
  labsPartCode: false,
  labsEditWords: false,
  labsPageLook: false,
  labsPractice: false,
  labsMarkup: true,
  labsGuide: false,
  labsCollect: true,
  labsFrameRefused: true,
  labsPageChecks: false,
  labsPageCalls: false,
  labsPlayer: false,
  labsTranslate: false,
  translateTo: "",
  labsComparePages: false,
  labsNotices: false,
  labsDarkPages: false,
  labsDetails: false,
  labsPageLinks: false,
  labsPageOffers: false,
  labsTyped: false,
  labsPageWords: false,
  labsHideParts: false,
  labsVideoNotes: false,
  labsSameTab: false,
  labsWorkspaceHistory: false,
};

export const KV = {
  tabs: "browser.tabs",
  /** The tab each pane shows (paneFront.ts): ids only. */
  paneFront: "browser.paneFront",
  /** Private tabs live in their own key, wiped when a fresh Browser session starts. Never read by the worker. */
  private: "browser.private",
  history: "browser.history",
  bookmarks: "browser.bookmarks",
  /** What recent bookmark imports added (ids only), so Moving day can take one back. */
  bookmarkImports: "browser.bookmarkImports",
  /** Read later (core/readLater.ts): pages put aside to read. Never from private tabs, and no agent action reads it. */
  readLater: "browser.readLater",
  /** A few pages of Read later made ready at a time the person set (core/laterReady.ts). */
  laterReady: "browser.laterReady",
  /** Read later: whether saving a page closes its tab, and the order of the page. */
  readLaterPrefs: "browser.readLaterPrefs",
  /** Collections (core/collections.ts): one row for each collection, one for each card's small picture, and the one used last. Never from private or agents' tabs, and no agent action reads them. */
  collection: "browser.collections/c/",
  collectionPicture: "browser.collections/p/",
  collectionPrefs: "browser.collectionsPrefs",
  /** Site searches (core/siteSearch.ts): the sites the address field can search, and the hosts taken off the list. Never from private tabs. */
  siteSearches: "browser.siteSearches",
  settings: "browser.settings",
  /** Last main-view instance the person interacted with. */
  focus: "browser.focus",
  /** When (ms) the person pressed Stop on an agent tab, and the task it was (`AgentStop`, agentStop.ts); that task is refused for a while after. */
  agentStop: "browser.agentStop",
  /** Offer to save a login (loginSave.ts): sites the person marked "Never for this site". Hosts only. */
  loginSaveNever: "browser.loginSave.never",
  /** Offer to save a login: per site, the sign-in names Vault said it holds. Never a password, never from a private tab. */
  loginSaveKnown: "browser.loginSave.known",
  readerPrefs: "browser.readerPrefs",
  /** Labs, Gathered highlights (core/highlights.ts): passages marked in Reader, by page. Never from private tabs. */
  highlights: "browser.highlights",
  /** Which main view holds the page of each tab, so two Browser views never both place the same page. */
  owners: "browser.owners",
  /** The last local day the automatic tidy ran, per workspace: `{ day: "YYYY-MM-DD", by: view instance }` (autoTidy.ts). */
  autoTidy: "browser.autoTidy",
  /** The tellings of an engine's last day (engines/age.ts) the person closed: `<engine>@<version>:<soon|last>`, newest last. */
  engineAgeClosed: "browser.engineAgeClosed",
  /** Recent downloads (never from private tabs). */
  downloads: "browser.downloads",
  /** Labs, Downloads land: the ids of downloads taken off the shelf (ids only, never names or paths; never private rows). */
  downloadShelf: "browser.downloadShelf",
  /** Site icons by host: small data URLs the sidebar shows. */
  icons: "browser.icons",
  /** Tiny page thumbnails by tab (Stacks piles). */
  thumbs: "browser.thumbs",
  /** Labs, X-ray cuts (xrayCuts.ts): per page site, the other sites its pages load nothing from. Never from private tabs. */
  xrayCuts: "browser.xrayCuts",
  /** Labs, X-ray: page sites whose cuts are paused, the list kept for when they resume (xrayCuts.ts). Never from private tabs. */
  xrayPaused: "browser.xrayPaused",
  /** Labs, X-ray: sites cut on every site, not just one (xrayCuts.ts). Never from private tabs. */
  xrayEverywhere: "browser.xrayEverywhere",
  /** Labs, X-ray: per page site, the sites cut on every site that its pages may still load from (xrayCuts.ts). Never from private tabs. */
  xrayLetThrough: "browser.xrayLetThrough",
  /** Remembered permission answers by origin. */
  sitePerms: "browser.sitePerms.v2",
  /** Labs, Ask from where it asked: where on the page each remembered answer asked from (a control's name or a frame's site), by the same keys. */
  askFrom: "browser.askFrom",
  /** Labs, Ask from where it asked: the kinds (camera, microphone, location, screen) macOS has already asked Mini about. Kinds only. */
  askSystem: "browser.askSystem",
  /** Recently closed tabs, newest first (B1b), for Shift+Cmd+T. Never from private or agent tabs. */
  closed: "browser.closed",
  /** Labs, Projects (core/projectTabs.ts): closed pages of the person's projects, as they were. Never from private or agent tabs. */
  projectTabs: "browser.projectTabs",
  /** The engine Mini browsed with when this view last looked (the host's core setting `browser.engine` is not readable by apps). */
  engine: "browser.engine",
  /** Project profiles (core/identity.ts `ProjectProfile[]`). */
  profiles: "browser.profiles",
  /** The identity new tabs use (`personal` or `project-<key>`), per Browser, kept across reopening Mini. */
  newTabProfile: "browser.newTabProfile",
  /** Site rules: host -> engine ("Always open meet.google.com in Chromium"). */
  siteEngines: "browser.siteEngines",
  /** ENG-06: site rules the person answered "Always open … in …" on the question for: host -> that engine. No question for them. */
  siteEnginesAlways: "browser.siteEnginesAlways",
  /** BRW-06: zoom by site (host name → factor; 100% is no entry). Never from private or agent tabs (siteZoom.ts). */
  siteZoom: "browser.siteZoom",
  /** Labs, Translate a page: languages not to offer, the last few translated into, and that the tip was shown. Never a page. */
  translate: "browser.translate",
  /** Mute by site (host name → true). Never from private or agent tabs (siteMute.ts). */
  siteMute: "browser.siteMute",
  /** Labs, Say no to cookie notices (notices.ts): how many were answered and the sites left alone. Nothing from a private tab. */
  notices: "browser.notices",
  /** Labs, Dark websites: sites that always show as they made themselves (host name → true). Never from private or agent tabs (darkPages.ts). */
  plainSites: "browser.plainSites",
  /** Labs, Live cards for websites (siteCards.ts): the person's cards (sites, names and places on a page, never what was read) and the ready-made ones turned off. */
  siteCards: "browser.siteCards",
  /** Labs, Live pieces (pieces/pieces.ts): the parts of pages in the sidebar or on a site's page (addresses and places, never what a page says). */
  pieces: "browser.pieces",
  /** Labs, Live cards for websites (cardOffer.ts): when Mini last suggested a card, how that went, and marks of the pages it was turned down for. No address. */
  cardOffers: "browser.cardOffers",
  /** Offers to watch a page (core/watchOffer.ts): when Mini last asked, how many in a row nobody took, whether it is off, and marks of pages not to ask about. No address. */
  watchOffers: "browser.watchOffers",
  /** Labs, Compare pages (comparePages.ts): the comparisons the person made, with the pages' addresses and the values read last. Never from private or agent tabs. */
  comparePages: "browser.comparePages",
  /** Labs, Fill in your details (details.ts): the person's own name, address, phone and email, by set. Read only while they look at them; no agent action, widget or message reads it. */
  details: "browser.details",
  /** Jobs from the address field (jobs.ts): what the person asked Mini to do on the web, the answers and the pages they came from. Never from private tabs; no agent action reads it. */
  jobs: "browser.jobs",
  /** Labs, Keep what you type (typed.ts): not one key but a prefix, one key for each box the person typed in, 14 days at most (manifest `retention`). Never from private or agent tabs; no agent action, widget or message reads it. */
  typedPrefix: "browser.typed.",
  /** The same: sites nothing typed is kept from (host name → true). */
  typedSites: "browser.typedOff",
  /** Labs, Hide parts of a site (hideParts.ts): the parts the person hid, by site: what the site calls each and its first words. Never from private or agent tabs. */
  hiddenParts: "browser.hiddenParts",
  /** Labs, Notes on a video (videoNotes.ts): the pages with notes, the speed of each site, and whether the video waits. Nothing of a private tab. */
  videoNotes: "browser.videoNotes",
  /** The same: one key for each page's notes (by a hash of its address), and one for each picture (by the note's id). No agent action, widget or message reads them. */
  videoNotesPage: "browser.videoNotes.page.",
  videoNotesPicture: "browser.videoNotes.picture.",
  /** Pages agents can only read (site and path, no query). Never from private tabs (agentReadPages.ts). */
  agentReadPages: "browser.agentReadPages",
  /**
   * Agent storage (agentStorage.ts): not one key but a prefix. Each site keeps its own key, `browser.agentStorage.<origin>`,
   * so listing this prefix lists every site that has agent storage. Never written from private tabs.
   */
  agentStoragePrefix: "browser.agentStorage.",
  /** Labs, Projects (projectTrail.ts): a prefix, one key for each project, with the addresses of the pages that belong to it. Addresses only; never from private or agent tabs. */
  projectTrailPrefix: "browser.projectTrail.",
  /** Labs, Projects: whether the person's lists last showed only the project they were in. */
  projectOnly: "browser.projectOnly",
  /** Labs, History by workspace: whether History last showed every workspace, for this one. */
  historyEverywhere: "browser.historyEverywhere",
} as const;

export const HISTORY_CAP = 5000;
export const GROUP_COLORS = ["#2f6fe4", "#178542", "#c2477d", "#8a5cd6", "#d9822b", "#2b8fbd"];

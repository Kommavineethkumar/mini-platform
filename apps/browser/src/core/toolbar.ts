// What the Browser tells the shell's top band about itself (docs/design/browser-chrome-in-topbar.md). Pure: the state and the menu are
// built from plain inputs, so the same facts that drew the in-pane bar draw the band's, and a test can pin them.
import { TOOLBAR_LIMITS } from "@mini/types/toolbar";
import type { ToolbarItem, ToolbarMenuEntry, ToolbarState, ToolbarSuggestion } from "@mini/types/toolbar";
import type { Suggestion } from "./suggest";
import { completion } from "./suggest";
import { fieldText, securityOf } from "./url";
import { LOOK_AGAIN_LABEL, LOOK_AGAIN_TITLE } from "./lookAgain";

/** The `toolbar.item` id the band sends when its Reload is Look again (the same as the Browser's own button: reload, then show changes). */
export const LOOK_AGAIN_ITEM = "lookAgain";
/** The `toolbar.item` id the band's change chip sends: open (or close) the diff panel, as the Browser's own chip does. */
export const LOOK_AGAIN_CHANGES_ITEM = "lookAgainChanges";
/** The `toolbar.item` id the band sends for a press on the lens ring: the Engine options item, which opens the lens while it is on. */
export const LENS_ITEM = "engine";
/** The `toolbar.item` id of the extension-shaped hole (Labs): the band's piece on a store listing; a press opens its panel. */
export const EXT_HOLE_ITEM = "exthole";
/** The `toolbar.item` id of the saved-login offer (flow BRW-31): shown while a sign-in field has focus; a press lists the Vault's logins. */
export const LOGIN_OFFER_ITEM = "vaultLogin";
/** The `toolbar.item` id of Kept About This Page in the band's menu: opens Notes' panel about the tab in front (keptAbout.ts). */
export const KEPT_ABOUT_ITEM = "menu:keptAbout";
/** The `toolbar.item` id of Pin this place (Gravity, Labs; core/pagePlace.ts `toolbarPlaceStep`): a press runs the page menu's own step. */
export const PLACE_ITEM = "pinPlace";

export interface ToolbarInput {
  tabId?: string | null;
  url: string;
  title: string;
  color?: string;
  isPrivate: boolean;
  agentHeld: boolean;
  agentDriving: boolean;
  web: boolean;
  /** `pages[tab].canBack` and `canForward`: false = known not to be possible, undefined = unknown (allowed). */
  canBack?: boolean;
  canForward?: boolean;
  loading: boolean;
  engineBadge?: string;
  engineName: string;
  tabCount: number;
  bookmarked: boolean;
  reader: "off" | "loading" | "ready";
  zoom: number;
  downloadsBusy: number;
  downloadsUnseen: number;
  closedCount: number;
  inspectable: boolean;
  standalone: boolean;
  canShare: boolean;
  /** A live walkthrough is already running here, so starting or joining another is not offered. */
  walkthroughOn: boolean;
  /** Point it out to the Agent (Labs) is on and this tab may be read: not private, not held by an agent. */
  designPick?: boolean;
  /** Flow BRW-22: this tab's page may be pictured for the person (core/regionLasso.ts `canLassoRegion`): the menu offers Lasso a region. */
  lassoRegion?: boolean;
  /** Snooze: offered for a tab the person owns. */
  canSnooze: boolean;
  snoozed: { id: string; title: string; until: string }[];
  hasPrivateTabs: boolean;
  /** The shell carries this view's bar (and tab strip): reported back so the shell can tell whether it was heard. */
  hosted: boolean;
  hostedTabs: boolean;
  tabStrip?: ToolbarState["tabStrip"];
  /** Look again (Labs) is what Reload does on this page (src/lookAgain.ts `hasKeptReading`): the band says so in Reload's place. */
  lookAgain?: boolean;
  /** Look again (Labs) found changes the person has not looked at (src/lookAgain.ts `noteFor`): the chip's sentence, how many, and
   *  whether its panel is open. The band draws the chip by the address pill while it carries the bar. */
  changes?: { label: string; count: number; open: boolean };
  /** Engine as a lens (Labs) is on and this is a web page (src/lens.ts `lensView`): which engine draws it and the ring's sentence.
   *  The band rings the address pill while it carries the bar; a press sends the Engine options item, which opens the lens. */
  lens?: { kind: "builtin" | "webkit" | "chromium"; name: string; label: string; site: boolean };
  /** The extension-shaped hole (Labs) is on and this tab shows a store listing (src/extHole.ts `holeLink`): the piece's sentence, and
   *  the name of what fills it once "Use this" was pressed. The band shows it as a page item; a press opens the Browser's panel. */
  extHole?: { label: string; filled?: string };
  /** Flow BRW-31: a sign-in field has focus on this page (src/loginOffer.ts): the band shows "Use saved login" for the site. */
  loginOffer?: { host: string };
  /** The tab's identity (core/identity.ts `labelOf`): non-personal profiles stay visible by default. Absent = not drawn. */
  identity?: { label: string; detail: string; kind: string };
  /** Gravity (Labs) is on and this tab offers a place step (core/pagePlace.ts `toolbarPlaceStep`): the pin button's words, and
   *  whether the tab is pinned at its place (drawn pressed). Absent: no pin button. */
  place?: { label: string; active: boolean };
}

const IDENTITY_ICON: Record<string, string> = { personal: "user", project: "folder", agent: "agent", private: "eyeoff" };
const SNOOZE: [string, string][] = [["tonight", "Tonight"], ["tomorrow", "Tomorrow"], ["nextweek", "Next week"]];
const PAGE_ACTIONS: [string, string, string][] = [
  ["askPage", "agent", "Ask Agent about Page"], ["notePage", "file", "Save Page to Notes"], ["recipe", "play", "Run Recipe on Page…"],
  ["askSelection", "agent", "Ask Agent about Selection"], ["noteSelection", "file", "Save Selection to Notes"], ["editor", "code", "Open Selection in Editor"], ["speak", "play", "Read Selection Aloud"],
];

export function toolbarItems(i: ToolbarInput): ToolbarItem[] {
  const pct = Math.round(i.zoom * 100);
  const list: ToolbarItem[] = [];
  if (i.identity) {
    list.push({
      id: "identity",
      name: "Profile",
      title: `Profile: ${i.identity.label}`.slice(0, 120),
      icon: IDENTITY_ICON[i.identity.kind] ?? "user",
      default: i.identity.kind === "personal" ? "menu" : "band",
      text: i.identity.label.slice(0, 16),
      shortcut: "Mod+Alt+P",
    });
  }
  list.push({ id: "menu:newTab", name: "New tab", title: "New tab", icon: "plus", default: "menu", shortcut: "Mod+T" });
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
  const downloads: ToolbarItem = { id: "downloads", name: "Downloads", title: i.downloadsBusy ? `Downloads, ${i.downloadsBusy} in progress` : "Downloads", icon: "download", default: i.downloadsBusy || i.downloadsUnseen ? "band" : "menu" };
  if (i.downloadsBusy) downloads.dot = "busy"; else if (i.downloadsUnseen) downloads.dot = "new";
  list.push(downloads);
  const reader: ToolbarItem = { id: "reader", name: "Reader mode", title: i.reader === "off" ? "Reader mode" : "Leave reader mode", icon: "reader", default: i.reader === "off" ? "menu" : "band", shortcut: "Mod+Shift+R" };
  if (i.reader !== "off") reader.active = true;
  if (!i.web) reader.disabled = true;
  list.push(reader);
  list.push({ id: "readerSettings", name: "Reader settings", title: "Reader settings", icon: "reader", default: "band", text: "Reader", live: i.reader === "ready" });
  list.push({ id: "zoom", name: "Zoom", title: `Zoom ${pct} percent. Reset zoom`, icon: "search", default: "band", text: `${pct}%`, live: i.web && i.zoom !== 1 });
  list.push({ id: "engine", name: "Engine options", title: "Engine options", icon: "cpu", default: "menu", text: i.engineName.slice(0, 16) });
  if (i.loginOffer) {
    list.push({ id: LOGIN_OFFER_ITEM, name: "Saved login", title: `Fill a saved login for ${i.loginOffer.host} from Vault`.slice(0, 120), icon: "key", default: "band", text: "Use saved login" });
  }
  if (i.extHole) {
    const ext: ToolbarItem = { id: EXT_HOLE_ITEM, name: "Extension hole", title: i.extHole.label.slice(0, 120), icon: "puzzle", default: "band", text: (i.extHole.filled ?? "Extension").slice(0, 16) };
    if (!i.extHole.filled) ext.hollow = true;
    list.push(ext);
  }
  return list;
}

export function toolbarMenu(i: ToolbarInput): ToolbarMenuEntry[] {
  const reopen: ToolbarMenuEntry = { id: "menu:reopen", label: "Reopen closed tab", icon: "history", shortcut: "Mod+Shift+T" };
  if (i.closedCount === 0) reopen.disabled = true;
  const m: ToolbarMenuEntry[] = [
    { id: "menu:newPrivate", label: "New private tab", icon: "eyeoff", shortcut: "Mod+Shift+N" },
    reopen,
    { id: "s1", kind: "sep" },
    { id: "menu:history", label: "History", icon: "history" },
    { id: "menu:bookmarks", label: "Bookmarks", icon: "bookmark" },
    { id: "s2", kind: "sep" },
  ];
  if (i.web) m.push({ id: "zoom", kind: "zoom", label: "Zoom", sub: `${Math.round(i.zoom * 100)}%` });
  m.push({ id: "menu:copyLink", label: "Copy link", icon: "link" });
  if (!i.standalone) {
    const share: ToolbarMenuEntry = { id: "menu:share", label: "Share page…", icon: "send" };
    if (!i.canShare) share.disabled = true;
    const wt: ToolbarMenuEntry = { id: "menu:walkthrough", label: "Live walkthrough…", icon: "users" };
    if (i.walkthroughOn) wt.disabled = true;
    m.push(share, wt);
  }
  m.push({ id: "menu:openSystem", label: "Open in system browser", icon: "popout" });
  if (i.web && !i.standalone) m.push({ id: "menu:popElement", label: "Pop out part of page…", icon: "popout" });
  if (i.web && !i.standalone && i.designPick) m.push({ id: "menu:designPick", label: "Point out part of page to the Agent…", icon: "send" });
  if (i.web && i.lassoRegion) m.push({ id: "menu:lassoRegion", label: "Lasso a region…", icon: "window" });
  m.push({ id: "menu:find", label: "Find in page", icon: "search", shortcut: "Mod+F" });
  if (i.web) {
    for (const [id, icon, label] of PAGE_ACTIONS.slice(0, 3)) m.push({ id: `page:${id}`, label, icon });
    // Kept About This Page sits with the page's actions, as in the Browser's own menu (ui/PageActions.tsx).
    m.push({ id: KEPT_ABOUT_ITEM, label: "Kept About This Page", icon: "note" });
    for (const [id, icon, label] of PAGE_ACTIONS.slice(3)) m.push({ id: `page:${id}`, label, icon });
  }
  if (i.inspectable) {
    m.push({ id: "menu:inspect", label: "Developer Tools", icon: "code", shortcut: "Mod+Alt+I" });
    m.push({ id: "menu:inspectPick", label: "Inspect Element…", icon: "code", shortcut: "Mod+Shift+C" });
  }
  if (i.canSnooze) {
    m.push({ id: "s3", kind: "sep" }, { id: "t1", kind: "title", label: "Snooze this tab" });
    for (const [id, label] of SNOOZE) {
      m.push({ id: `snooze:${id}`, label, icon: "clock" });
    }
  }
  if (i.snoozed.length) {
    m.push({ id: "s4", kind: "sep" }, { id: "t2", kind: "title", label: `Snoozed (${i.snoozed.length})` });
    const lim = Math.min(6, i.snoozed.length);
    for (let j = 0; j < lim; j++) {
      const t = i.snoozed[j];
      if (!t) continue;
      m.push({ id: `unsnooze:${t.id}`, label: t.title.slice(0, 26), icon: "clock", sub: t.until });
    }
  }
  if (i.hasPrivateTabs) m.push({ id: "s5", kind: "sep" }, { id: "menu:closePrivate", label: "Close all private tabs", icon: "eyeoff", danger: true });
  return m;
}

export function toolbarState(i: ToolbarInput): ToolbarState {
  const blank = !i.url || i.url === "mini://newtab";
  const state: ToolbarState = {
    v: 1,
    url: i.url,
    text: blank ? "" : fieldText(i.url),
    security: i.url ? securityOf(i.url) : "none",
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
  if (i.lookAgain && i.web && !i.loading) state.reload = { id: LOOK_AGAIN_ITEM, label: LOOK_AGAIN_LABEL, title: LOOK_AGAIN_TITLE, dot: true };
  // The change chip: where the Browser's own bar would show it (a web page with unseen changes), not while the page loads.
  const ch = i.changes;
  if (ch && i.web && !i.loading && ch.count > 0 && ch.label.trim()) {
    state.changes = { id: LOOK_AGAIN_CHANGES_ITEM, label: ch.label, count: Math.min(9999, Math.round(ch.count)) };
    if (ch.open) state.changes.open = true;
  }
  // The lens ring: where the Browser's own address field would wear it (a web page), loading or not, since the engine is known.
  const lens = i.lens;
  if (lens && i.web && lens.name.trim() && lens.label.trim()) {
    state.lens = { id: LENS_ITEM, kind: lens.kind, name: lens.name, label: lens.label };
    if (lens.site) state.lens.site = true;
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

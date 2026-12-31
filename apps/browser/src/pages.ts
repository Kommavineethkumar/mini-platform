// Page hosting: native webviews placed over a measured container (host.webview), or an <iframe> fallback.
//
// Which one is not guessed from error codes: the host says what it is (`GET /api/v1/status` → `role`). A desktop
// window always gets native pages (a refused `create` is shown as an error, never swapped for an iframe); any other
// host (`mini serve`, a plain browser, headless Chrome) gets the iframe fallback.
import { computed, effect, signal, untracked } from "@preact/signals";
import { forgetPageSharing, handleSharing, sharing } from "./pageSharing";
import { aheadTabs, putAway } from "./aheadTabs";
import { noteSnoozeLoaded } from "./snoozeSpot";
import { audible, forgetPageAudio, handleAudible, handleMuteState, mutePage, muteStatus, pollPageAudio, syncPageAudio, type AudioPollView, type MuteStatus } from "./pageAudio";
export { audible, muteStatus } from "./pageAudio";
export { sharing } from "./pageSharing";
import { createProgressGate } from "./progressGate";
import { TOOLBAR_LIMITS } from "@mini/types/toolbar";
import { findCountScript, clearFindScript, pageColorScript } from "./core/scripts";
import { READER_FETCH_SCRIPT, TYPESET_FETCH_SCRIPT, extractFromHtml, figuresScript, figuresWanted, readFigures, withFigures, type Article } from "./core/reader";
import { OWNER_TTL, canPlace, claim, heartbeat, lostTabs, ownerOf, supersedes, type Owners } from "./core/ownership";
import { paneBudget } from "./core/pageBudget";
import { dueAt, parsePrompt, permissionKey, permissionPhrase, type Prompt } from "./core/prompts";
import { restingForPlayer } from "./playerGate";
import { cardInSight } from "./cardInSight";
import { DEFAULT_MAX_LIVE_TABS, FORM_CHECK_MS, FORM_DIRTY_SCRIPT, createTabManager, effectiveMaxLiveTabs, pressureLevelOf, resourceSignalsOf, type LifeView } from "./tabManager";
import { markUnseen, quiet, unseen } from "./unseen";
import { hostOf, isInternal, isWebUrl } from "./core/url";
import { pictureSize } from "./core/designPick";
import { createLasso, cropBox, type LassoState, type PageRect } from "./lasso";
import { seamPassages, withPassage } from "./seamPassage";
import { KV, type Tab } from "./core/types";
import { findTab, tabSummary } from "./core/tabs";
import { wakeNote, worthRestoring, type ScrollAt } from "./core/sleepWake";
import { MiniApiError, type Bounds } from "@mini/sdk";
import { dropThumbs, maybeCapture, trimThumbs } from "./thumbs";
import { fetchIcon } from "./icons";
import { followable, followIcons, iconMayChange, startTabIcons, tabIcons, type IconPage } from "./tabIcons";
import { downloads, dropExpiredPrompts, dropTabPrompts, failDownloadsFor, isCancellationEvent, letDownloadsGo, noteDownload, permitFor, prompts, queuePrompt, quietToast, rememberedAnswer, settlePrompt, sitePerms } from "./live";
import { forgetNotes, noteForAgent } from "./agentNotes";
import { allowedForTask, askWhereOn, endFinishedTasks, noteAnsweredAsBefore } from "./askWhere";
import { followPopupEvent, notePopup } from "./askPopup";
import { noteDownloadStart } from "./askDownload";
import { noteTrailSaved } from "./projectTrail";
import { endPopupOpenerMarks } from "./askPopupMarks";
import { endPageMarks } from "./askPageMarks";
import { endBeforeMarks, markAsBefore } from "./askBeforeMarks";
import { askingLines } from "./askPulse";
import * as miniEnv from "./mini";
import { hostRole, iframeRect, isVisible, mini, refreshRect, standalone, viewInstance } from "./mini";
import { setPageInFront } from "./pageNotice";
import { occlusionHolders, setLocalOcclusion } from "./shell";
import { onEngineGrab, refreshFrame, setEngineHandsCheck } from "./overlay";
import { onMarkPressed } from "./highlightsLive";
import { askPageMenu } from "./pageMenuAsked";
import { forgetTabRead, noteLoaded, readOnGoing, startLookAgain } from "./lookAgain";
import { startKeptMarks } from "./lookAgainMarks";
import { pageLeftBy, startPageSignIns } from "./lookAgainPageSignIn";
import { notePlaceLoaded } from "./placeSpot";
import { PageLoads } from "./pageLoads";
import { canBack, canForward, step, trailAt, visit, type Trail } from "./core/trail";
import { wv, type AnchorArgs, type InspectOptions, type NavigationResult, type WebviewEvent } from "./webview";
import { activeTab, dispatch, history, noteTitle, noteVisit, settings, tabs, uid } from "./state";
import { loadErrorFailed, noteCrash, STOPPED_BY_YOU } from "./core/pageFailure";
import { engineFailureText, needsAsk, returnsEvalValues, ruleHostOf, shortName, siteOf, type AskFor, type EngineKind, type Target } from "./engines/model";
import { acceptedSite, acceptSite, alwaysOpen, alwaysSite, currentEngine, decline, declinedFor, engineById, enginesSettled, forgetTab, siteRules, targetFor } from "./engines/registry";
import { blockedTabs, blockFor, downloadVerdict, enforceTab, forgetBlocked, orgPolicy } from "./orgPolicy";
import { forgetLinkTab, forgetWarned, stopTab, warnedTabs } from "./linkWarn";
import { darkPending, darkStart } from "./darkPagesLab";
import { holdStart } from "./hidePartsLab";
import { forgetFrame, noteFrameLoad, readFrameDocument } from "./frameRefused";
import { waitFor } from "./sitesWait";
import { closeSurface, openSurface, setCursor, startFrames, surfaceOf } from "./engines/offscreen";
import { identityOf, storeOf } from "./core/identity";
import { heldTabs as profileHeld, holdIfProfileMissing, projectsSupported } from "./profileState";
import { AtomicUnsupportedError, CommitUncertainError, FencedError, HANDOFF_LEASE_MS, beginTransition, claimHolder, hostKv, ownTxn, readRecord, storedOwners, strandedMarker, type Transition } from "./handoffClaim";

export type Mode = "unknown" | "native" | "iframe";
export interface PageInfo {
  wvId?: string;
  loading: boolean;
  failed?: string;
  /** Another Browser view holds this tab's page; this one shows a card instead of placing it a second time. */
  elsewhere?: boolean;
  /** From `navigated` events when the host sends them (CR B3c); undefined = unknown, the buttons stay enabled. */
  canBack?: boolean;
  canForward?: boolean;
  /** A load of a new address that the site has not answered yet: no address, title or document has come back. */
  unanswered?: boolean;
  /** Where the tab was before the address that has not answered yet; what a file's address gives back (see `fileInstead`). */
  before?: string;
  /** Why that address had not opened either, so a file's address gives the note back too, not the engine's own page of an error. */
  beforeFailed?: Pick<PageInfo, "failed" | "failedEngine">;
  /** The person stopped an address before its site answered, so nothing of it is open. */
  stopped?: boolean;
  /** When the current load began (ms) and the host's own progress 0..1 when it reports one. */
  loadStart?: number;
  /** Local sequence for observed document load completions, separate from timing and address changes. */
  loadCompletion?: number;
  progress?: number;
  color?: string;
  /** The engine this page runs in (`"system"` or a pack id) and how it reaches the screen. Absent: the host's default, a native view. */
  engine?: string;
  adapter?: EngineKind;
  /** A site rule wants this tab in another engine and the person has not answered yet; no page is open. */
  askEngine?: AskFor;
  /** The engine a page is being opened in, while that takes a while (an engine that starts a program, like Chromium). */
  starting?: string;
  /** The engine that could not open this page (`failed` says why): the card then offers Built-in for this tab. */
  failedEngine?: string;
}

const NEW_TAB = "mini://newtab";

export const mode = signal<Mode>(standalone ? "iframe" : "unknown");
export const pages = signal<Record<string, PageInfo>>({});
/** URL each iframe should load (iframe mode). Only changes on explicit navigation. */
export const iframeSrc = signal<Record<string, string>>({});
export const visible = signal(isVisible());
/** True while the app draws over the page area (internal page, reader mode); the native view stays hidden. */
export const cover = signal(false);

let container: HTMLElement | null = null;
let ro: ResizeObserver | null = null;
const wvToTab = new Map<string, string>();
const loadVersion = new Map<string, number>();
/** The page (webview id) of each tab whose first address is in History already. */
const firstVisit = new Map<string, string>();

/**
 * Record the page a tab was opened at. The built-in engine reports an address only when it changes, so a page opened straight in a
 * new tab starts loading without ever saying "navigated". Once a page; and not when a tab that was asleep, moved or restored makes
 * its page again, because its visit has been recorded since the tab was opened. A page the Browser paints itself always says it.
 */
function noteFirstVisit(tab: Tab, wvId: string, url: string) {
  if (firstVisit.get(tab.id) === wvId) return;
  firstVisit.set(tab.id, wvId);
  const since = tab.openedAt ?? tab.lastActive;
  if (!history.peek().some((h) => h.url === url && h.visitedAt >= since)) noteVisit(tab, url);
}
const bumpLoad = (id: string) => loadVersion.set(id, (loadVersion.get(id) ?? 0) + 1);
// Commands awaiting their first load event cannot be settled by an idle host snapshot.
const pendingLoads = new Map<string, Set<symbol>>();
const beginLoad = (id: string) => { const token = Symbol(); const pending = pendingLoads.get(id) ?? new Set<symbol>(); pending.add(token); pendingLoads.set(id, pending); return token; };
const endLoad = (id: string, token: symbol) => { const pending = pendingLoads.get(id); pending?.delete(token); if (!pending?.size) pendingLoads.delete(id); };
const creating = new Map<string, Promise<void>>();
/** The page generation each of those began in: closing the tab's page meanwhile means that what is being made is thrown away. */
const createdIn = new WeakMap<Promise<void>, number>();
const closing = new Map<string, Promise<void>>();
const frames = new Map<string, HTMLIFrameElement>();
const loads = new PageLoads();
/** When each tab was last sent somewhere, or its page said it was loading: what was asked before that is the old document's. */
const loadBegan = new Map<string, number>();
// A tab's page generation: bumped when its page is closed or detached, so a create still in flight knows it is stale. Every value
// comes from one rising counter and a tab's first is taken when read, so dropping a closed tab's entry can never make an old one match.
const pageEpoch = new Map<string, number>();
let epochSeq = 0;
const bumpEpoch = (tabId: string) => { pageEpoch.set(tabId, ++epochSeq); };
const epochOf = (tabId: string) => { let e = pageEpoch.get(tabId); if (e === undefined) { e = ++epochSeq; pageEpoch.set(tabId, e); } return e; };
/** The page waiting for a tab that another page opened: the tab takes it instead of making one (`newWindow` with `popup`). */
const openedPages = new Map<string, { popup: string; engine: string }>();
const earlyEvents = new Map<string, WebviewEvent[]>();
let pendingCreates = 0;
export const inspectedTabs = new Set<string>();
export const owners = signal<Owners>({});
/** Scroll positions to put back once a reopened page has loaded. */
/** `create`'s `project`: a tab in a project profile opens in that project's own engine store (core/identity.ts). */
export function projectArg(tab: Pick<Tab, "private" | "agent" | "profile">): { project?: string } {
  const id = identityOf(tab);
  return id.kind === "project" ? { project: id.key } : {};
}

const scrollRestore = new Map<string, { x: number; y: number }>();
/**
 * Flow BRW-29: a tab that went to sleep in this view, with where its page was scrolled (null when at the top or unread). Kept apart
 * from `scrollRestore` because closing the page clears that; moved there when the tab's page is made again (`ensurePage`).
 */
const sleptAt = new Map<string, ScrollAt | null>();
/** Tabs whose page is being made again after sleeping: true when a scroll position is to be restored. Read once it has loaded. */
const waking = new Map<string, boolean>();
/** The third-party cookie setting as the host spells it (CONTRACT § 3.1.1). */
export const cookiePolicy = (): "allow" | "block" => (settings.value.blockThirdPartyCookies ? "block" : "allow");
const isRemoteHost = (): boolean => {
  try {
    const h = typeof location !== "undefined" ? location.hostname.toLowerCase() : "";
    if (h && h !== "localhost" && !h.endsWith(".localhost") && !/^127\./.test(h) && h !== "[::1]") return true;
    const hu = mini.hostUrl;
    if (!hu || !hu.startsWith("https://")) return false;
    const u = new URL(hu);
    const hn = u.hostname.toLowerCase();
    return hn !== "localhost" && !hn.endsWith(".localhost") && !/^127\./.test(hn) && hn !== "[::1]";
  } catch { return false; }
};
const dpr = () => (isRemoteHost() ? 1 : Math.min(2, (typeof window !== "undefined" && window.devicePixelRatio) || 1));
/** What was last sent for each native view, so layout churn does not turn into host calls. */
interface SentBounds { x: number; y: number; w: number; h: number; scale: number; radius: number }
const sentBounds = new Map<string, SentBounds>();
const toSent = (b: Placed, scale?: number): SentBounds => ({
  x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h),
  scale: scale ?? 0, radius: b.radius ? Math.round(b.radius) : 0,
});
const sameSent = (a: SentBounds | undefined, b: SentBounds): boolean =>
  !!a && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.scale === b.scale && a.radius === b.radius;
const sentVis = new Map<string, boolean>();

// The host's CEF memory governor hibernates hidden pages under RAM pressure. A page that plays sound or holds unsent
// form input is marked keep-alive (`setKeepAlive`), so only critical RAM pressure takes it. Form input is read when the
// page is hidden; sound comes from pageAudio's `audible`.
const formDirtyTabs = signal<ReadonlySet<string>>(new Set());
/** wvId → the keep-alive last sent to the host. */
const keptAlive = new Map<string, boolean>();
function syncKeepAlive() {
  const aud = audible.value, dirty = formDirtyTabs.value, cur = pages.value;
  for (const id of keptAlive.keys()) if (!wvToTab.has(id)) keptAlive.delete(id);
  for (const tabId in cur) {
    const p = cur[tabId];
    if (!p?.wvId || p.engine !== "cef") continue;
    const on = aud.has(tabId) || dirty.has(tabId);
    if ((keptAlive.get(p.wvId) ?? false) === on) continue;
    const wvId = p.wvId;
    keptAlive.set(wvId, on);
    // Through a promise so a failure (an older host, or the page gone) never throws out of the effect; it is retried
    // on the next change.
    void Promise.resolve().then(() => wv.setKeepAlive(wvId, on)).catch(() => { keptAlive.delete(wvId); });
  }
}
function setFormDirty(tabId: string, dirty: boolean) {
  const cur = formDirtyTabs.peek();
  if (cur.has(tabId) === dirty) return;
  const next = new Set(cur);
  if (dirty) next.add(tabId); else next.delete(tabId);
  formDirtyTabs.value = next;
}
/** A CEF page going out of sight: note whether it holds unsent form input, so the governor keeps it alive. */
function checkFormDirty(wvId: string, info: PageInfo) {
  const tabId = wvToTab.get(wvId);
  if (!tabId || info.engine !== "cef" || !answersScripts(tabId)) return;
  void evalIn<unknown>(tabId, FORM_DIRTY_SCRIPT).then((v) => { if (typeof v === "boolean") setFormDirty(tabId, v); }, () => {});
}

/** Shallow field equality (a missing field equals `undefined`): a patch that changes nothing must not replace `pages`,
 *  since every subscriber would re-run. */
export function samePageInfo(a: PageInfo, b: PageInfo): boolean {
  const differs = (from: PageInfo, to: PageInfo) => (Object.keys(from) as (keyof PageInfo)[]).some((k) => !Object.is(from[k], to[k]));
  return !differs(a, b) && !differs(b, a);
}

const writePage = (tabId: string, patch: Partial<PageInfo>) => {
  // A load starting drops the old page's colour with it, so it never shows on the next site (brief D3).
  if (patch.loading === true && !pages.value[tabId]?.loading) { loads.begin(tabId); patch = { ...patch, color: undefined }; }
  // The end of a load settles whether its address answered, unless Stop ended it (control says so itself); a new load drops a stop.
  if (patch.loading === false && !("unanswered" in patch) && pages.value[tabId]?.unanswered) patch = { ...patch, unanswered: undefined, before: undefined, beforeFailed: undefined };
  if (patch.loading === true && pages.value[tabId]?.stopped) patch = { ...patch, stopped: undefined };
  const prev = pages.value[tabId];
  const next: PageInfo = { ...prev, loading: prev?.loading ?? false, ...patch };
  if (next.loading || patch.loadCompletion !== undefined) next.color = undefined;
  if (!prev || !samePageInfo(prev, next)) pages.value = { ...pages.value, [tabId]: next };
  const current = pages.value[tabId];
  if (patch.loading === false || (current && !current.loading && (current.wvId || iframeSrc.value[tabId]))) {
    loads.finish(tabId, false);
  }
};

/** The site sent something for the address it was asked for. */
function answered(tabId: string) {
  const p = pages.value[tabId];
  if (p?.unanswered || p?.stopped) setPage(tabId, { unanswered: undefined, before: undefined, beforeFailed: undefined, stopped: undefined });
}

/** Host progress ticks are quantised and written at most once per frame per tab; see progressGate.ts. */
const progressGate = createProgressGate((tabId, progress) => { if (pages.value[tabId]) writePage(tabId, { progress }); });

const setPage = (tabId: string, patch: Partial<PageInfo>) => {
  // Any other writer of `progress` (a load starting, ending, a host snapshot) supersedes a pending tick.
  if ("progress" in patch) progressGate.cancel(tabId);
  writePage(tabId, patch);
};

function completeDocumentLoad(tabId: string) {
  // Some adapters can report completion alone. Even the same URL and unchanged loadStart
  // do not make an earlier extraction current. A fragment navigation is not a completion.
  setPage(tabId, { loading: false, stopped: undefined, progress: undefined, loadCompletion: (pages.value[tabId]?.loadCompletion ?? 0) + 1 });
}

export const frameRef = (tabId: string) => (el: HTMLIFrameElement | null) => { if (el) frames.set(tabId, el); else frames.delete(tabId); };
/** Each frame tab's own back/forward list (see core/trail). Kept across snooze and restore while the tab is still at its address; gone when the tab is. */
const trails = new Map<string, Trail>();
const trailOf = (tab: Tab): Trail => trailAt(trails.get(tab.id), tab.url);
const trailState = (t: Trail) => ({ canBack: canBack(t), canForward: canForward(t) });
const held = (tabId: string) => !!pages.value[tabId]?.wvId || !!iframeSrc.value[tabId];
export const heldTabs = () => [...new Set([...Object.entries(pages.value).filter(([, p]) => p.wvId).map(([id]) => id), ...Object.keys(iframeSrc.value)])];
// Shown to the person, and read back by core/pageFailure.ts (NEEDS_APP): trying again cannot help here.
const iframeIsolationError = (tab: Tab) => tab.private ? "Private tabs open pages only in the Mini desktop app. Here a page could not be kept private."
  : tab.agent ? "The agent’s tabs open pages only in the Mini desktop app. Here a page would share your own sign-ins."
  : tab.profile ? "Tabs in a project profile open pages only in the Mini desktop app. Here a page would share your personal sign-ins." : undefined;
const iframeReplacementError = "The preview frame cannot confirm that the replacement page loaded. The existing page was kept.";

// ---------------------------------------------------------------- geometry

function fastOffscreenResize(): boolean {
  if (!container || syncing) return false;
  const active = wantedPageId();
  if (!active || sentVis.get(active) !== true) return false;
  const cur = activeTab.value && pages.value[activeTab.value.id];
  if (!cur || cur.wvId !== active || !isOff(cur)) return false;
  const sendFast = (mini as { sendFrameBounds?: (id: string, w: number, h: number, scale?: number, viewInstance?: string) => boolean }).sendFrameBounds;
  if (typeof sendFast !== "function") return false;
  const box = container.getBoundingClientRect();
  if (box.width < 2 || box.height < 2) return false;
  const scale = dpr();
  const b: Placed = { x: 0, y: 0, w: box.width, h: box.height };
  const next = toSent(b, scale);
  if (sameSent(sentBounds.get(active), next)) return true;
  if (sendFast(active, next.w, next.h, scale, viewInstance())) {
    sentBounds.set(active, next);
    return true;
  }
  return false;
}

export function setContainer(el: HTMLElement | null) {
  ro?.disconnect();
  container = el;
  if (el && typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(() => {
      if (!fastOffscreenResize()) scheduleBounds();
    });
    ro.observe(el);
  }
  if (!fastOffscreenResize()) scheduleBounds();
}

// The shell already places the iframe once per animation frame. Use its new rect immediately
// instead of painting a frame with the previous page position. On desktop, fire direct native
// IPC (`fastSetBounds`) synchronously with zero HTTP round-trip; otherwise fall back to `sync()`.
export function onShellRect() {
  if (boundsRaf) cancelAnimationFrame(boundsRaf);
  boundsRaf = 0;
  if (fastOffscreenResize()) return;
  if (!standalone && !syncing && container && "cachedRect" in miniEnv && "fastSetBounds" in miniEnv && typeof miniEnv.cachedRect === "function" && typeof miniEnv.fastSetBounds === "function") {
    const active = wantedPageId();
    const cur = activeTab.value && pages.value[activeTab.value.id];
    if (active && cur?.wvId === active && !isOff(cur) && sentVis.get(active) === true) {
      const r = miniEnv.cachedRect();
      if (r) {
        const b = measureWithRect(r);
        if (b && b.w >= 2 && b.h >= 2) {
          const next = toSent(b);
          if (sameSent(sentBounds.get(active), next)) return;
          if (miniEnv.fastSetBounds(active, b, b.radius, fillsPaneWidth())) {
            sentBounds.set(active, next);
            return;
          }
        }
      }
    }
  }
  void applyBounds();
}

let boundsRaf = 0;
export function scheduleBounds() {
  if (boundsRaf) return;
  boundsRaf = requestAnimationFrame(() => { boundsRaf = 0; void applyBounds(); });
}

/** Where a page goes, and the radius of its bottom corners (shell CSS px); `radius` is absent when the shell did not say. */
type Placed = Bounds & { radius?: number };

/**
 * The radius the page's bottom corners need: the frame's own bottom radius, but only where the page actually reaches both
 * bottom corners of the frame (a page inset from a side or the bottom, or a split pane, leaves them square).
 */
export function pageRadius(page: Bounds, frame: Bounds & { radius?: number }): number | undefined {
  const r = frame.radius;
  if (typeof r !== "number" || !Number.isFinite(r)) return undefined;
  const flush = Math.abs(page.x - frame.x) <= 1 && Math.abs(page.x + page.w - (frame.x + frame.w)) <= 1 && Math.abs(page.y + page.h - (frame.y + frame.h)) <= 1;
  return flush ? Math.max(0, Math.min(r, page.w / 2, page.h / 2)) : 0;
}

// A normal Browser card stretches across its pane. During iframe reflow
// innerWidth and the card box can reflect different layouts for one paint.
const fillsPaneWidth = () => container?.hasAttribute("data-fill-width") === true;

function measureWithRect(r: Bounds & { radius?: number }): Placed | null {
  if (!container) return null;
  const box = container.getBoundingClientRect();
  const fillWidth = fillsPaneWidth();
  const left = fillWidth ? 0 : Math.max(0, box.left), top = Math.max(0, box.top);
  const boxRight = box.left + box.width;
  const boxBottom = box.top + box.height;
  // The iframe can reflow before OR after the shell sends its rect. For a
  // flush edge, always take position and extent from the same shell layout.
  // Mixing the old x with the new narrower width exposes the difference on the right.
  const vw = typeof window !== "undefined" ? window.innerWidth : 0;
  const vh = typeof window !== "undefined" ? window.innerHeight : 0;
  const flushRight = vw > 0 && Math.abs(vw - boxRight) <= 2;
  const flushBottom = vh > 0 && Math.abs(vh - boxBottom) <= 2;
  const rightEdge = fillWidth || flushRight ? r.w : Math.min(r.w, boxRight);
  const bottomEdge = flushBottom ? r.h : Math.min(r.h, boxBottom);
  const page = {
    x: r.x + left, y: r.y + top,
    w: Math.max(0, rightEdge - left),
    h: Math.max(0, bottomEdge - top),
  };
  const radius = pageRadius(page, r);
  return radius === undefined ? page : { ...page, radius };
}

/** User Timing for a tab switch (baseline T1). Never throws, so timing can never break a switch. */
const SWITCH_START = "mini:tab-switch-start";
const SWITCH_SHOWN = "mini:tab-switch-shown";
function perfSwitchStart() {
  try { performance.clearMarks(SWITCH_START); performance.mark(SWITCH_START); } catch { /* timing is optional */ }
}
/** Only the latest `mini:tab-switch` measure stays in the buffer, so it never grows. Read it right after a switch, or
 * collect every one with a `PerformanceObserver` on "measure". `detail.engine` says which engine the tab ran in. */
function perfSwitchShown(engine: string | undefined) {
  try {
    performance.mark(SWITCH_SHOWN);
    performance.clearMeasures("mini:tab-switch");
    performance.measure("mini:tab-switch", { start: SWITCH_START, end: SWITCH_SHOWN, detail: { engine } });
  } catch { /* the start mark is missing: nothing to report */ }
  perfSwitchClear();
}
/** Drops both marks. Also runs when a switch is cut short, so a stale start can never be paired with a later show. */
function perfSwitchClear() {
  try { performance.clearMarks(SWITCH_START); performance.clearMarks(SWITCH_SHOWN); } catch { /* timing is optional */ }
}

async function measure(fresh = false): Promise<Placed | null> {
  const r = standalone ? null : await (fresh ? refreshRect() : iframeRect());
  if (!container || (!standalone && !r)) return null;
  if (!r) {
    const box = container.getBoundingClientRect();
    return { x: box.left, y: box.top, w: box.width, h: box.height };
  }
  return measureWithRect(r);
}

async function place(id: string, b: Placed, scale?: number, beforeCefShow = false) {
  const next = toSent(b, scale);
  // Creation and a previous show may already have identical host bounds.
  // The shell still needs the active CEF page id after webview.bounds.clear.
  // A hibernated CEF page has no mounted view to receive desktop IPC: commit the pane bounds to the host even if our last measurement matches.
  const register = id.startsWith("cef_") && sentVis.get(id) !== true;
  if (!register && !beforeCefShow && sameSent(sentBounds.get(id), next)) return;
  sentBounds.set(id, next);
  if (!beforeCefShow && !scale && "fastSetBounds" in miniEnv && typeof miniEnv.fastSetBounds === "function") {
    if (miniEnv.fastSetBounds(id, b, b.radius, fillsPaneWidth())) return;
  }
  // An older shell sends no radius: the call is then exactly what it always was.
  const sent = b.radius !== undefined ? wv.setBounds(id, b, scale, Math.round(b.radius)) : scale ? wv.setBounds(id, b, scale) : wv.setBounds(id, b);
  await sent.catch(() => { sentBounds.delete(id); });
}
const isOff = (info?: PageInfo) => info?.adapter === "offscreen";
// Visible hands (overlay.ts): the engine draws it in place on native pages; off-screen pages get the Browser's own layer.
setEngineHandsCheck((wvId) => { const tabId = wvToTab.get(wvId); return !!tabId && pages.value[tabId]?.adapter === "native"; });
function measureBox(): Bounds | null {
  if (!container) return null;
  const box = container.getBoundingClientRect();
  return { x: 0, y: 0, w: box.width, h: box.height };
}

// Serialize placement and visibility so an old resize cannot race a new tab's first show.
let layoutDirty = false;
async function applyBounds(fresh = false) {
  const cur = activeTab.value && pages.value[activeTab.value.id];
  if (fresh && !isOff(cur ?? undefined) && !standalone) await refreshRect();
  layoutDirty = true;
  await sync();
}

// ---------------------------------------------------------------- role and ownership

const externalBrowser = () => "isDesktopShell" in miniEnv && typeof miniEnv.isDesktopShell === "function" && miniEnv.isDesktopShell() === false;

let resolving: Promise<void> | null = null;
/** Settle `mode` from what the host and enclosing shell window support. Leaves it "unknown" when neither said (the first create decides). */
export function resolveMode(): Promise<void> {
  if (mode.value !== "unknown") return Promise.resolve();
  if (externalBrowser()) { mode.value = "iframe"; return Promise.resolve(); }
  resolving ??= hostRole().then((role) => {
    if (mode.value !== "unknown") return;
    if (role === "desktop" && !externalBrowser()) mode.value = "native";
    else if (role) mode.value = "iframe";
  }).finally(() => { resolving = null; });
  return resolving;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let ownerQueue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = ownerQueue.then(fn, fn); ownerQueue = p.catch(() => {}); return p; };
const readOwners = async () => ((await mini.kv.get<Owners>(KV.owners, mini.context?.workspace).catch(() => undefined)) ?? {}) as Owners;
/**
 * Change the shared owners map: `change` gets a copy of the map as stored now and returns the next one (undefined:
 * write nothing). The write is a compare-exchange against exactly what was read, retried when another view or
 * document wrote in between, so it never drops an owner (of this tab or any other) that landed meanwhile. `change`
 * may run more than once: it must be pure. Resolves to the map written, or undefined (nothing to write, storage
 * unreadable, or every attempt lost; `strict` throws for the last two). Hosts without compareExchange (`legacy`) get a
 * plain write, where the last writer wins.
 */
async function updateOwners(change: (o: Owners) => Owners | undefined, opts: { strict?: boolean } = {}): Promise<Owners | undefined> {
  for (let attempt = 0; attempt < 8; attempt++) {
    let raw: unknown;
    try { raw = await mini.kv.get<unknown>(KV.owners, mini.context?.workspace); } catch (e) { if (opts.strict) throw e; return undefined; }
    const next = change(raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Owners) } : {});
    if (!next) return undefined;
    if (await writeOwnersIf(raw, next)) { owners.value = next; ownersChannel?.postMessage(null); return next; }
    await sleep(5 + Math.floor(Math.random() * 20 * (attempt + 1))); // lost to another writer: read again
  }
  if (opts.strict) throw new Error("The tab list is busy. Try again in a moment.");
  return undefined;
}
/**
 * Put `prev` back as `tabId`'s owner (refreshed; none: no owner) iff the entry is still the one the rolling-back take
 * or replacement wrote: this view, stamped with that operation's record epoch `epoch` (`Owner.epoch`; undefined for an
 * operation without a transaction). Comparing the view alone is not enough: a newer take by this same view (a higher
 * epoch) may have replaced the entry since, and a delayed rollback of the older one must not put `prev` back over it.
 * `dropSelf`: a `prev` naming this view is dropped instead of refreshed.
 */
const restoreOwner = (tabId: string, prev: Owners[string] | undefined, epoch: number | undefined, opts: { dropSelf?: boolean } = {}) => updateOwners((o) => {
  if (!wroteEntry(o, tabId, epoch)) return undefined;
  if (prev && !(opts.dropSelf && prev.instance === viewInstance())) o[tabId] = { ...prev, at: Date.now() }; else delete o[tabId];
  return o;
});
/** Is `tabId`'s entry the one an operation of this view backed by record epoch `epoch` wrote (and nothing newer)? */
const wroteEntry = (o: Owners, tabId: string, epoch: number | undefined) => o[tabId]?.instance === viewInstance() && o[tabId]?.epoch === epoch;

// ---- the tab's owner record (handoffClaim.ts): every change of holder is an atomic, fenced exchange on it
/** `legacy`: the host has no `compareExchange`; takes fall back to the owners map alone (unfenced, last writer wins). */
let fencing: "on" | "legacy" = "on";
/** Switch to `legacy` when `e` says the host cannot exchange atomically; true when it did. */
const legacyHost = (e: unknown) => { if (e instanceof AtomicUnsupportedError) { fencing = "legacy"; return true; } return false; };
/**
 * Does the host enforce adoption fencing (`wv.adopt` `fence`, handoffClaim.ts) for a family of pages (the id's prefix:
 * native and off-screen pages are answered by different parts of the host)? Negotiated *before* the first adoption
 * under a transaction (`wv.probeAdoptFencing`, side-effect free), so a host that would apply the adoption without the
 * token never gets one: under a transaction, only a host known to fence adopts the live page; otherwise the take makes
 * a replacement page (the source keeps its page until the replacement commits). Definite answers are kept; an
 * inconclusive probe counts as "no" for that take and is asked again next time. An adoption that went through without
 * echoing the token also settles "no".
 */
const adoptFencing = new Map<string, Promise<"yes" | "no" | "unknown">>();
const pageFamily = (wvId: string) => wvId.split("_")[0] ?? "";
async function fencingOf(wvId: string): Promise<"yes" | "no" | "unknown"> {
  const family = pageFamily(wvId);
  let asked = adoptFencing.get(family);
  if (!asked) { asked = wv.probeAdoptFencing(wvId).catch(() => "unknown" as const); adoptFencing.set(family, asked); }
  const answer = await asked;
  if (answer === "unknown" && adoptFencing.get(family) === asked) adoptFencing.delete(family);
  return answer;
}
/** Tests: forget what the host said about fencing. */
export function resetAdoptFencingForTests() { adoptFencing.clear(); }
/**
 * Tabs this document is taking under a transaction that has not committed yet, with the page id the previous holder
 * had (if any). Until the commit, a replacement page is published as `transferring` (the previous holder keeps its
 * page), so the owners map never says the move happened before the record does.
 */
const uncommitted = new Map<string, string | undefined>();
/**
 * The owner-record epoch this view's owners entry for a tab stands for (`Owner.epoch`): a take's transaction epoch
 * while it moves, the committed epoch after, the record's epoch when a heartbeat finds the record settled on this view.
 */
const recordGen = new Map<string, number>();
/**
 * Takes whose transaction adopted the live page (the host binds it here) and has not committed yet. Such a take that
 * ends without its commit leaves a stale marker (`strandedMarker`), so the previous holder takes the page back.
 */
const liveAdoptions = new Map<string, Transition>();
/** End `txn` without its commit; a take that adopted the live page leaves the marker its source recovers from. */
async function endUncommitted(tabId: string, txn: Transition | undefined) {
  if (!txn) return;
  await txn.abort(liveAdoptions.get(tabId) === txn ? { restore: strandedMarker(txn) } : undefined);
}
const transferPending = (id: string) => uncommitted.has(id) && pages.value[id]?.wvId !== uncommitted.get(id);

type Placement = "acquired" | "elsewhere" | "unconfirmed";

/** The view whose owners entry `acquire` last took over for a tab (this view's own id when it renewed its own). */
const claimedFrom = new Map<string, string>();

/** Is the owner a move started from another view's? This view's own earlier entry is not "another Browser view". */
const heldElsewhere = (prev: Owners[string] | undefined): boolean => !!prev && prev.instance !== viewInstance();

/**
 * `entry` when it is a ghost: another view's fresh lease on `tabId` that names a page the host no longer has. The host
 * lists every page this app has open, in every view and engine, so a named page that is not listed is gone, and with it
 * the view that held it (a view that closes its page says so in the same entry). Looked at twice, so an entry its holder
 * is rewriting just now (a new page id after an engine switch) is never taken for one. Undefined when the holder may
 * be alive: no page named yet, a move under way, or the host did not answer.
 */
async function ghostHolder(tabId: string, entry: Owners[string] | undefined): Promise<Owners[string] | undefined> {
  if (!entry?.wvId || entry.transferring || mode.value === "iframe") return undefined;
  const res = await Promise.resolve().then(() => wv.list()).catch(() => undefined);
  if (!res?.webviews || res.webviews.some((w) => w.id === entry.wvId)) return undefined;
  const again = (await storedOwners().catch(() => undefined))?.[tabId];
  return again && again.instance === entry.instance && again.wvId === entry.wvId && !again.transferring ? again : undefined;
}

/** Only a live foreign entry justifies offering to move the page. A missing
 * confirmation can also mean a concurrent cleanup or an unavailable store. */
function acquire(tabId: string): Promise<Placement> {
  return serial(async () => {
    const me = viewInstance();
    claimedFrom.delete(tabId);
    for (let attempt = 0; attempt < 2; attempt++) {
      const o = await storedOwners();
      // A lease that is still fresh may be all that is left of a view that is gone (Mini was closed and opened again
      // within the lease time, and this view came back under a new id): its page no longer exists, so nothing holds the tab.
      const ghost = canPlace(o, tabId, me, Date.now()) ? undefined : await ghostHolder(tabId, o[tabId]);
      if (!ghost && !canPlace(o, tabId, me, Date.now())) return "elsewhere";
      const free = (cur: Owners, now: number) => canPlace(cur, tabId, me, now) || (!!ghost && cur[tabId]?.instance === ghost.instance && cur[tabId]?.wvId === ghost.wvId);
      if (fencing === "on" && uncommitted.has(tabId)) {
        // Only this document's transaction may place a replacement.
        const rec = await readRecord(hostKv, tabId);
        if (!rec || rec === "corrupt" || !ownTxn(rec.txn, me)) return "unconfirmed";
      } else if (fencing === "on") {
        // Recheck the fence even on retry. A concurrent take may have won.
        const ok = await claimHolder(hostKv, tabId, me, { allow: (rec) => !rec?.holder || ownerOf(o, tabId, Date.now()) !== rec.holder || rec.holder === ghost?.instance })
          .catch((e) => legacyHost(e));
        if (!ok) return "unconfirmed";
      }
      // A competing owner may have appeared since the first read or during a CAS retry.
      const written = await updateOwners((cur) => {
        const now = Date.now();
        if (!free(cur, now)) return undefined;
        // Whose entry this claim takes over: the claim keeps the entry's page id, and `reattachOwnPage` must know
        // whether that page was made by this view or by another one.
        const from = cur[tabId]?.instance;
        if (from !== undefined && (from !== me || !claimedFrom.has(tabId))) claimedFrom.set(tabId, from);
        // A ghost's entry is replaced whole: its page id, engine and epoch describe a page that is gone.
        return canPlace(cur, tabId, me, now) ? claim(cur, tabId, me, now) : { ...cur, [tabId]: { instance: me, at: now } };
      });
      if (written) await sleep(80);
      const confirmed = ownerOf(await storedOwners(), tabId, Date.now());
      if (confirmed === me) return "acquired";
      if (confirmed) return "elsewhere";
      if (!tabs.value.tabs.some((tab) => tab.id === tabId)) break;
    }
    return "unconfirmed";
  });
}

type CreateOutcome = "committed" | "pending" | "rolled_back" | "failed";
const isLoadFinished = (e: WebviewEvent) =>
  e.event === "loaded" || ((e.event === "navigated" || e.event === "loading") && e.loading === false);

type PendingCommit =
  | {
      kind: "switch";
      destWvId: string;
      replacing: PageInfo;
      nextEngineOpt: string | null | undefined;
      targetInfo: Target["info"];
      timer: ReturnType<typeof setTimeout>;
    }
  | {
      kind: "transfer";
      destWvId: string;
      prevOwner: Owners[string] | undefined;
      /** The record epoch the take's owners entry was written with (`restoreOwner` puts `prevOwner` back only over it). */
      epoch: number | undefined;
      nextEngineOpt?: string | null;
      targetInfo?: Target["info"];
      timer: ReturnType<typeof setTimeout>;
    };
const pendingCommits = new Map<string, PendingCommit>();
const pendingTransferOwners = new Map<string, Owners[string] | undefined>();
/** Who waits for a tab's deferred commit to end (committed, rolled back, closed or replaced): `pendingSettled`. */
const commitWaiters = new Map<string, (() => void)[]>();
/** Every way a deferred commit ends goes through here, so `pendingSettled` never waits on one that is gone. */
function dropPending(tabId: string) {
  pendingCommits.delete(tabId);
  const waiting = commitWaiters.get(tabId);
  if (!waiting) return;
  commitWaiters.delete(tabId);
  for (const wake of waiting) wake();
}
/** Resolves once `tabId` has no deferred commit (immediately when it has none). Every one ends: the 30 s timer rolls back. */
function pendingSettled(tabId: string): Promise<void> {
  if (!pendingCommits.has(tabId)) return Promise.resolve();
  return new Promise((wake) => { commitWaiters.set(tabId, [...(commitWaiters.get(tabId) ?? []), wake]); });
}

function commitPending(tabId: string) {
  const p = pendingCommits.get(tabId);
  if (!p) return;
  dropPending(tabId);
  clearTimeout(p.timer);
  if (p.kind === "switch") {
    const { [tabId]: _src, ...src } = iframeSrc.value; iframeSrc.value = src;
    const oldId = p.replacing.wvId;
    if (oldId) {
      letDownloadsGo(oldId); wvToTab.delete(oldId); forgetPageAudio(oldId); forgetPageSharing(oldId); sentBounds.delete(oldId); sentVis.delete(oldId); closeSurface(oldId);
      void wv.close(oldId).catch(() => {});
      dropTabPrompts(tabId);
      for (const hook of closedHooks) { try { hook(tabId, oldId); } catch { /* cleanup */ } }
    }
  }
  if (p.nextEngineOpt !== undefined) void dispatch({ type: "update", id: tabId, patch: { engine: p.nextEngineOpt } });
  void publishOwner(tabId).catch(() => {});
}

function rollbackPending(tabId: string, reason: string, alreadyClosed = false) {
  const p = pendingCommits.get(tabId);
  if (!p) return;
  dropPending(tabId);
  clearTimeout(p.timer);
  const destId = p.destWvId;
  wvToTab.delete(destId); forgetPageAudio(destId); forgetPageSharing(destId); sentBounds.delete(destId); sentVis.delete(destId); closeSurface(destId);
  loads.drop(tabId); scrollRestore.delete(tabId);
  if (!alreadyClosed) void wv.close(destId).catch(() => {});
  if (p.kind === "switch") {
    const oldId = p.replacing.wvId;
    if (oldId) { wvToTab.set(oldId, tabId); sentVis.delete(oldId); }
    const tab = tabs.value.tabs.find((t) => t.id === tabId);
    const oldEngine = p.replacing.engine ?? (iframeSrc.value[tabId] ? "system" : undefined);
    if (tab && !tab.engine && oldEngine && currentEngine.value !== oldEngine) void dispatch({ type: "update", id: tabId, patch: { engine: oldEngine } });
    if (tab && iframeSrc.value[tabId] && iframeSrc.value[tabId] !== tab.url) iframeSrc.value = { ...iframeSrc.value, [tabId]: tab.url };
    pages.value = { ...pages.value, [tabId]: { ...p.replacing, failed: undefined, failedEngine: undefined, starting: undefined } };
    scheduleSync(); scheduleBounds();
    void publishOwner(tabId).catch(() => {});
    quietToast(engineFailureText(new Error(reason), p.targetInfo), {
      label: "Retry",
      run: () => { void reopenTab(tabId, { engine: p.nextEngineOpt !== undefined ? p.nextEngineOpt : p.targetInfo?.id }); },
    });
    return;
  }
  const { wvId: _w, ...rest } = pages.value[tabId] ?? { loading: false };
  pages.value = { ...pages.value, [tabId]: { ...rest, loading: false, elsewhere: heldElsewhere(p.prevOwner), failed: reason, starting: undefined } };
  if (p.nextEngineOpt !== undefined) {
    quietToast(engineFailureText(new Error(reason), p.targetInfo), {
      label: "Retry",
      run: () => { void reopenTab(tabId, { engine: p.nextEngineOpt }); },
    });
  }
  void serial(() => restoreOwner(tabId, p.prevOwner, p.epoch));
}

/** Keep this view's claims fresh, give up pages another view took over, and retry the active tab once its holder is gone. */
export async function ownershipBeat() {
  const me = viewInstance();
  let next: Owners | undefined;
  let stranded: string[] = [];
  // The owners map is written with compareExchange against exactly what this beat read, after checking the records:
  // a take that commits (record) and publishes (owners map) while this beat runs either lands before the exchange (it
  // fails, and the beat looks again and sees the record) or after it (and overwrites this beat). A beat never writes
  // back a stale map over a newer owner.
  for (let attempt = 0; attempt < 4 && !next; attempt++) {
    const now = Date.now();
    let raw: unknown;
    try { raw = await mini.kv.get<unknown>(KV.owners, mini.context?.workspace); } catch { return; } // unreadable: claim nothing, overwrite nothing
    const o: Owners = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Owners) : {};
    const mine = heldTabs();
    // The record is authoritative where it exists: it names this view (keep the page, whatever the owners map says) or
    // another holder (a take committed, or this view was presumed gone and replaced while it was not running: final, so
    // the page goes and this view stops claiming it). Only tabs without a record follow the owners map.
    const { verdict, settled } = await recordVerdicts(mine.filter((id) => !taking.has(id) && !uncommitted.has(id)), me);
    const fenced = new Set([...verdict].filter(([, v]) => v === "lost").map(([id]) => id));
    stranded = [...verdict].filter(([, v]) => v === "stranded").map(([id]) => id);
    const lost = lostTabs(o, mine, me, now).filter((id) => !verdict.has(id) && !o[id]?.transferring); // the source stays usable until replacement succeeds
    for (const id of new Set([...fenced, ...lost])) {
      if (o[id]?.wvId && o[id].wvId === pages.value[id]?.wvId && o[id].instance !== me) detachPage(id);
      else { await closePage(id, { keepClaim: true }); setPage(id, { elsewhere: true }); }
    }
    const still = heldTabs().filter((id) => !fenced.has(id));
    const inFlightTransfer = (id: string) =>
      pendingCommits.get(id)?.kind === "transfer" || (pendingTransferOwners.has(id) && !held(id)) || transferPending(id);
    // Between claiming a new tab and attaching its page, heldTabs() cannot
    // see it yet. Preserve only claims already published by this view. Queued
    // creates must never claim a tab before acquire() checks its owner record.
    const opening = [...creating.keys()].filter((id) => o[id]?.instance === me && !fenced.has(id));
    const draft = heartbeat(
      o,
      [...new Set([...still, ...opening, ...taking.keys(), ...pendingCommits.keys(), ...pendingTransferOwners.keys()])],
      me,
      now,
      new Set(tabs.value.tabs.map((t) => t.id)),
    );
    for (const id of still) {
      if (draft[id]?.instance === me && !pendingCommits.has(id) && !inFlightTransfer(id)) {
        draft[id] = { ...draft[id], ...ownerSummary(id) };
      }
    }
    // Winner repair: the record names this view as holder with no transaction on it, so an entry naming someone else
    // (a preempted mover's late claim or restore) is stale; replace it unless it stands for a newer epoch.
    for (const [id, epoch] of settled) {
      if (draft[id]?.instance !== me && held(id) && supersedes(draft, id, me, epoch)) draft[id] = { ...o[id], ...ownerSummary(id), instance: me, at: now };
    }
    for (const id of new Set([...pendingCommits.keys(), ...pendingTransferOwners.keys(), ...uncommitted.keys()])) {
      if (inFlightTransfer(id) && draft[id]?.instance === me) {
        draft[id] = { ...draft[id], transferring: true, wvId: undefined };
      }
    }
    if (await writeOwnersIf(raw, draft)) next = draft;
  }
  if (!next) return; // lost every exchange to busier writers: the next beat tries again
  owners.value = next;
  for (const id of stranded) void reclaim(id);
  const act = activeTab.value;
  if (act && pages.value[act.id]?.elsewhere && canPlace(next, act.id, me, Date.now())) { setPage(act.id, { elsewhere: false }); void ensurePage(act); }
}

/** Timestamp of this view's most recent successful `KV.owners` write, used to skip self-triggered `storage.changed` loops. */
let lastOwnOwnersWrite = 0;
let beatRunning = false;
let beatQueued = false;
function scheduleOwnershipBeat() {
  if (beatRunning) { beatQueued = true; return; }
  beatRunning = true;
  void ownershipBeat().catch(() => {}).finally(() => {
    beatRunning = false;
    if (beatQueued) { beatQueued = false; scheduleOwnershipBeat(); }
  });
}

/** Replace the stored owners map with `next` iff it is still `expected` (a plain write on hosts without compareExchange). */
async function writeOwnersIf(expected: unknown, next: Owners): Promise<boolean> {
  if (fencing === "on") {
    try {
      const ok = await hostKv.compareExchange(KV.owners, expected ?? undefined, next);
      if (ok) lastOwnOwnersWrite = Date.now();
      return ok;
    } catch (e) { if (!legacyHost(e)) return false; }
  }
  await mini.kv.set(KV.owners, next).catch(() => {});
  lastOwnOwnersWrite = Date.now();
  return true;
}

/** The person (or an agent action) wants this tab's page in this view: take it from the view that has it. */
/** Why a page did not open, for the record. The engine's words name the site, so a private tab's are left out. */
const failedNote = (id: string) => pages.value[id]?.failed && (tabs.value.tabs.find((t) => t.id === id)?.private ? "The page could not load." : pages.value[id]?.failed);
const ownerSummary = (id: string) => ({ transferring: undefined, epoch: recordGen.get(id), wvId: pages.value[id]?.wvId, engine: pages.value[id]?.engine, adapter: pages.value[id]?.adapter, loading: pages.value[id]?.loading ?? false, failed: failedNote(id), audible: audible.value.has(id), sharing: sharing.value.has(id), mute: muteStatus.value[id], asking: askingLines.value[id], icon: tabIcons.value[id]?.icon });
async function publishOwner(tabId: string) {
  if (pendingCommits.has(tabId)) return;
  // Exchanged against what was read, like the heartbeat: a newer owner published meanwhile is never overwritten.
  await serial(async () => {
    const me = viewInstance();
    let foreign = false;
    const publish = (repair?: number) => (o: Owners) => {
      foreign = false;
      if (pendingCommits.has(tabId)) return undefined;
      if (o[tabId]?.instance !== me && !(repair !== undefined && supersedes(o, tabId, me, repair))) { foreign = true; return undefined; }
      // A replacement whose take has not committed in the record yet stays `transferring` (the holder keeps its page).
      o[tabId] = { ...o[tabId], ...ownerSummary(tabId), ...(transferPending(tabId) ? { transferring: true, wvId: undefined } : {}), instance: me, at: Date.now() };
      return o;
    };
    await updateOwners(publish());
    // Another view's entry is replaced only when the record is settled on this view (winner repair).
    if (!foreign || !held(tabId)) return;
    const repair = await settledEpoch(tabId);
    if (repair !== undefined) await updateOwners(publish(repair));
  });
}

/** The record's epoch iff it names this view as `tabId`'s holder with no transaction on it (it is settled here). */
async function settledEpoch(tabId: string): Promise<number | undefined> {
  if (fencing !== "on") return undefined;
  try {
    const rec = await readRecord(hostKv, tabId);
    if (!rec || rec === "corrupt" || rec.holder !== viewInstance() || rec.txn) return undefined;
    recordGen.set(tabId, rec.epoch);
    return rec.epoch;
  } catch { return undefined; }
}

/**
 * What the owner records say about `ids` (tabs this view holds): `kept` (this view is the holder), `lost` (another
 * holder), `stranded` (this view is the holder, but another view's transaction on it went stale: that mover may have
 * adopted the page and stopped before its commit). Tabs without a readable record are left out (the owners map decides).
 */
async function recordVerdicts(ids: string[], me: string): Promise<{ verdict: Map<string, "kept" | "lost" | "stranded">; settled: Map<string, number> }> {
  const out = new Map<string, "kept" | "lost" | "stranded">();
  /** Kept tabs whose record has no transaction at all: its epoch (this view's entry stands for it). */
  const settled = new Map<string, number>();
  if (fencing !== "on" || !ids.length) return { verdict: out, settled };
  const results = await Promise.all(ids.map((id) => readRecord(hostKv, id).then((rec) => ({ id, rec }), () => ({ id, rec: undefined }))));
  const now = Date.now();
  for (const { id, rec } of results) {
    if (!rec || rec === "corrupt" || !rec.holder) continue;
    if (rec.holder !== me) { if (!ownTxn(rec.txn, me)) out.set(id, "lost"); continue; }
    const stranded = rec.txn && !ownTxn(rec.txn, me) && now - rec.txn.at >= HANDOFF_LEASE_MS;
    out.set(id, stranded ? "stranded" : "kept");
    if (!rec.txn) { settled.set(id, rec.epoch); recordGen.set(id, rec.epoch); }
  }
  return { verdict: out, settled };
}

/**
 * Adopt `wvId` with `txn`'s fencing token. A refusal because the host saw a higher token from a wiped record's epochs
 * is retried once after raising ours (only while the record is still ours). Undefined when the host call failed: then
 * the outcome is unknown (the host may have rebound the page before the call failed, timed out or lost its answer),
 * so the caller must treat the page as possibly bound here (`liveAdoptions`, a recoverable marker), never as refused.
 */
async function fencedAdopt(wvId: string, txn: Transition): Promise<Awaited<ReturnType<typeof wv.adopt>> | undefined> {
  let r: Awaited<ReturnType<typeof wv.adopt>> | undefined;
  try { r = await wv.adopt(wvId, { fence: txn.fence }); } catch { return undefined; }
  if (r?.adopted !== true && r?.reason === "fenced" && typeof r.fence === "number" && (await txn.raiseFence(r.fence))) {
    try { r = await wv.adopt(wvId, { fence: txn.fence }); } catch { return undefined; }
  }
  afterAdopt(wvId, r);
  if (r?.adopted === true && r.fence !== txn.fence) {
    console.warn("[browser] this host does not fence page adoption; later moves make a new page instead");
    adoptFencing.set(pageFamily(wvId), Promise.resolve("no"));
  }
  return r;
}

/**
 * Take back a tab this view holds whose page another view's stale transaction may have adopted (that mover stopped
 * between its adoption and its commit, so the record still names this view while the host binds the page to the
 * mover). Preempts that transaction, adopts the page back with a higher token, and commits. When the host refuses
 * (a newer take adopted it), the page goes.
 */
const reclaiming = new Set<string>();
/** Failed reclaims back off (per tab) so a host that keeps failing is not asked on every beat. */
const reclaimBackoff = new Map<string, { failures: number; until: number }>();
const RECLAIM_BACKOFF_MAX_MS = 60_000;
async function reclaim(tabId: string) {
  const wvId = pages.value[tabId]?.wvId;
  if (!wvId || reclaiming.has(tabId) || taking.has(tabId)) return;
  if ((reclaimBackoff.get(tabId)?.until ?? 0) > Date.now()) return;
  reclaiming.add(tabId);
  const me = viewInstance();
  let txn: Transition | undefined;
  /** The attempt did not settle the page: put the stale marker back so a later beat sees `stranded` and tries again. */
  let retry = false;
  try {
    const fences = await fencingOf(wvId);
    // Inconclusive: leave the record exactly as it is (still stranded) and ask again later.
    if (fences === "unknown") { retry = true; return; }
    const begun = await beginTransition(hostKv, tabId, me, { maxRounds: 2 });
    if (begun.kind !== "leased") return;
    txn = begun;
    // A host that does not fence never had this page adopted under a transaction (takes there make a replacement
    // page), so there is nothing to take back: ending the transaction clears the stale marker.
    if (fences === "no") return;
    const r = await fencedAdopt(wvId, txn);
    const settled = { then: () => publishOwner(tabId).catch(() => {}), onFenced: async () => { if (pages.value[tabId]?.wvId === wvId) detachPage(tabId); } };
    if (r?.adopted === true && pages.value[tabId]?.wvId === wvId && (await commitResolved(tabId, txn, settled))) {
      recordGen.set(tabId, txn.committedEpoch!);
      await publishOwner(tabId).catch(() => {});
      return;
    }
    if (r?.reason === "fenced") { if (pages.value[tabId]?.wvId === wvId) detachPage(tabId); return; } // a newer take has it
    retry = r?.adopted !== true; // the host call failed, or refused for another reason
  } catch (e) {
    // An unconfirmed commit keeps the page and settles by itself (`commitResolved`); anything else is retried.
    if (e instanceof CommitUncertainError) return;
    console.warn(`[browser] could not take back tab ${tabId} from a stopped move`, e);
    retry = true;
  } finally {
    // A no-op once committed or preempted. A failed attempt restores the marker it preempted, so the tab stays
    // recoverable; that mover stays fenced (its commit compares against a record that is gone).
    await txn?.abort(retry && txn.preempted ? { restore: txn.preempted } : undefined);
    if (retry) {
      const failures = (reclaimBackoff.get(tabId)?.failures ?? 0) + 1;
      reclaimBackoff.set(tabId, { failures, until: Date.now() + Math.min(RECLAIM_BACKOFF_MAX_MS, 1000 * 2 ** (failures - 1)) });
    } else reclaimBackoff.delete(tabId);
    reclaiming.delete(tabId);
  }
}

/**
 * Back-off between the attempts to settle a commit whose outcome storage did not tell (`CommitUncertainError`): the
 * first ones while the take waits, the rest in the background after it rejected; the last background delay repeats
 * until the settle is final. It must not give up while storage does not answer: the commit may still land, so the
 * transaction keeps running and this document starts no overlapping take of the tab. It ends `committed` (published
 * here), `fenced` (the page goes), or `abandoned` (the record moved on past ours, so nothing of ours can land; the
 * heartbeat follows the record: it names this view: settled here; another holder: the page goes; still this take's
 * own marker: the previous holder reclaims it once stale).
 */
const SETTLE_DELAYS_MS = { waiting: [100, 400, 1600], background: [5_000, 15_000, 45_000] };
let settleDelays = SETTLE_DELAYS_MS;
/** Tests: shorten (or restore, without an argument) the settle back-off. */
export function setSettleDelaysForTests(d?: { waiting: number[]; background: number[] }) { settleDelays = d ?? SETTLE_DELAYS_MS; }
/** Uncertain commits being settled in the background, by tab (one per tab: a tab's next take waits for it to end). */
const settling = new Map<string, Transition>();
/** Tests: the tabs whose uncertain commit is still being settled in the background. */
export function settlingTabsForTests(): string[] { return [...settling.keys()]; }
export function epochTabsForTests(): number { return pageEpoch.size; }
/** Tests: how many entries each per-tab (or per-page) table still holds; after every tab is closed all of these must be 0. */
export function perTabStateForTests(): Record<string, number> {
  return {
    pages: Object.keys(pages.peek()).length, iframeSrc: Object.keys(iframeSrc.peek()).length,
    wvToTab: wvToTab.size, loadVersion: loadVersion.size, pendingLoads: pendingLoads.size, creating: creating.size, closing: closing.size,
    frames: frames.size, pageEpoch: pageEpoch.size, earlyEvents: earlyEvents.size, openedPages: openedPages.size, inspectedTabs: inspectedTabs.size,
    scrollRestore: scrollRestore.size, sleptAt: sleptAt.size, waking: waking.size, sentBounds: sentBounds.size, sentVis: sentVis.size,
    keptAlive: keptAlive.size, formDirtyTabs: formDirtyTabs.peek().size, trails: trails.size, uncommitted: uncommitted.size,
    recordGen: recordGen.size, liveAdoptions: liveAdoptions.size, pendingCommits: pendingCommits.size,
    pendingTransferOwners: pendingTransferOwners.size, commitWaiters: commitWaiters.size, reclaiming: reclaiming.size,
    reclaimBackoff: reclaimBackoff.size, settling: settling.size, taking: taking.size, pendingNativeHides: pendingNativeHides.size,
    reopening: reopening.size, firstVisit: firstVisit.size, loadBegan: loadBegan.size, thumbTimers: thumbTimers.size, audible: audible.peek().size,
  };
}

/**
 * Commit `txn`; an outcome storage did not tell is resolved against the record the commit meant to write
 * (`Transition.settle`), never taken as a loss. True: committed; false: provably fenced. Not final after the waiting
 * attempts: this rejects with `CommitUncertainError`, on which the caller must not roll anything back, and (unless the
 * settle was abandoned) the settling continues in the background until it is final (`then` runs when it proves the
 * commit, `onFenced` when it proves a loss).
 */
async function commitResolved(tabId: string, txn: Transition, after: { then: () => Promise<void>; onFenced: () => Promise<void> }): Promise<boolean> {
  try { return await txn.commit(); } catch (e) { if (!(e instanceof CommitUncertainError)) throw e; }
  let outcome: Awaited<ReturnType<Transition["settle"]>> = "uncertain";
  for (const ms of settleDelays.waiting) {
    await new Promise((r) => setTimeout(r, ms));
    outcome = await txn.settle(); // `abandoned` at once (no storage call) when the commit found the record moved on
    if (outcome !== "uncertain") break;
  }
  if (outcome === "committed" || outcome === "fenced") return outcome === "committed";
  if (outcome === "uncertain") settleInBackground(tabId, txn, after);
  throw new CommitUncertainError();
}

function settleInBackground(tabId: string, txn: Transition, after: { then: () => Promise<void>; onFenced: () => Promise<void> }) {
  const other = settling.get(tabId);
  // One settling per tab: a later transaction of the tab can only begin once this one's ended (it keeps running while
  // uncertain), so another entry here is already final and only clearing itself out.
  if (other && other !== txn) console.warn(`[browser] tab ${tabId} had an earlier move still settling`);
  settling.set(tabId, txn);
  const delays = settleDelays.background.length ? settleDelays.background : settleDelays.waiting.slice(-1);
  const repeat = delays[delays.length - 1] ?? SETTLE_DELAYS_MS.background[SETTLE_DELAYS_MS.background.length - 1];
  void (async () => {
    try {
      let warned = false;
      for (let attempt = 0; ; attempt++) {
        await new Promise((r) => setTimeout(r, delays[attempt] ?? repeat));
        let outcome: Awaited<ReturnType<Transition["settle"]>>;
        try { outcome = await txn.settle(); } catch (e) { console.warn(`[browser] could not settle the move of tab ${tabId}`, e); continue; }
        if (outcome === "committed") { recordGen.set(tabId, txn.committedEpoch!); await after.then(); return; }
        if (outcome === "fenced") { await after.onFenced(); return; }
        if (outcome === "abandoned") { console.warn(`[browser] the move of tab ${tabId} could not be confirmed; the owner record decides on the next beats`); return; }
        if (!warned && attempt + 1 >= delays.length) { warned = true; console.warn(`[browser] still settling the move of tab ${tabId}: storage does not answer`); }
      }
    } catch (e) { console.warn(`[browser] could not settle the move of tab ${tabId}`, e); }
    finally { if (settling.get(tabId) === txn) settling.delete(tabId); }
  })();
}

/** Relinquish only this pane's binding. The adopted host page must keep running. */
export function detachPage(tabId: string) {
  recordGen.delete(tabId);
  bumpEpoch(tabId);
  const id = pages.value[tabId]?.wvId;
  if (id) { wvToTab.delete(id); forgetPageAudio(id); forgetPageSharing(id); sentBounds.delete(id); sentVis.delete(id); closeSurface(id); }
  const { [tabId]: _src, ...src } = iframeSrc.value; iframeSrc.value = src;
  loads.drop(tabId); dropTabPrompts(tabId); inspectedTabs.delete(tabId);
  setPage(tabId, { wvId: undefined, loading: false, elsewhere: true, starting: undefined });
}

/** The adoption step of a take (one per tab at a time). */
const taking = new Map<string, Promise<void>>();
function adoptOnce(tabId: string, txn?: Transition): Promise<void> {
  const existing = taking.get(tabId);
  if (existing) return existing;
  const task = adoptPage(tabId, txn).finally(() => taking.delete(tabId));
  taking.set(tabId, task);
  return task;
}

/**
 * Take `tabId`'s page into this view, as a transaction on the tab's owner record (handoffClaim.ts). Every take goes
 * through here: a pop-out hand-off's move (which begins the transaction itself, to check and record its hand-off id,
 * and passes it as `txn`), "Show it here", a dragged tab, an agent taking its tab.
 *
 * Resolves only once this view holds the page for good: the page is placed (adopted, or a replacement whose deferred
 * commit went through) *and* the record's exchange made this view its holder. Rejects when it does not: the page could
 * not be created, the replacement rolled back or was closed, or another view preempted the transaction meanwhile
 * (`FencedError`; the page is given back). A tab that is gone, or that the organization's policy blocks, resolves:
 * there is nothing left to take. Nothing here trusts this view's cached owners map to say the take happened.
 */
export function takePageCommitted(tabId: string, opts: { txn?: Transition } = {}): Promise<void> {
  return take(tabId, opts.txn).done;
}

/**
 * `takePageCommitted` for callers that do not wait for the outcome ("Show it here", a drag, an agent): resolves once
 * the take ended, or once the page is placed and its deferred replacement is loading (that commits, or rolls back, by
 * itself); never rejects. A take another view preempted is shown as a toast.
 */
export async function takePage(tabId: string): Promise<void> {
  const { placed, done } = take(tabId);
  const quiet = done.catch((e) => { if (e instanceof FencedError) quietToast(e.message); });
  await placed;
  if (!pendingCommits.has(tabId)) await quiet;
}

function take(tabId: string, given?: Transition): { placed: Promise<void>; done: Promise<void> } {
  let markPlaced!: () => void;
  const placed = new Promise<void>((r) => { markPlaced = r; });
  const done = (async () => {
    const me = viewInstance();
    let txn = given;
    if (!txn && fencing === "on") {
      try {
        // A person's (or agent's) explicit take preempts another view's transaction at once; that mover's commit fails.
        const begun = await beginTransition(hostKv, tabId, me, { preemptAfterMs: 0 });
        if (begun.kind === "leased") txn = begun;
      } catch (e) { if (!legacyHost(e)) throw e; }
    }
    const prev = (await readOwners())[tabId];
    if (txn) uncommitted.set(tabId, prev?.instance !== me ? prev?.wvId : undefined);
    try {
      try { await adoptOnce(tabId, txn); } finally { markPlaced(); }
      // A replacement can be replaced again while it loads (reopenTab): wait for the one that ends it, bounded.
      for (let i = 0; i < 8 && (pendingCommits.has(tabId) || reopening.has(tabId)); i++) {
        await pendingSettled(tabId);
        await reopening.get(tabId)?.catch(() => {});
      }
      const t = tabs.value.tabs.find((x) => x.id === tabId);
      if (!t || stopTab(t)) { await endUncommitted(tabId, txn); return; }
      if (pendingCommits.has(tabId)) throw new Error("The page is still being replaced. Try again in a moment.");
      if (!held(tabId)) throw new Error(pages.value[tabId]?.failed || "The tab could not be opened in this window. It stays where it was.");
      if (txn) {
        const fence = txn.fence;
        const won = await commitResolved(tabId, txn, {
          then: () => publishOwner(tabId).catch(() => {}),
          onFenced: async () => { if (held(tabId) || pages.value[tabId]?.wvId) await giveBack(tabId, prev, fence); },
        });
        uncommitted.delete(tabId);
        if (!won) { await giveBack(tabId, prev, txn.fence); throw new FencedError(); }
        recordGen.set(tabId, txn.committedEpoch!);
        await publishOwner(tabId).catch(() => {});
        return;
      }
      // Unfenced host: the stored owners map (never the cached copy) must name this view.
      if (ownerOf(await storedOwners(), tabId, Date.now()) !== me) throw new Error("The tab could not be opened in this window. It stays where it was.");
    } catch (e) {
      // A no-op once committed or fenced. A take that adopted the live page leaves a stale marker instead of clearing
      // it: the host binds the page here while the record names the previous holder, which takes it back from that.
      await endUncommitted(tabId, txn);
      // A take that ended without its commit must not leave a page (or a replacement still loading) bound here: the
      // record still names the previous holder, so the owners map must too.
      // An unconfirmed commit (`CommitUncertainError`) may have made this view the holder: nothing is rolled back on it;
      // it settles against the record it meant to write (`commitResolved`), or the heartbeat follows the record.
      if (txn && !(e instanceof FencedError) && !(e instanceof CommitUncertainError) && (pendingCommits.has(tabId) || held(tabId))) {
        uncommitted.delete(tabId);
        rollbackPending(tabId, (e as Error)?.message ?? String(e));
        if (held(tabId)) await giveBack(tabId, prev, txn.fence);
      }
      throw e;
    } finally {
      uncommitted.delete(tabId);
      if (liveAdoptions.get(tabId) === txn) liveAdoptions.delete(tabId);
    }
  })();
  done.catch(() => {}).finally(() => markPlaced());
  return { placed, done };
}

/** A take that lost its record exchange: let the page go (an adopted live page keeps running) and restore the owner. */
async function giveBack(tabId: string, prev: Owners[string] | undefined, epoch: number | undefined) {
  const me = viewInstance();
  const info = pages.value[tabId];
  if (info?.wvId && prev?.wvId === info.wvId && prev.instance !== me) detachPage(tabId);
  else if (held(tabId)) await closePage(tabId, { keepClaim: true });
  setPage(tabId, { elsewhere: true });
  await serial(() => restoreOwner(tabId, prev, epoch, { dropSelf: true }));
}
/** Bind a live engine page (already adopted by this view) to its tab: no load, no navigation, only state, surface and bounds. */
async function bindLivePage(t: Tab, id: string, owner: Owners[string] | undefined, adopted: Awaited<ReturnType<typeof wv.adopt>> | undefined, adapter: "native" | "offscreen" | undefined) {
  const tabId = t.id;
  wvToTab.set(id, tabId);
  setPage(tabId, { wvId: id, engine: adopted?.engine ?? owner?.engine, adapter, loading: adopted?.loading ?? owner?.loading ?? false, elsewhere: false, failed: owner?.failed });
  if (adapter === "offscreen") { openSurface(id, tabId); startFrames(); } else if (!externalBrowser() && mode.value !== "iframe") mode.value = "native";
  const muted = t.muted ?? adopted?.muted ?? false;
  await setTabMuted(tabId, muted);
  for (const event of earlyEvents.get(id) ?? []) onEvent(event);
  earlyEvents.delete(id);
  await applyBounds(); scheduleSync(); await publishOwner(tabId);
}

/**
 * After this view started again (the shell's webview reloaded, the window came back) the engine may still hold the page this
 * tab had. The owners record names it: re-attach to that page, whatever instance wrote it, instead of making a second one
 * and loading the address again. Answers false (nothing bound) when there is no such page, so the caller creates one.
 */
async function reattachOwnPage(tab: Tab): Promise<boolean> {
  if (mode.value === "iframe") return false;
  const owner = (await readOwners())[tab.id];
  if (!owner?.wvId || owner.transferring || owner.instance !== viewInstance() && Date.now() - owner.at < OWNER_TTL) return false;
  const wvId = owner.wvId;
  if (wvToTab.has(wvId) && wvToTab.get(wvId) !== tab.id) return false;
  const res = await Promise.resolve().then(() => wv.list()).catch(() => undefined);
  const row = res?.webviews?.find((w) => w.id === wvId) as { id: string; loading?: boolean; engine?: string; nativeCef?: boolean } | undefined;
  if (!row) return false;
  let adopted: Awaited<ReturnType<typeof wv.adopt>> | undefined;
  wv.onEvent(onEvent);
  const madeBy = claimedFrom.get(tab.id) ?? owner.instance;
  claimedFrom.delete(tab.id);
  if (row.nativeCef && madeBy === viewInstance()) {
    // The built-in Chromium engine keeps a page under the view that made it and has no adoption to ask for (the host
    // refuses it). This view is that view, started again: the page is still its own, so it is bound as it is. Asking
    // to adopt would be refused, and a second page would be made and loaded while the first stayed open unseen.
    adopted = { adopted: true, kind: owner.adapter ?? "native", engine: row.engine ?? owner.engine ?? "cef", loading: row.loading ?? false } as Awaited<ReturnType<typeof wv.adopt>>;
  } else {
    try { adopted = await wv.adopt(wvId); afterAdopt(wvId, adopted); } catch { adopted = undefined; }
  }
  if (adopted?.adopted !== true) {
    // A built-in Chromium page of a view that is gone cannot be moved here, and nothing else will ever show it: close
    // it before its replacement is made, so it does not keep running (sound, memory) where nobody can see it.
    if (row.nativeCef) await wv.close(wvId).catch(() => {});
    return false;
  }
  if (held(tab.id) || !tabs.value.tabs.some((x) => x.id === tab.id)) return true;
  const kind = adopted.kind === "offscreen" || adopted.kind === "native" ? adopted.kind : owner.adapter;
  await bindLivePage(tab, wvId, owner, adopted, kind);
  return true;
}

/**
 * The page step of a take: adopt the live page, or make a replacement. Under a transaction (`txn`) the adoption carries
 * its fencing token, so the host refuses it once a later take adopted the page (`FencedError`, nothing is bound here);
 * on a host known not to fence, a take under a transaction makes a replacement instead of adopting.
 */
async function adoptPage(tabId: string, txn?: Transition) {
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (!t || held(tabId) || stopTab(t)) return;
  // Finish any automatic ownership check before explicitly taking the page.
  await creating.get(tabId);
  if (held(tabId)) return;
  pendingCreates++;
  try {
    if (mode.value === "unknown") await resolveMode();
    const owner = (await readOwners())[tabId];
    const canAdoptHere = mode.value !== "iframe" || owner?.adapter === "offscreen";
    let adopted: Awaited<ReturnType<typeof wv.adopt>> | undefined;
    // Under a transaction only a host known to fence adopts the live page (asked before adopting, never after).
    if (owner?.wvId && canAdoptHere && (!txn || (await fencingOf(owner.wvId)) === "yes")) {
      wv.onEvent(onEvent);
      if (txn) {
        // Marked before asking: from here until a definite refusal, the host may bind the page to this view.
        liveAdoptions.set(tabId, txn);
        adopted = await fencedAdopt(owner.wvId, txn);
        // No answer: the host may have rebound the page (the call failed after the rebinding, or its answer was lost).
        // Making a replacement now would strand that page here; end the take instead, leaving the recoverable marker,
        // and the previous holder adopts its page back with a higher token (`reclaim`), whichever way the host went.
        if (adopted === undefined) throw new Error("The page could not be moved to this window. It stays where it was.");
        if (adopted.adopted !== true) liveAdoptions.delete(tabId); // a definite refusal: nothing was bound here
        if (adopted.adopted !== true && adopted.reason === "fenced") throw new FencedError();
      } else {
        try { adopted = await wv.adopt(owner.wvId); afterAdopt(owner.wvId, adopted); } catch { /* older/cross-window hosts need a replacement */ }
      }
    }
    // Preempted while asking the host (a later take won meanwhile): do not publish this view over the winner.
    if (txn && adopted?.adopted !== true && !(await txn.current())) throw new FencedError();
    const adoptedKind = adopted?.kind === "offscreen" || adopted?.kind === "native" ? adopted.kind : owner?.adapter;
    const samePage = adopted?.adopted === true && !!owner?.wvId && (mode.value !== "iframe" || adoptedKind === "offscreen");
    // Conditional on the record epoch: a take never overwrites the entry of a newer take (or its commit), so a mover
    // preempted after its adoption cannot publish itself over the winner.
    let outranked = false;
    await serial(() => updateOwners((cur) => {
      outranked = !!txn && !supersedes(cur, tabId, viewInstance(), txn.fence);
      if (outranked) return undefined;
      const o = claim(cur, tabId, viewInstance(), Date.now());
      o[tabId] = { ...o[tabId], wvId: samePage ? owner.wvId : undefined, transferring: !samePage, epoch: txn?.fence };
      return o;
    }, { strict: true }));
    if (outranked) throw new FencedError();
    // The entry just written stands for `txn?.fence`; keep `ownerSummary` (heartbeats, publishOwner) stamping the same.
    if (txn) recordGen.set(tabId, txn.fence); else recordGen.delete(tabId);
    if (samePage && owner?.wvId) {
      await bindLivePage(t, owner.wvId, owner, adopted, adoptedKind);
      return;
    }
    pendingTransferOwners.set(tabId, owner);
    setPage(tabId, { elsewhere: false });
    try { await ensurePage(t); } finally {
      pendingTransferOwners.delete(tabId);
      if (pendingCommits.has(tabId)) { /* wait for async initial navigation commit/rollback */ }
      else if (held(tabId)) await publishOwner(tabId);
      else await serial(async () => {
        // Put back the owner this take started from (exactly as it was), iff the entry is still the one it wrote.
        const written = await updateOwners((o) => {
          if (!wroteEntry(o, tabId, txn?.fence)) return undefined;
          if (owner) o[tabId] = owner; else delete o[tabId];
          return o;
        });
        if (written) setPage(tabId, { elsewhere: heldElsewhere(owner) });
      });
    }
  } finally { pendingCreates--; if (!pendingCreates) earlyEvents.clear(); }
}

// ---------------------------------------------------------------- lifecycle

/** Make sure `tab` has a live page (webview or iframe entry). Safe to call repeatedly. */
export function ensurePage(tab: Tab): Promise<void> {
  const close = closing.get(tab.id);
  if (close) return close.then(() => { const fresh = tabs.value.tabs.find((t) => t.id === tab.id); return fresh ? ensurePage(fresh) : undefined; });
  if (isInternal(tab.url) || !isWebUrl(tab.url) || tab.sleeping || putAway(tab)) return Promise.resolve();
  // The organization's policy decides before any page is opened (a new tab, a restored one, a pop-up): a blocked tab gets a card, not a page.
  if (stopTab(tab, orgPolicy.value, { before: !(pages.value[tab.id]?.wvId || iframeSrc.value[tab.id]) })) { if (pages.value[tab.id]?.wvId || iframeSrc.value[tab.id]) void closePage(tab.id); return Promise.resolve(); }
  // A tab whose project profile is gone (deleted, or never made on this computer) waits: it must not open with another profile.
  if (holdIfProfileMissing(tab)) { if (pages.value[tab.id]?.wvId) void closePage(tab.id); return Promise.resolve(); }
  if (held(tab.id)) return Promise.resolve();
  const inflight = creating.get(tab.id);
  if (inflight) {
    if (createdIn.get(inflight) === epochOf(tab.id)) return inflight;
    // The tab slept and woke while the engine was making its page, so that page will be let go: another one is made after it.
    return inflight.catch(() => {}).then(() => { const fresh = findTab(tabs.value.tabs, tab.id); return fresh ? ensurePage(fresh) : undefined; });
  }
  const began = epochOf(tab.id);
  const p = (async () => {
    if (mode.value === "unknown") await resolveMode();
    await enginesSettled();
    if (held(tab.id)) return;
    const placement = await acquire(tab.id).catch(() => "unconfirmed" as const);
    if (held(tab.id) || !tabs.value.tabs.some((t) => t.id === tab.id)) return;
    // It listens from here on, also with no page of its own: the word that the other view closed is what frees the tab.
    if (placement === "elsewhere") { wv.onEvent(onEvent); setPage(tab.id, { elsewhere: true, failed: undefined }); return; }
    if (placement === "unconfirmed") {
      setPage(tab.id, { elsewhere: false, loading: false, failed: "Mini couldn’t confirm the tab’s location. Try again." });
      return;
    }
    if (pages.value[tab.id]?.elsewhere) setPage(tab.id, { elsewhere: false });
    // The tab may have been sent on, or home, while its place was asked for: its page opens where the tab is now.
    tab = tabs.value.tabs.find((t) => t.id === tab.id) ?? tab;
    if (!isWebUrl(tab.url) || stopTab(tab)) return;
    // The page of a window that another page opened is there already, in the engine of that page.
    const opened = openedPages.get(tab.id);
    const target = targetFor(opened ? { ...tab, engine: opened.engine } : tab);
    const ask = opened ? null : askFor(tab, target);
    if (ask) {
      // A site rule sends this tab to another engine: wait for the person before opening anything.
      const had = pages.value[tab.id]?.askEngine;
      if (!had || had.engine !== ask.engine || had.host !== ask.host) setPage(tab.id, { askEngine: ask, loading: false });
      return;
    }
    if (pages.value[tab.id]?.askEngine) setPage(tab.id, { askEngine: undefined });
    if (await reattachOwnPage(tab).catch(() => false)) return;
    noteWaking(tab.id);
    if (target.kind === "native" && mode.value === "iframe") {
      const failure = iframeIsolationError(tab) ?? (pendingTransferOwners.get(tab.id)?.wvId ? iframeReplacementError : undefined);
      if (failure) { setPage(tab.id, { failed: failure, loading: false }); return; }
      iframeSrc.value = { ...iframeSrc.value, [tab.id]: tab.url };
      setPage(tab.id, { loading: true, unanswered: true, loadStart: Date.now(), failed: undefined, ...trailState(trailOf(tab)) });
      return;
    }
    await createNative(tab, target);
  })().finally(() => creating.delete(tab.id));
  createdIn.set(p, began);
  creating.set(tab.id, p);
  return p;
}

const GRANT_HINT = "Mini hasn't allowed the Browser to show web pages. Open Library › Installed › Browser and allow “Show web pages”.";

/** Puts one of this view's pages to sleep for another (tabManager.ts), while the page effects run. */
let makeRoom: ((among: (id: string) => boolean) => Promise<boolean>) | undefined;

async function createNative(tab: Tab, target: Target = targetFor(tab), replacing?: PageInfo, optsEngine?: string | null): Promise<CreateOutcome> {
  const epoch = epochOf(tab.id);
  const off = target.kind === "offscreen";
  const sampled = off ? measureBox() : await measure();
  const measured = sampled && sampled.w >= 2 && sampled.h >= 2 ? sampled : null;
  // Hidden agent work needs a viewport even without a mounted pane. First show measures again.
  const b = measured ?? { x: 0, y: 0, w: 1000, h: 700 };
  // Start active, uncovered native tabs visible immediately so WebKit launches at foreground QoS
  // instead of stalling load_url behind a hidden NSView until a later wv.show round-trip.
  const startVisible = target.id !== "cef" && !replacing && !off && measured !== null && visible.value && !cover.value && !ownHidden && !pendingNativeHides.size && activeTab.value?.id === tab.id;
  // An engine that is a program Mini has to start can take a while the first time: say so, instead of an empty page.
  if (off) setPage(tab.id, { starting: shortName(engineById(target.id)), failed: undefined, failedEngine: undefined });
  wv.onEvent(onEvent);
  pendingCreates++;
  const popup = replacing || target.id === "cef" ? undefined : openedPages.get(tab.id)?.popup;
  openedPages.delete(tab.id);
  try {
    wv.onEvent(onEvent);
    const create = () => wv.create({ url: tab.url, bounds: b, ...(startVisible ? { visible: true } : {}), private: tab.private, agent: tab.agent, ...projectArg(tab), engine: target.id, scale: off ? dpr() : undefined, thirdPartyCookies: cookiePolicy(), ...darkStart(tab), ...holdStart(tab), ...(popup ? { popup } : {}) });
    // An engine keeps only so many pages open. When it is full, the page used longest ago makes room, as with fewer tabs kept in memory.
    const made = await create().catch(async (e) => {
      for (let full: unknown = e; ;) {
        if ((full as MiniApiError)?.code !== "conflict" || !(await makeRoom?.((id) => isOff(pages.value[id]) === off))) throw full;
        try { return await create(); } catch (again) { full = again; }
      }
    });
    const { id } = made;
    if ((pageEpoch.get(tab.id) ?? 0) !== epoch || !tabs.value.tabs.some((t) => t.id === tab.id && !t.sleeping && !putAway(t))) {
      await wv.close(id).catch(() => {}); return "failed";
    }
    const owner = (await readOwners())[tab.id];
    if (owner && owner.instance !== viewInstance()) { await wv.close(id).catch(() => {}); if (replacing) detachPage(tab.id); return "failed"; }
    const early = earlyEvents.get(id) ?? [];
    if (replacing || owner?.transferring) {
      await Promise.resolve(); // include queued native load errors without timer/fake-timer hazards
      const freshEarly = earlyEvents.get(id) ?? early;
      const failure = freshEarly.find((e) => e.event === "loadError" || e.kind === "loadError" || e.error);
      if (made.navigationError?.trim() || failure) {
        await wv.close(id).catch(() => {});
        throw new Error(made.navigationError || failure?.error || failure?.message || "The destination page could not load.");
      }
    }
    const postMicroEarly = earlyEvents.get(id) ?? [];
    const settledAlready =
      made.loading === false ||
      postMicroEarly.some(isLoadFinished);
    const deferCommit = !settledAlready && (!!replacing || !!owner?.transferring);
    if (replacing) {
      if (deferCommit) {
        if (replacing.wvId) {
          const hidden = await hideView(replacing.wvId, replacing);
          if (pageEpoch.get(tab.id) !== epoch || pages.value[tab.id]?.wvId !== replacing.wvId) {
            await wv.close(id).catch(() => {});
            return "failed";
          }
          if (!hidden && !isOff(replacing)) {
            await wv.close(id).catch(() => {});
            throw new Error("The current page could not be hidden.");
          }
          wvToTab.delete(replacing.wvId);
        }
        const timer = setTimeout(() => rollbackPending(tab.id, "The destination page timed out while loading."), 30_000);
        (timer as unknown as { unref?: () => void }).unref?.();
        pendingCommits.set(tab.id, { kind: "switch", destWvId: id, replacing, nextEngineOpt: optsEngine, targetInfo: target.info, timer });
      } else if (replacing.wvId) {
        letDownloadsGo(replacing.wvId); wvToTab.delete(replacing.wvId); forgetPageAudio(replacing.wvId); forgetPageSharing(replacing.wvId); sentBounds.delete(replacing.wvId); sentVis.delete(replacing.wvId); closeSurface(replacing.wvId);
        await wv.close(replacing.wvId).catch(() => {});
        dropTabPrompts(tab.id);
        for (const hook of closedHooks) { try { hook(tab.id, replacing.wvId); } catch { /* cleanup */ } }
      }
    } else if (deferCommit && owner?.transferring) {
      const timer = setTimeout(() => rollbackPending(tab.id, "The destination page timed out while loading."), 30_000);
      (timer as unknown as { unref?: () => void }).unref?.();
      pendingCommits.set(tab.id, {
        kind: "transfer",
        destWvId: id,
        prevOwner: pendingTransferOwners.get(tab.id),
        epoch: recordGen.get(tab.id),
        ...(optsEngine !== undefined ? { nextEngineOpt: optsEngine, targetInfo: target.info } : {}),
        timer,
      });
    }
    if (tab.muted !== undefined) await mutePage(id, tab.muted, tab.id, { ask: tab.muteAsk ?? 0 });
    // Where the tab was sent while its page was being made; that navigation found no page to go in.
    const sentTo = findTab(tabs.value.tabs, tab.id)?.url ?? tab.url;
    if (!isWebUrl(sentTo) && !deferCommit && !replacing) {
      if (pages.value[tab.id]) setPage(tab.id, { loading: false, starting: undefined });
      await wv.close(id).catch(() => {});
      return "failed";
    }
    loads.resetHost(tab.id);
    loads.begin(tab.id);
    if (!deferCommit || !replacing) { const { [tab.id]: _src, ...src } = iframeSrc.value; iframeSrc.value = src; }
    // The host may say how it made the page; believe it over our guess.
    const offscreen = made.kind === "offscreen" || made.offscreen === true || (made.kind !== "native" && off);
    if (!offscreen && !externalBrowser() && mode.value !== "iframe") mode.value = "native";
    wvToTab.set(id, tab.id);
    sentBounds.set(id, toSent({ x: b.x, y: b.y, w: b.w, h: b.h }, offscreen ? dpr() : undefined)); // `create` carries no radius: the first place sends it
    setPage(tab.id, { wvId: id, loading: made.loading ?? true, unanswered: made.loading !== false || undefined, canBack: made.canGoBack, canForward: made.canGoForward, elsewhere: false, askEngine: undefined, loadStart: Date.now(), failed: undefined, failedEngine: undefined, starting: undefined, adapter: offscreen ? "offscreen" : "native", engine: made.engine ?? target.id });
    if (offscreen) { openSurface(id, tab.id); startFrames(); }
    loads.accepts(tab.id, made.loadVersion);
    const moved = sentTo !== tab.url && isWebUrl(sentTo);
    if (popup && !moved) {
      // What it did before it had a tab to tell.
      if (made.url && made.url !== tab.url) onEvent({ type: "webview.event", id, event: "navigated", url: String(made.url) });
      if (made.title) onEvent({ type: "webview.event", id, event: "title", title: String(made.title) });
    }
    if (!moved) for (const event of earlyEvents.get(id) ?? []) onEvent(event);
    earlyEvents.delete(id);
    if (moved) void navigate(tab.id, sentTo, { record: false }).catch(() => {});
    if (pages.value[tab.id]?.wvId !== id) return deferCommit ? "rolled_back" : "failed";
    if (made.loading === false && pages.value[tab.id]?.loading === false) restorePageScroll(tab.id);
    if (pages.value[tab.id]?.loading) {
      // A fast page can finish before create returns its id or the event socket opens.
      const initial = loadVersion.get(id);
      void Promise.resolve().then(() => wv.list()).then((res) => {
        const row = res?.webviews?.find((p) => p.id === id);
        if (pages.value[tab.id]?.wvId === id && loadVersion.get(id) === initial && !pendingLoads.has(id) && row?.loading === false) {
          onEvent({ type: "webview.event", id, event: "loaded" });
        }
      }).catch(() => {});
    }
    if (!deferCommit) void publishOwner(tab.id).catch(() => {});
    if (tab.zoom && tab.zoom !== 1) void wv.zoom(id, tab.zoom).catch(() => {});
    scheduleSync();
    return deferCommit ? "pending" : "committed";
  } catch (e) {
    if (replacing) { setPage(tab.id, { starting: undefined }); throw e; }
    const code = (e as MiniApiError).code;
    // It was done before its tab was there, as a sign-in is that has nothing to ask.
    if (popup && code === "not_found") { setPage(tab.id, { loading: false, starting: undefined }); closeItself?.(tab.id); return "failed"; }
    // The engine cannot keep this project's profile apart (macOS before 14): say so and never fall back to a shared store.
    if (tab.profile && (e as MiniApiError & { detail?: { reason?: string } }).detail?.reason === "store_unavailable") {
      projectsSupported.value = false;
      profileHeld.value = { ...profileHeld.value, [tab.id]: (e as Error).message };
      setPage(tab.id, { loading: false, starting: undefined });
      return "failed";
    }
    // Only a host that is not a desktop switches to the iframe fallback. In the desktop window a refusal is an error to show.
    if (mode.value === "unknown" && code === "unsupported_role") {
      mode.value = "iframe";
      // This tab's own creation is still in flight, so place its frame here; the others go through ensurePage.
      const failure = iframeIsolationError(tab) ?? (pendingTransferOwners.get(tab.id)?.wvId ? iframeReplacementError : undefined);
      if (failure) setPage(tab.id, { failed: failure, loading: false, starting: undefined });
      else {
        iframeSrc.value = { ...iframeSrc.value, [tab.id]: tab.url };
        setPage(tab.id, { loading: true, unanswered: true, loadStart: Date.now(), failed: undefined, starting: undefined, ...trailState(trailOf(tab)) });
      }
      // Lazy restore: only tabs that already asked for a page (the active one, a page an agent or a link opened) move to
      // frames now. Restored background tabs stay records (title, favicon, thumbnail) until they are first activated.
      const act = activeTab.value?.id;
      for (const t of tabs.value.tabs) {
        if (t.id === tab.id || t.sleeping || t.snoozedUntil || !isWebUrl(t.url)) continue;
        if (t.id === act || pages.value[t.id]) void ensurePage(t);
      }
    } else {
      const grant = code === "capability_not_granted" || code === "capability_not_declared" || code === "forbidden";
      // A page that cannot open says why, in the page area, with a way forward: never an empty page.
      const engineFailed = off && !grant;
      setPage(tab.id, {
        failed: grant ? GRANT_HINT : engineFailed ? engineFailureText(e, engineById(target.id)) : (e as Error).message,
        failedEngine: engineFailed ? target.id : undefined,
        starting: undefined, loading: false,
      });
    }
    return "failed";
  } finally {
    pendingCreates--;
    if (!pendingCreates) earlyEvents.clear();
  }
}

/** The card's "Open in Built-in": this tab only (Settings › Browser engine changes the default for new tabs). */
export async function useBuiltIn(tabId: string) {
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (!t) return;
  if (held(tabId)) { await reopenTab(tabId, { engine: "system" }); return; }
  setPage(tabId, { failed: undefined, failedEngine: undefined, starting: undefined });
  await dispatch({ type: "update", id: tabId, patch: { engine: "system" } });
  const fresh = tabs.value.tabs.find((x) => x.id === tabId);
  if (fresh) await ensurePage(fresh);
}

/** Try again after a failure (the card's button). */
export function retryPage(tabId: string) {
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (!t) return Promise.resolve();
  const hadWv = !!pages.value[tabId]?.wvId;
  // Asked for again, the address has yet to answer: a slow site is told of once more, and Stop brings the card back.
  setPage(tabId, { failed: undefined, failedEngine: undefined, ...(hadWv ? { unanswered: true } : {}) });
  if (hadWv) {
    // navigate reports failures only for the webview and load it started. Do not publish its error again after a newer load.
    return navigate(tabId, t.url, { record: false }).catch(() => {});
  }
  if (iframeSrc.value[tabId]) {
    const { [tabId]: _old, ...rest } = iframeSrc.value;
    iframeSrc.value = rest;
  }
  return ensurePage(t);
}

/** Where the page area sits in the app frame (viewport px), or null before it is mounted. */
export const pageContainerRect = (): DOMRect | null => container?.getBoundingClientRect() ?? null;

/**
 * A PNG of `rect` (app-frame viewport px) cut from the tab's page as shown now, or null when it cannot be had (no native view, no
 * app frame, the capture failed, the area misses the page). With `maxSide` the crop is drawn scaled down so its longest side is at
 * most that many pixels. Which tabs may be pictured at all is the caller's rule: this only reads what the engine hands back.
 */
export async function capturePageRect(tabId: string, rect: PageRect, maxSide?: number): Promise<{ mediaType: "image/png"; data: string } | null> {
  const info = pages.value[tabId];
  const c = pageContainerRect();
  if (!c || !info?.wvId || isOff(info) || typeof document === "undefined") return null;
  const shot = await wv.capture(info.wvId).catch(() => undefined);
  const src = shot?.dataUrl ?? (shot?.png ? `data:image/png;base64,${shot.png}` : null);
  if (!src) return null;
  const img = new Image();
  img.src = src;
  await img.decode().catch(() => undefined);
  const box = cropBox(rect, c, img.naturalWidth, img.naturalHeight);
  if (!box) return null;
  const size = maxSide === undefined ? { w: box.w, h: box.h } : pictureSize(box.w, box.h, maxSide);
  const cv = document.createElement("canvas");
  cv.width = size.w; cv.height = size.h;
  cv.getContext("2d")?.drawImage(img, box.x, box.y, box.w, box.h, 0, 0, size.w, size.h);
  const data = cv.toDataURL("image/png").replace(/^data:image\/png;base64,/, "");
  return data ? { mediaType: "image/png", data } : null;
}

let closeItself: ((tabId: string) => void) | undefined;
/** What a tab does whose page closed itself (`window.close()`). One listener: selfClose.ts. */
export const onClosesItself = (fn: typeof closeItself) => { closeItself = fn; };

const closedHooks = new Set<(tabId: string, wvId?: string) => void>();
/** Run `fn` whenever a tab's page is closed (to drop what was remembered about it). */
export const onPageClosed = (fn: (tabId: string, wvId?: string) => void) => { closedHooks.add(fn); };

export function closePage(tabId: string, opts: { keepClaim?: boolean } = {}): Promise<void> {
  const existing = closing.get(tabId);
  if (existing) return existing;
  const task = closeOwnedPage(tabId, opts).finally(() => closing.delete(tabId));
  closing.set(tabId, task); return task;
}
async function closeOwnedPage(tabId: string, opts: { keepClaim?: boolean }) {
  // Off the screen first, before anything is awaited: a closed tab must never stay visible while the close runs.
  hidePageNow(tabId);
  bumpEpoch(tabId);
  inspectedTabs.delete(tabId);
  forgetTabRead(tabId);
  const pending = pendingCommits.get(tabId);
  if (pending) {
    dropPending(tabId);
    clearTimeout(pending.timer);
    if (pending.kind === "switch" && pending.replacing.wvId) {
      const oldId = pending.replacing.wvId;
      letDownloadsGo(oldId); wvToTab.delete(oldId); loadVersion.delete(oldId); pendingLoads.delete(oldId); forgetPageAudio(oldId); forgetPageSharing(oldId); sentBounds.delete(oldId); sentVis.delete(oldId); closeSurface(oldId);
      await wv.close(oldId).catch(() => {});
    }
  }
  const info = pages.value[tabId];
  if (info?.wvId) {
    const owner = (await readOwners())[tabId];
    // Another live view holds this page: let it go here and leave it to that view. A holder that stopped refreshing is
    // gone, so the page is closed here instead of being left on screen with nobody to close it.
    if (owner?.wvId === info.wvId && owner.instance !== viewInstance() && Date.now() - owner.at < OWNER_TTL) { detachPage(tabId); return; }
  }
  for (const f of closedHooks) { try { f(tabId, info?.wvId); } catch { /* a hook must not stop a close */ } }
  if (info?.wvId) { letDownloadsGo(info.wvId); wvToTab.delete(info.wvId); loadVersion.delete(info.wvId); pendingLoads.delete(info.wvId); forgetPageAudio(info.wvId); forgetPageSharing(info.wvId); sentBounds.delete(info.wvId); sentVis.delete(info.wvId); closeSurface(info.wvId); await wv.close(info.wvId).catch(() => {}); }
  const { [tabId]: _p, ...rest } = pages.value; pages.value = rest;
  const { [tabId]: _s, ...rest2 } = iframeSrc.value; iframeSrc.value = rest2;
  loads.drop(tabId);
  forgetFrame(tabId);
  firstVisit.delete(tabId);
  loadBegan.delete(tabId);
  scrollRestore.delete(tabId);
  recordGen.delete(tabId);
  progressGate.cancel(tabId);
  openedPages.delete(tabId);
  forgetTab(tabId);
  forgetNotes(tabId);
  dropTabPrompts(tabId);
  if (audible.value.has(tabId)) { const n = new Set(audible.value); n.delete(tabId); audible.value = n; }
  // A slept or closed page has lost its form input; a woken page starts clean and is checked again when next hidden.
  setFormDirty(tabId, false);
  void opts;
}

const MAX_SLEPT_SCROLLS = 512;
const preconnectSeen = new Map<string, number>();

/**
 * Speculatively warm DNS + TCP/TLS/QUIC for an `http(s)` URL (30s deduplicated) on tab hover or omnibox intent
 * so navigating or waking a hibernated tab out of 5,000 starts rendering immediately.
 */
export function preconnectUrl(url: string | undefined): void {
  if (!url || standalone || !mini.cap) return;
  if (!url.startsWith("https://") && !url.startsWith("http://")) return;
  if (blockFor(url)) return; // not even a connection to a site the organization blocks
  const slash = url.indexOf("/", url.indexOf("://") + 3);
  const origin = slash > 0 ? url.slice(0, slash) : url;
  const now = Date.now();
  const prev = preconnectSeen.get(origin);
  if (prev !== undefined && now - prev < 30_000) return;
  if (preconnectSeen.size >= 128) preconnectSeen.clear();
  preconnectSeen.set(origin, now);
  void mini.cap("host.webview", "preconnect", { url: origin }).catch(() => {});
}

export async function sleepTab(tabId: string, stillAllowed?: () => boolean) {
  // BRW-29: where the page was scrolled, read (briefly) before it goes, so waking it lands there instead of at the top.
  const at = pages.value[tabId]?.wvId && !isOff(pages.value[tabId]) ? await readScroll(tabId, 300) : undefined;
  if (stillAllowed && !stillAllowed()) return;
  await dispatch({ type: "sleep", id: tabId });
  const list = tabs.value.tabs;
  if (findTab(list, tabId)?.sleeping) {
    await closePage(tabId);
    // The tab may have been closed while its page was going: remember nothing for it.
    if (!findTab(tabs.value.tabs, tabId)) return;
    for (const id of sleptAt.keys()) if (!findTab(tabs.value.tabs, id)) sleptAt.delete(id);
    if (sleptAt.size >= MAX_SLEPT_SCROLLS) {
      const oldest = sleptAt.keys().next().value;
      if (oldest !== undefined) sleptAt.delete(oldest);
    }
    sleptAt.set(tabId, worthRestoring(at) ? at : null);
  }
}

/** How many more pages may open without one the person has open being put to sleep for it. */
export function freePageSlots(): number {
  const { maxLiveTabs } = settings.peek();
  const mem = "hostMemoryBytes" in miniEnv && typeof miniEnv.hostMemoryBytes === "function" ? miniEnv.hostMemoryBytes() : undefined;
  const now = "hostResources" in miniEnv && typeof miniEnv.hostResources === "function" ? miniEnv.hostResources() : undefined;
  const max = effectiveMaxLiveTabs(maxLiveTabs > 0 ? maxLiveTabs : DEFAULT_MAX_LIVE_TABS, mem, now);
  const front = activeTab.peek(), ps = pages.peek();
  // The tab in front counts even while its page is still to be made.
  const open = Object.values(ps).filter((p) => p.wvId).length + (front && isWebUrl(front.url) && !ps[front.id]?.wvId ? 1 : 0);
  return Math.max(0, max - open);
}

/**
 * Load a tab's page while nobody looks at it (a set of pages getting ready: pageSets.ts), and answer once it is there. It is silent and
 * no visit until the person opens the tab. After `ms` a page that is not there yet is let go: it loads when it is opened, like any other.
 * `again`: the tab was there before, so its page goes back to `url` and loads anew, unless something is typed in it.
 */
export async function loadUnseen(tabId: string, url: string, again: boolean, ms: number): Promise<"loaded" | "left" | "failed"> {
  if (mode.peek() === "unknown") await resolveMode();
  const get = () => findTab(tabs.peek().tabs, tabId);
  const tab = get();
  // Frames (no desktop) load only what is shown. A page that an engine draws for this tab already can load anywhere.
  if (!tab || (mode.peek() === "iframe" && !pages.peek()[tabId]?.wvId) || activeTab.peek()?.id === tabId || pages.peek()[tabId]?.elsewhere) return "left";
  const had = !!pages.peek()[tabId]?.wvId;
  if (had && !again) return "left";
  if (had && (await Promise.race([evalIn<boolean>(tabId, FORM_DIRTY_SCRIPT).catch(() => undefined), sleep(FORM_CHECK_MS).then(() => undefined)])) !== false) return "left";
  const fresh = get();
  if (!fresh || activeTab.peek()?.id === tabId) return "left";
  markUnseen(tabId);
  const from = pages.peek()[tabId]?.loadCompletion ?? 0, end = Date.now() + ms;
  const state = (): "loaded" | "left" | "failed" | undefined => {
    const p = pages.peek()[tabId];
    if (!get() || activeTab.peek()?.id === tabId || p?.elsewhere || p?.askEngine) return "left";
    if (p?.failed) return "failed";
    return p?.wvId && !p.loading && (p.loadCompletion ?? 0) > from ? "loaded" : undefined;
  };
  try {
    if (had || fresh.url !== url) await navigate(tabId, url, { record: false });
    else { if (fresh.sleeping) await dispatch({ type: "wake", id: tabId }); const t = get(); if (t) await ensurePage(t); }
  } catch { return "failed"; }
  for (;;) {
    const done = state();
    if (done === "loaded" || done === "left") return done;
    if (done === "failed" || Date.now() >= end) {
      // Off a computer with no network, or a site that does not answer: nothing half-loaded waits for the person.
      if (activeTab.peek()?.id !== tabId) await closePage(tabId);
      return "failed";
    }
    await new Promise<void>((resolve) => {
      let off = () => {};
      const timer = setTimeout(() => { off(); resolve(); }, Math.max(1, end - Date.now()));
      off = effect(() => { void pages.value; void activeTab.value; void tabs.value; if (untracked(state)) { clearTimeout(timer); resolve(); queueMicrotask(() => off()); } });
    });
  }
}

/**
 * The host hibernated this tab's page. The tab shows as sleeping (title, address, favicon kept) but its page id stays: showing the
 * tab again makes the host revive that same page, so nothing is closed, created or navigated here.
 */
export async function markHibernated(tabId: string) {
  if (!pages.value[tabId]?.wvId) return;
  // The shown tab is never put to sleep, and neither is the active one while the window is occluded.
  if (activeTab.value?.id === tabId) return;
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (!t || t.sleeping) return;
  await dispatch({ type: "sleep", id: tabId });
}

/** BRW-29: the tab's page is being made again after it slept: queue its scroll position for the load and note that it is waking. */
function noteWaking(tabId: string) {
  if (!sleptAt.has(tabId)) return;
  const at = sleptAt.get(tabId);
  sleptAt.delete(tabId);
  if (worthRestoring(at)) scrollRestore.set(tabId, at);
  waking.set(tabId, worthRestoring(at));
}

// ---------------------------------------------------------------- visibility sync

/**
 * Why a hide is sent: the active tab hidden only because the Browser's view is not visible (window minimized, off stage,
 * behind another) is occluded, not a plain hidden tab. A tab switch, a cover or an own pop-up stays a plain hide.
 */
function hideReason(tabId: string | undefined): "occluded" | undefined {
  return tabId !== undefined && activeTab.value?.id === tabId && !visible.value && !cover.value && !ownHidden ? "occluded" : undefined;
}

function wantedPageId() {
  const act = activeTab.value;
  if (!visible.value || cover.value || ownHidden || !act || isInternal(act.url)) return;
  const info = pages.value[act.id];
  return info && !info.failed && !info.askEngine ? info.wvId : undefined;
}

/**
 * A native page is in front of what the Browser draws in its page area, or is about to be (it is loading, or one of the Browser's
 * own pop-ups has put it away for a moment): a quiet toast said now would be under it (pageNotice.ts).
 */
function nativePageInFront(): boolean {
  const act = activeTab.peek();
  if (mode.peek() !== "native" || !visible.peek() || cover.peek() || !act || isInternal(act.url)) return false;
  const info = pages.peek()[act.id];
  return !info || !(isOff(info) || info.failed || info.askEngine || info.elsewhere);
}

// A hide sent by a close or menu can still be in flight when the next tab requests a reveal.
const pendingNativeHides = new Map<string, Promise<boolean>>();
/** Hidden pages the host was told are only off screen with their window (`reason: "occluded"`), not put away. */
const sentOccluded = new Set<string>();
/**
 * A page hidden for a plain reason (one of the Browser's own pop-ups, a cover) whose window then went off screen: tell
 * the host it is now only occluded, so its governor keeps it awake like the rest of a minimised window's pages.
 */
function upgradeHide(id: string, tabId: string): Promise<unknown> | undefined {
  // Whatever hid it first (a pop-up or a cover may still be up), the active tab of a view that is off screen is occluded.
  if (sentOccluded.has(id) || pendingNativeHides.has(id) || visible.value || activeTab.value?.id !== tabId) return undefined;
  sentOccluded.add(id);
  return Promise.resolve().then(() => wv.hide(id, { reason: "occluded" })).catch(() => { sentOccluded.delete(id); });
}
function hideView(id: string, info: PageInfo, reason?: "occluded"): Promise<boolean> {
  const pending = pendingNativeHides.get(id);
  if (pending) return pending;
  sentVis.set(id, false);
  for (const old of sentOccluded) if (!wvToTab.has(old)) sentOccluded.delete(old);
  if (reason) sentOccluded.add(id); else sentOccluded.delete(id);
  checkFormDirty(id, info);
  const native = !isOff(info);
  if (native && "clearFastBounds" in miniEnv && typeof miniEnv.clearFastBounds === "function") {
    miniEnv.clearFastBounds(id);
  }
  const hide = async () => {
    // Retry a native hide once. Leave any further recovery to a later visibility change.
    for (let attempt = 0; attempt < (native ? 2 : 1); attempt++) {
      try {
        await (reason ? wv.hide(id, { reason }) : wv.hide(id));
        return true;
      } catch (error) {
        if (!wvToTab.has(id) || (error instanceof MiniApiError && error.code === "not_found")) return true;
      }
    }
    sentVis.delete(id);
    return false;
  };
  const result = hide();
  if (!native) return result;
  pendingNativeHides.set(id, result);
  void result.then(() => pendingNativeHides.delete(id));
  return result;
}

let syncing = false, syncAgain = false;
export function scheduleSync() { void sync(); }
async function sync() {
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  try {
    do {
      syncAgain = false;
      const resize = layoutDirty;
      layoutDirty = false;
      const active = wantedPageId();
      const tasks: Promise<unknown>[] = [];
      let syncActive: (() => Promise<void>) | undefined;
      for (const [tabId, info] of Object.entries(pages.value)) {
        const id = info.wvId;
        if (!id) continue;
        if (active === id) {
          syncActive = async () => {
            // T1: the switch to a CEF tab, from the first look at the layout to the page being shown.
            const switching = info.engine === "cef" && sentVis.get(id) !== true;
            if (switching) perfSwitchStart();
            const nativeHides = pendingNativeHides.size ? Promise.all(pendingNativeHides.values()) : null;
            let want = true;
            if (resize || sentVis.get(id) !== true) {
              const beforeCefShow = info.engine === "cef" && sentVis.get(id) !== true;
              const b = isOff(info) ? measureBox() : await measure(beforeCefShow);
              if (pages.value[tabId]?.wvId !== id) return;
              if (b && b.w >= 2 && b.h >= 2) {
                await place(id, b, isOff(info) ? dpr() : undefined, beforeCefShow);
                // Size in parallel, but let native surfaces clear before revealing the still-wanted page.
                if (nativeHides && (await nativeHides).includes(false)) return;
                if (layoutDirty || pages.value[tabId]?.wvId !== id) return;
                want = sentBounds.has(id) && wantedPageId() === id;
              } else want = false;
            }
            if (sentVis.get(id) === want) return;
            if (!want) { await hideView(id, info, hideReason(tabId)); return; }
            sentVis.set(id, true);
            await wv.show(id).catch(() => { sentVis.delete(id); });
            if (switching) perfSwitchShown(info.engine);
          };
          continue;
        }
        if (sentVis.get(id) === false) { const told = upgradeHide(id, tabId); if (told) tasks.push(told); continue; }
        tasks.push(hideView(id, info, hideReason(tabId)));
      }
      if (syncActive) tasks.push(syncActive().finally(perfSwitchClear));
      if (tasks.length) await Promise.all(tasks);
    } while (syncAgain);
  } finally { syncing = false; }
}

/** Back-off between the re-shows of a page whose frame stream did not restart after an adoption (`restartStream`). */
const STREAM_RETRY_MS = [250, 1_000, 4_000, 15_000];

/** An adoption rebound `wvId` here: a frame stream the host could not restart (`streamError`) is restarted from here. */
function afterAdopt(wvId: string, r: Awaited<ReturnType<typeof wv.adopt>> | undefined) {
  if (r?.adopted === true && typeof r.streamError === "string") {
    console.warn(`[browser] page ${wvId} was moved here but its frames did not restart: ${r.streamError}`);
    restartStream(wvId);
  }
}

/**
 * The host rebound the page but could not restart its frame stream: without a new `show` the view keeps the frame it
 * had (or a blank surface), because this view's cache says the page is already shown and sized (a reclaim keeps the
 * same page id, so nothing else re-sends them). Forget what was sent, so the next sync shows (restarting the stream) and
 * sizes it again; a failed show forgets itself again (`sync`), and is retried with back-off while the page is still
 * attached here and the view still wants it shown.
 */
function restartStream(wvId: string, attempt = 0) {
  sentVis.delete(wvId); sentBounds.delete(wvId);
  scheduleSync();
  const delay = STREAM_RETRY_MS[attempt];
  if (delay === undefined) return;
  setTimeout(() => {
    if (!wvToTab.has(wvId)) return; // closed, detached or replaced meanwhile
    if (sentVis.has(wvId)) return; // shown again (the stream restarted with it), or hidden on purpose
    restartStream(wvId, attempt + 1);
  }, delay);
}

/**
 * Hide the tab's native page at once, if this view is the one showing it (closing a tab, putting it to sleep). The next
 * sync shows it again if it is still wanted; a page another view shows is left alone.
 */
export function hidePageNow(tabId: string) {
  const info = pages.value[tabId];
  if (info?.wvId && sentVis.get(info.wvId) === true) void hideView(info.wvId, info);
}

// ---------------------------------------------------------------- the Browser's own pop-ups over its native page
//
// The shell answers `occlude` by painting pictures of the native pages above the app panes (CONTRACT § 5), so a picture
// of this view's own page would land on top of this view's menu. While one of the Browser's own pop-ups is open the
// Browser therefore puts its own still of the page in its page area and hides the view itself, and only then asks the
// shell to occlude (for other native pages the pop-up may cover). The still sits below the pop-up in this document.

/** The still drawn in place of the active native page while a pop-up of the Browser is open. */
export const pageStill = signal<{ tabId: string; src: string } | null>(null);
let ownHidden = false, occSeq = 0;
/** The view's own pop-up is up and its page was put away for it: a live piece is put away too (ui/PieceSpot.tsx). */
export const ownPagesAway = signal(false);
const nextFrame = () => new Promise<void>((r) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => requestAnimationFrame(() => r())) : setTimeout(r, 32)));

async function occludeOwnPage(on: boolean): Promise<void> {
  const seq = ++occSeq;
  ownPagesAway.value = on;
  if (!on) {
    ownHidden = false;
    scheduleSync();
    // The view is shown again above the still; drop the still once it is back.
    setTimeout(() => { if (seq === occSeq) pageStill.value = null; }, 120);
    return;
  }
  ownHidden = true;
  const act = activeTab.value;
  const info = act ? pages.value[act.id] : undefined;
  const id = info?.wvId;
  // Frames and streamed (offscreen) pages are part of this document already: the pop-up is drawn over them as it is.
  if (!act || !id || isOff(info)) return;
  if (sentVis.get(id) === true) {
    const shot = await Promise.race([wv.capture(id).catch(() => undefined), sleep(220).then(() => undefined)]);
    if (seq !== occSeq) return;
    const src = shot?.dataUrl ?? (shot?.png ? `data:image/png;base64,${shot.png}` : null);
    if (src) { pageStill.value = { tabId: act.id, src }; await nextFrame(); if (seq !== occSeq) return; }
  }
  if (sentVis.get(id) !== false || pendingNativeHides.has(id)) await hideView(id, info);
}

/** Hide every native page (the view is going away or hidden). Best effort and synchronous in intent. */
export function hideAllPages() {
  for (const info of Object.values(pages.value)) if (info.wvId) void hideView(info.wvId, info);
}

let ownersChannel: BroadcastChannel | undefined;

/** How often, and after how long, a page that still says "loading" is checked against the host. */
export const LOADING_CHECK_MS = 2500;
export const LOADING_STALE_MS = 4000;
/** Slow backstop for a lost layout message (the shell pushes `rect`; the container and window are observed). */
export const BOUNDS_BACKSTOP_MS = 30_000;
/** Ownership lease renewal; must stay well under OWNER_TTL (8 s) so a live view never looks gone to the others. */
export const OWNERSHIP_BEAT_MS = 3500;
/** Sound check for engines without `audible` events, while the indicator can be seen. */
export const AUDIO_POLL_MS = 5000;

/** A page the system's own web view shows (WebKit, WebView2), not Chromium. */
const isBuiltIn = (p: PageInfo | undefined): boolean => p?.adapter === "native" && !hostGoverned(p);

/** Does the host's memory governor own this page's life (hibernate when hidden and short of RAM, revive when shown)? */
export const hostGoverned = (p: PageInfo | undefined): boolean => p?.engine === "cef" && !!p.wvId;

/** What the tab manager needs to know about this view's pages (tabManager.ts). */
function lifeView(): LifeView {
  const p = pages.value, frames = iframeSrc.value;
  // A page the host governs (Chromium) is the host's to hibernate and revive, by its own idle, count and memory rules: this
  // view never closes it a second time, so it is left out of the open pages the tab manager counts and picks from.
  const governed = (id: string) => hostGoverned(p[id]);
  const openIds = new Set<string>();
  for (const id in p) if (p[id]?.wvId && !governed(id)) openIds.add(id);
  for (const id in frames) if (frames[id]) openIds.add(id);
  return {
    tabs: tabs.value,
    hasPage: (id) => (!!p[id]?.wvId && !governed(id)) || !!frames[id],
    openIds,
    hostVisit: (id) => {
      const wvId = p[id]?.wvId;
      return wvId === undefined ? undefined : JSON.stringify([wvId, pageEpoch.get(id), loadVersion.get(wvId)]);
    },
    // A page that plays sound or shares the screen is never put to sleep.
    audible: sharing.value.size ? new Set([...audible.value, ...sharing.value]) : audible.value,
    // Pages only this module knows are busy: inspected, internal, mid hand-off, being made or closed, held by a profile wait, or saving a file.
    protect: ({ id, url }) => {
      // A sandboxed preview cannot prove a form is clean. Keep it without scheduling a doomed probe per frame.
      if (frames[id] && !p[id]?.wvId && window.origin === "null") return true;
      if (!canPlace(owners.value, id, viewInstance(), Date.now()) || owners.value[id]?.transferring) return true;
      return cardInSight(id) || restingForPlayer(id) || isInternal(url) || (activeTab.value?.peek && activeTab.value.parentId === id) || inspectedTabs.has(id) || creating.has(id) || closing.has(id) || taking.has(id)
        || pendingCommits.has(id) || pendingTransferOwners.has(id) || !!p[id]?.starting || downloads.value.some((d) => d.state === "started" && d.wvId === p[id]?.wvId);
    },
  };
}

/**
 * A page shows its spinner until a `loaded` (or `loading: false`) event says it finished. When that event is lost (it
 * fired before the page was known here, while a hand-off moved the page, or for a same-document navigation the engine
 * reported as a load), the spinner would spin for good, in the toolbar and in Mini's sidebar. Ask the host now and then
 * about pages that have said "loading" for a while and finish the ones it reports idle.
 */
export async function reconcileLoading(now = Date.now()): Promise<void> {
  const stale = Object.entries(pages.value).filter(([, p]) => p.wvId && p.loading && now - (p.loadStart ?? 0) >= LOADING_STALE_MS && !pendingLoads.has(p.wvId));
  if (!stale.length) return;
  const before = new Map(stale.map(([tabId, p]) => [tabId, { wvId: p.wvId!, version: loadVersion.get(p.wvId!) }]));
  const res = await Promise.resolve().then(() => wv.list()).catch(() => undefined);
  if (!res?.webviews) return;
  for (const [tabId, b] of before) {
    const row = res.webviews.find((w) => w.id === b.wvId);
    const cur = pages.value[tabId];
    if (row?.loading !== false || cur?.wvId !== b.wvId || !cur.loading || loadVersion.get(b.wvId) !== b.version || pendingLoads.has(b.wvId)) continue;
    onEvent({ type: "webview.event", id: b.wvId, event: "loaded" });
  }
}

/** Wire reactive behaviour: wake/create the active tab's page and keep native views in step with state. */
export function startPageEffects() {
  try {
    if (typeof BroadcastChannel !== "undefined") {
      ownersChannel = new BroadcastChannel("mini.browser.owners");
      ownersChannel.onmessage = () => { scheduleOwnershipBeat(); };
    }
  } catch { /* opaque-origin sandboxes may disallow BroadcastChannel; the ownership timer remains active */ }
  // Cross-view handoffs (e.g. Split Pane adoption) emit `storage.changed` for `KV.owners` immediately, even across
  // separate iframe grants where BroadcastChannel may not fire: detach adopted pages in ~1 ms instead of waiting 3.5 s.
  const offOwnersChanged = mini.on("storage.changed", (ev: { appId?: string; workspace?: string; key?: string }) => {
    if (ev?.key !== KV.owners) return;
    if (ev.appId && mini.app?.id && ev.appId !== mini.app.id) return;
    if (ev.workspace && mini.context?.workspace && ev.workspace !== mini.context.workspace) return;
    if (Date.now() - lastOwnOwnersWrite < 150) return;
    if (heldTabs().length > 0 || Object.values(pages.peek()).some((p) => p.elsewhere)) scheduleOwnershipBeat();
  });
  // UI-only timers run only while the shell shows this frame (`activeInterval`); the rest also work for a parked Browser.
  const uiTimers: (() => void)[] = [];
  // A mini without `activeInterval` (a test double) gets a plain timer; the callbacks below also check visibility themselves.
  const sdkInterval = mini.activeInterval as typeof mini.activeInterval | undefined;
  const whileShown: typeof mini.activeInterval = (fn, ms, opts) => {
    if (sdkInterval) return sdkInterval(fn, ms, opts);
    const t = setInterval(fn, ms);
    return () => clearInterval(t);
  };
  const docHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
  const documentHidden = signal(docHidden());
  const shown = computed(() => visible.value && !documentHidden.value);
  const checkBounds = () => {
    if (!shown.value) return;
    if (mode.value === "native" || isOff((activeTab.value && pages.value[activeTab.value.id]) || undefined)) void applyBounds(true);
  };
  // Layout safety net: the shell pushes `rect` on layout changes and the container and window are observed, so this is
  // only a slow backstop for a lost message. It runs at once when the frame is shown or the document comes back.
  uiTimers.push(whileShown(checkBounds, BOUNDS_BACKSTOP_MS));
  // Not a poll: ownership claims are leases (OWNER_TTL) that other views and devices read, so a view that holds pages
  // renews them. With nothing held and nothing shown it stays asleep. Other views' changes arrive on `ownersChannel`.
  const ownershipTimer = setInterval(() => {
    if (!shown.value && heldTabs().length === 0 && !pendingCommits.size && !pendingTransferOwners.size && !taking.size) return;
    void ownershipBeat().catch(() => {});
  }, OWNERSHIP_BEAT_MS);
  // Chromium reports sound with `audible` events (pageAudio.ts skips its pages); other engines are asked, but only while
  // someone can see the indicator or an agent tab may be making sound. The tab manager asks once more before a discard.
  const needsAudioPoll = computed(() => {
    const list = tabs.value.tabs;
    if (!shown.value && !tabSummary(list).hasAgent) return false;
    const curPages = pages.value;
    const aud = audible.value;
    for (const id in curPages) {
      const p = curPages[id];
      if (!p?.wvId || p.loading || p.adapter === "offscreen" || !answersScripts(id)) continue;
      const t = findTab(list, id);
      if (t && (!t.muted || aud.has(id))) return true;
    }
    return false;
  });
  uiTimers.push(effect(syncKeepAlive));
  uiTimers.push(effect(() => {
    if (!needsAudioPoll.value) return;
    const timer = setInterval(() => void pollAudible(), AUDIO_POLL_MS);
    return () => clearInterval(timer);
  }));
  // Prompts expire at known times: one timer for the next expiry, none while there are no prompts.
  let promptTimer: ReturnType<typeof setTimeout> | undefined;
  const stopPromptTimer = () => { if (promptTimer !== undefined) clearTimeout(promptTimer); promptTimer = undefined; };
  // A page that says "loading" is checked once it has been loading for LOADING_STALE_MS, then every LOADING_CHECK_MS
  // until it finishes; with nothing loading there is no timer at all (the `loaded` event normally ends the spinner).
  let loadTimer: ReturnType<typeof setTimeout> | undefined;
  const armLoading = () => {
    if (loadTimer !== undefined) return;
    const starts = Object.values(pages.value).filter((p) => p.wvId && p.loading).map((p) => p.loadStart ?? 0);
    if (!starts.length) return;
    const wait = Math.max(LOADING_CHECK_MS, Math.min(...starts) + LOADING_STALE_MS - Date.now());
    loadTimer = setTimeout(() => { loadTimer = undefined; void reconcileLoading().catch(() => {}).finally(armLoading); }, wait);
  };
  // Coming back to a hidden document: catch up on what the paused timers would have done.
  const onDocVisible = () => {
    documentHidden.value = docHidden();
    // A hidden window's timers run slowly, so its page leases may have gone stale: renew them first thing, so no other view
    // takes (and so re-makes) the page the person is coming back to. Nothing here reloads, navigates or re-creates a page.
    if (!documentHidden.value) { checkBounds(); sweepPrompts(); if (heldTabs().length) scheduleOwnershipBeat(); }
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onDocVisible);
  let lastOpen = 0, lastPeers = 0, lastMax = settings.value.maxLiveTabs;
  const lifecycle = createTabManager({
    view: lifeView,
    settings: () => settings.value,
    totalMemoryBytes: () => ("hostMemoryBytes" in miniEnv && typeof miniEnv.hostMemoryBytes === "function" ? miniEnv.hostMemoryBytes() : undefined),
    resources: () => ("hostResources" in miniEnv && typeof miniEnv.hostResources === "function" ? miniEnv.hostResources() : undefined),
    paneBudget: (max) => {
      const local = new Set<string>();
      for (const p of Object.values(pages.value)) if (p.wvId) local.add(p.wvId);
      return paneBudget(max, viewInstance(), local, () => owners.value, wv.list);
    },
    discard: sleepTab,
    hidden: () => !visible.value || ownHidden,
    formDirty: (id) => answersScripts(id) ? evalIn<unknown>(id, FORM_DIRTY_SCRIPT).then((v) => typeof v === "boolean" ? v : undefined) : Promise.resolve(undefined),
    refreshAudio: pollAudible,
    onPressure: (cb) => {
      // The host broadcasts `memoryPressure` ({ level, availableMemoryBytes, memoryUsedPct, cpuUsedPct, effectiveMaxLiveTabs })
      // from the closed-loop RAM/CPU governor. Update live resource signals on every broadcast (including recovery to "normal").
      try {
        return mini.on("memoryPressure", (e: unknown) => {
          const sig = resourceSignalsOf(e);
          if (sig && "updateHostResources" in miniEnv && typeof miniEnv.updateHostResources === "function") {
            miniEnv.updateHostResources(sig);
          }
          const l = pressureLevelOf(e);
          if (l) {
            if (l === "critical") trimThumbs(0);
            else if (l === "warning") trimThumbs(8);
            cb(l);
          }
        });
      } catch { return () => {}; }
    },
  });
  makeRoom = lifecycle.makeRoom;
  setLocalOcclusion(occludeOwnPage);
  setPageInFront(nativePageInFront);
  uiTimers.push(whileShown(() => {
    if (!shown.value || cover.value) return;
    const t = activeTab.value;
    if (t && !t.private && pages.value[t.id]?.wvId) scheduleThumb(t.id, 0);
  }, 60_000, { resume: "never" }));
  const lassoState = (): LassoState => {
    const t = activeTab.value, info = t ? pages.value[t.id] : undefined;
    return { tab: t, appVisible: shown.value, pageShown: !!info?.wvId && !info.loading && !info.failed && !info.askEngine && !cover.value && occlusionHolders().length === 0 };
  };
  const lasso = createLasso({ state: lassoState, evalIn, container: () => container?.getBoundingClientRect() ?? null, report: (s, page) => {
    // Living seams: a selection in the page's own text is kept under a session id, so a quote or send made from it leads back to the passage.
    const passage = page ? seamPassages.keep(page.tab.id, page.tab.url, page.text, page.spot) : null;
    withPassage(page?.tab.id, passage, () => mini.ui.reportSelection(s));
  } });
  // Lasso area picker: the shell sends the frame a dragged area; answer with a picture of that part of the page. A private tab, an agent
  // tab, a sleeping or covered page and a page that cannot be captured all answer null (the shell says so); no private pixels leave.
  // A host without the area picker (an older shell bridge, or a test double) simply never asks; starting the Browser must not depend on it.
  const unCaptureArea = (mini.ui.onCaptureArea as typeof mini.ui.onCaptureArea | undefined)?.(async (rect) => {
    const st = lassoState(), t = st.tab, info = t ? pages.value[t.id] : undefined;
    const c = container?.getBoundingClientRect();
    if (!t || !c || !info?.wvId || t.private || t.agent || t.sleeping || !st.appVisible || isOff(info)) return null;
    return capturePageRect(t.id, rect);
  });
  const onHide = () => hideAllPages();
  // A frame restored from the back/forward cache was hidden by `pagehide`: show its page again, as it is, never reload it.
  const onPageShow = (e: Event) => { if ((e as PageTransitionEvent).persisted) scheduleSync(); };
  if (typeof window !== "undefined") { window.addEventListener("pagehide", onHide); window.addEventListener("pageshow", onPageShow); }
  const timersStop = () => {
    lasso.stop(); unCaptureArea?.(); setLocalOcclusion(null); ownersChannel?.close(); ownersChannel = undefined; offOwnersChanged();
    clearInterval(ownershipTimer); for (const stop of uiTimers) stop();
    makeRoom = undefined;
    stopPromptTimer(); if (loadTimer !== undefined) clearTimeout(loadTimer); loadTimer = undefined; lifecycle.stop();
    if (typeof window !== "undefined") { window.removeEventListener("pagehide", onHide); window.removeEventListener("pageshow", onPageShow); }
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onDocVisible);
  };
  return [
    timersStop,
    // Look again (Labs): forget what was kept when the switch goes off.
    startLookAgain(),
    // Look again (Labs): marks the person left up are drawn again while changes on their page are unseen.
    startKeptMarks(),
    // Look again (Labs): a sign-in on a page's own form keeps that site out too (lookAgainPageSignIn.ts).
    startPageSignIns(() => visible.peek(), undefined, whileShown),
    effect(() => {
      const q = prompts.value;
      untracked(() => {
        stopPromptTimer();
        if (!q.length) return;
        const next = Math.min(...q.map(dueAt));
        promptTimer = setTimeout(() => { promptTimer = undefined; sweepPrompts(); }, Math.max(0, next - Date.now()) + 50);
      });
    }),
    effect(() => { void pages.value; untracked(armLoading); }),
    // An answer kept for a site is the answer to the same question already waiting, from another tab or asked twice.
    effect(() => {
      void sitePerms.value;
      untracked(() => {
        for (const p of prompts.value) {
          const t = p.kind === "permission" ? findTab(tabs.value.tabs, p.tabId) : undefined;
          if (t && autoAnswer(p, t)) settlePrompt(p.requestId);
        }
      });
    }),
    effect(() => { void downloads.value; if (fileTabs.size) queueMicrotask(closeFileTabs); }),
    // Icons that pages change while they are open, such as an unread count (tabIcons.ts).
    startTabIcons(evalIn),
    effect(() => {
      const list = tabs.value.tabs, open: IconPage[] = [], front = visible.value ? activeTab.value?.id : undefined;
      for (const [id, p] of Object.entries(pages.value)) {
        const t = p.wvId ? findTab(list, id) : undefined;
        if (t && p.wvId && followable(t) && answersScripts(id)) open.push({ id, wvId: p.wvId, url: t.url, front: id === front, loading: !!p.loading });
      }
      untracked(() => followIcons(open));
    }),
    // Reuse the existing ownership beat to notice split panes. A renewed lease alone needs no budget work.
    effect(() => {
      const me = viewInstance();
      const peers = Object.values(owners.value).filter((o) => o?.wvId && o.instance !== me && !o.transferring).length;
      if (peers > lastPeers && lastOpen > 1 && lastMax > 1 && lastOpen + peers > lastMax) lifecycle.pageOpened();
      lastPeers = peers;
    }),
    // A new open page (any engine, or an iframe) may take the count past the budget.
    effect(() => {
      const open = Object.values(pages.value).filter((p) => p.wvId).length + Object.keys(iframeSrc.value).length;
      const max = settings.value.maxLiveTabs;
      untracked(() => {
        if (open > lastOpen || max !== lastMax) lifecycle.pageOpened();
        lastOpen = open; lastMax = max;
      });
    }),
    effect(() => { const p = pages.value, t = tabs.value.tabs; void unseen.value; void quiet.value; untracked(() => syncPageAudio(p, t)); }),
    // The page's text selection is read on a timer only while it can matter (see lasso.ts); this starts and stops it.
    effect(() => { void lassoState(); untracked(() => lasso.sync()); }),
    // The third-party cookie setting reaches the engine's stores when it is read at boot and whenever the person changes it.
    effect(() => { const v = cookiePolicy(); untracked(() => void applyStorePolicy(v)); }),
    effect(() => {
      // Only create/wake the active tab when this Browser pane is actually visible; hidden panes (e.g. inactive
      // workspaces or background views at startup) defer until shown so they never compete with the foreground tab.
      const t = activeTab.value;
      if (!t || !visible.value) return;
      // Sites that wait while you focus (Labs): a page that was never opened is not asked for until it may show.
      if (!t.sleeping && waitFor(t) && !pages.peek()[t.id]?.wvId) return;
      untracked(() => {
        if (!t.sleeping) void ensurePage(t);
        else if (!isInternal(t.url)) void dispatch({ type: "wake", id: t.id });
      });
    }),
    (() => {
      let lastSyncKey = "";
      return effect(() => {
        const act = activeTab.value;
        const p = act ? pages.value[act.id] : undefined;
        const key = `${act?.id ?? ""}\0${act?.url ?? ""}\0${visible.value}\0${cover.value}\0${mode.value}\0${p?.wvId ?? ""}\0${p?.adapter ?? ""}\0${p?.failed ? 1 : 0}\0${p?.askEngine ? 1 : 0}\0${p?.elsewhere ? 1 : 0}`;
        if (key === lastSyncKey) return;
        lastSyncKey = key;
        scheduleSync();
        scheduleBounds();
      });
    })(),
    (() => {
      const lastPublished = new Map<string, string>();
      return effect(() => {
        const ps = pages.value;
        const aud = audible.value;
        const shares = sharing.value;
        const mutes = muteStatus.value;
        const asks = askingLines.value;
        const icons = tabIcons.value;
        const dirty: string[] = [];
        const liveIds = new Set<string>();
        for (const [id, p] of Object.entries(ps)) {
          if (!p.wvId) continue;
          liveIds.add(id);
          const m = mutes[id];
          const sig = `${p.wvId}\0${p.engine ?? ""}\0${p.adapter ?? ""}\0${p.loading ? 1 : 0}\0${p.failed ? 1 : 0}\0${aud.has(id) ? 1 : 0}\0${shares.has(id) ? 1 : 0}\0${m ? `${m.state}:${m.muted ? 1 : 0}` : ""}\0${asks[id] ?? ""}\0${icons[id]?.icon ?? ""}`;
          if (lastPublished.get(id) !== sig) {
            lastPublished.set(id, sig);
            dirty.push(id);
          }
        }
        for (const id of lastPublished.keys()) {
          if (!liveIds.has(id)) lastPublished.delete(id);
        }
        if (dirty.length) untracked(() => { for (const id of dirty) void publishOwner(id).catch(() => {}); });
      });
    })(),
    effect(() => {
      // Pages of tabs that were closed (here or from the sidebar) or snoozed go away.
      const list = tabs.value.tabs;
      const live = new Set<string>();
      const open = new Set<string>();
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        open.add(t.id);
        if (!putAway(t, aheadTabs.value)) live.add(t.id);
      }
      // Peek page/frame maps so 5% load progress ticks do not rerun O(T) tab cleanup.
      for (const id of Object.keys(pages.peek())) if (!live.has(id)) void closePage(id);
      for (const id of Object.keys(iframeSrc.peek())) if (!live.has(id)) void closePage(id);
      for (const id of [...trails.keys()]) if (!open.has(id)) trails.delete(id);
      for (const id of Object.keys(blockedTabs.peek())) if (!open.has(id)) forgetBlocked(id);
      for (const id of Object.keys(warnedTabs.peek())) if (!open.has(id)) forgetLinkTab(id);
      // Labs, Ask from where it asked: a tab that closed, left its site or was let go by its run ends its task's answers.
      // A yes's mark on the page goes with its task, or, for Allow once, when the tab navigates (askPageMarks.ts).
      untracked(() => { endFinishedTasks(list); endPageMarks(list); endBeforeMarks(list); endPopupOpenerMarks(list); });
      dropThumbs(open);
      for (const id of [...pageEpoch.keys()]) if (!open.has(id)) pageEpoch.delete(id);
      for (const id of firstVisit.keys()) if (!open.has(id)) firstVisit.delete(id);
      // What was kept for a page that was never made (a reopened tab closed before it was shown) or that is still waking.
      for (const table of [scrollRestore, sleptAt, waking, claimedFrom]) for (const id of [...table.keys()]) if (!open.has(id)) table.delete(id);
    }),
    // The organization changed its policy (or the person moved to another org's workspace): open tabs are checked again. A page that is
    // now blocked is closed; a tab that was blocked and no longer is gets its page.
    effect(() => {
      const p = orgPolicy.value;
      untracked(() => {
        for (const t of tabs.value.tabs) {
          if (!isWebUrl(t.url)) continue;
          const was = !!blockedTabs.value[t.id];
          const now = enforceTab(t, p);
          if (now && (pages.value[t.id]?.wvId || iframeSrc.value[t.id])) void closePage(t.id);
          else if (!now && was && t.id === activeTab.value?.id) void ensurePage(t);
        }
      });
    }),
    // The look-alike warning was turned on or off: open tabs are looked at again. Off, a warned tab gets its page; on, a page for an
    // address that now draws a warning is closed.
    effect(() => {
      const on = settings.value.linkSafety;
      untracked(() => {
        if (!on && !Object.keys(warnedTabs.value).length) return;
        for (const t of tabs.value.tabs) {
          if (!isWebUrl(t.url) || blockedTabs.value[t.id]) continue;
          const was = !!warnedTabs.value[t.id];
          const now = !!stopTab(t, orgPolicy.value, {});
          if (now && (pages.value[t.id]?.wvId || iframeSrc.value[t.id])) void closePage(t.id);
          else if (!now && was && t.id === activeTab.value?.id) void ensurePage(t);
        }
      });
    }),
  ];
}

// ---------------------------------------------------------------- navigation

/** The engine's own word that an address did not open ("Could not open <address>: net::ERR_CONNECTION_REFUSED"). */
const ADDRESS_FAILED = /\bERR_[A-Z_]+$/;

/** A page this long without a sign of the load it was asked for is asked whether it is still there. */
export const HUNG_AFTER_MS = 3000;
/** Long for a page at work, short for a person who waits. */
export const HUNG_ANSWER_MS = 2000;
/**
 * A page caught in its own script answers nothing, and no engine takes it away: a new address, Reload and Back all wait for that page
 * to be done with, for ever. So where the load asked for did not begin and the page does not answer, a new page takes the tab, at the
 * tab's address. A site that is slow to answer is no such case: the old page still does.
 */
function leaveIfHung(tabId: string, wvId: string, pending: symbol) {
  const waits = () => pages.value[tabId]?.wvId === wvId && !!pendingLoads.get(wvId)?.has(pending);
  setTimeout(async () => {
    if (!waits() || !answersScripts(tabId)) return;
    // Any answer will do, a refusal too: a page that shows a message is there, and waits for the person.
    if (await Promise.race([evalIn(tabId, "1").then(() => true, () => true), sleep(HUNG_ANSWER_MS).then(() => false)]) || !waits()) return;
    await closePage(tabId);
    const tab = tabs.value.tabs.find((t) => t.id === tabId);
    if (tab && !tab.sleeping) await ensurePage(tab);
  }, HUNG_AFTER_MS);
}

export async function navigate(tabId: string, url: string, opts: { record?: boolean } = {}) {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  // A reopened page's queued scroll must not carry into an address the person chooses instead.
  if (tab.url !== url) scrollRestore.delete(tabId);
  // Look again (Labs): the page is being left for good, so read it once more before the engine is sent on.
  void readOnGoing(tabId).catch(() => false);
  pageLeftBy(tabId, "browser");
  await dispatch({ type: "update", id: tabId, patch: { url } }, { type: "wake", id: tabId });
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (!t) return; // The tab may have closed in the same save.
  if (isInternal(url)) { forgetBlocked(tabId); forgetWarned(tabId); return; }
  // Checked before the engine is asked for the new address, so nothing was sent to it (Pre-mended's card, core/policyBlock.ts).
  if (stopTab(t, orgPolicy.value, { before: true, from: tab.url })) { if (pages.value[tabId]?.wvId || iframeSrc.value[tabId]) await closePage(tabId); return; }
  const { failed, failedEngine } = pages.value[tabId] ?? {};
  if (failed) setPage(tabId, { failed: undefined });
  // `mini serve` has no native views, so Built-in pages are frames; an engine that streams its pages (Chromium) still runs through the host.
  if (mode.value === "iframe" && !isOff(pages.value[tabId]) && targetFor(t).kind === "native") {
    const failure = iframeIsolationError(t);
    if (failure) { setPage(tabId, { failed: failure, loading: false }); return; }
    // A page of the Browser's own (new tab) is not somewhere Back can return a frame to, so the list starts at the first web page.
    const trail = visit(isWebUrl(tab.url) ? trailAt(trails.get(tabId), tab.url) : { urls: [], i: -1 }, url);
    trails.set(tabId, trail);
    if (!held(tabId)) {
      await ensurePage(t);
      if (!iframeSrc.value[tabId]) return;
    }
    iframeSrc.value = { ...iframeSrc.value, [tabId]: url };
    setPage(tabId, { loading: true, unanswered: true, loadStart: Date.now(), ...trailState(trail) });
    // A cross-origin frame never reports its title, so the previous page's title would stay on the tab; drop it and let onFrameLoad name the new page.
    if (t.title) await dispatch({ type: "update", id: tabId, patch: { title: "" } });
    if (opts.record !== false) noteVisit(t, url, hostOf(url));
    return;
  }
  const info = pages.value[tabId];
  if (await followEngineRule(t)) return;
  if (info?.wvId) {
    bumpLoad(info.wvId);
    const version = loadVersion.get(info.wvId);
    // The address already open stays open while it is asked for again, so only another one waits for an answer.
    setPage(tabId, { loading: true, unanswered: info.unanswered || info.stopped || !!failed || url !== tab.url || undefined, before: info.before ?? (url !== tab.url ? tab.url : undefined), beforeFailed: info.beforeFailed ?? (failed && url !== tab.url ? { failed, failedEngine } : undefined), loadStart: Date.now(), progress: undefined });
    loadBegan.set(tabId, Date.now());
    const loadVer = loads.begin(tabId);
    const pending = beginLoad(info.wvId);
    leaveIfHung(tabId, info.wvId, pending);
    try {
      const result = await wv.navigate(info.wvId, url);
      if (result?.navigated === false || result?.loading === false) endLoad(info.wvId, pending);
      reconcileNavigation(tabId, info.wvId, loadVer, result);
    } catch (e) {
      endLoad(info.wvId, pending);
      if (pages.value[tabId]?.wvId === info.wvId && loadVersion.get(info.wvId) === version) {
        setPage(tabId, { loading: info.loading, loadStart: info.loadStart, progress: info.progress, failed: (e as Error).message || "The page could not load." });
      } else if (pages.value[tabId]?.wvId === info.wvId && loads.loadVersion.get(tabId) === loadVer && ADDRESS_FAILED.test((e as Error).message)) {
        // The engine told of this load on its way to failing (Chromium does). It is still the last one asked for, so the page says so.
        setPage(tabId, { loading: false, progress: undefined, failed: (e as Error).message });
      }
      throw e;
    }
  } else if (!waitFor(t)) await ensurePage(t);
}

// ---------------------------------------------------------------- third-party cookies, inspector, reopen helpers

let appliedPolicy: string | null = null;
/**
 * Tell the engine how to treat third-party cookies for the stores the Browser uses (`setStorePolicy`, CONTRACT § 3.1.1). New pages
 * also get it on `create`, so a page never starts under an older policy. A host that does not know the op leaves the setting
 * unapplied; the next change (or `force`) tries again.
 */
export async function applyStorePolicy(policy: "allow" | "block" = cookiePolicy(), force = false): Promise<boolean> {
  if (!force && appliedPolicy === policy) return true;
  appliedPolicy = policy;
  let ok = false;
  for (const store of ["personal", "agent"] as const) {
    try { await wv.setStorePolicy(store, policy); ok = true; } catch { /* unsupported here, or no desktop */ }
  }
  if (!ok) appliedPolicy = null;
  return ok;
}
export const resetStorePolicy = () => { appliedPolicy = null; };

/** Open the engine's web inspector for the tab's page. Throws a plain sentence when this engine cannot. */
export async function inspectTab(tabId: string, opts: InspectOptions = {}): Promise<void> {
  const id = pages.value[tabId]?.wvId;
  if (!id) throw new MiniApiError("unsupported_role", "Inspect needs a page open in the Mini desktop app.");
  const reasonOf = (e: unknown) => String((e as { detail?: { reason?: unknown } })?.detail?.reason ?? "");
  try { await wv.inspect(id, opts); inspectedTabs.add(tabId); }
  catch (e) {
    if (String((e as { code?: unknown }).code) === "unsupported") throw new MiniApiError("unsupported_role", "This engine has no web inspector.");
    // Developer mode is off: the shell asks "Turn on developer mode?" (never an app-drawn dialog; it respects the organization's
    // lock), and the inspector opens once the person says yes. Locked by the organization or declined: a plain sentence.
    if (reasonOf(e) !== "developer_mode_off") throw e;
    const r = await mini.ui.askDeveloperMode();
    if (!r.enabled) throw new MiniApiError("forbidden", r.reason === "locked" ? "Your organisation has turned developer mode off, so pages cannot be inspected." : "Developer mode stays off, so the page was not inspected.");
    try { await wv.inspect(id, opts); inspectedTabs.add(tabId); }
    catch (e2) {
      if (String((e2 as { code?: unknown }).code) === "unsupported") throw new MiniApiError("unsupported_role", "This engine has no web inspector.");
      throw e2;
    }
  }
}

/** Put the page back at this scroll position once it has loaded (reopening a closed tab). */
export const restoreScrollOnLoad = (tabId: string, at: { x: number; y: number }) => { scrollRestore.set(tabId, at); };

/** Where a page that is not loaded will be scrolled to once it is: it slept there, or came back and was not looked at yet. */
export const waitingScroll = (tabId: string): { x: number; y: number } | undefined => scrollRestore.get(tabId) ?? sleptAt.get(tabId) ?? undefined;

/** The tab's scroll position now, or undefined when it has none, is at the top, or the page does not answer in time. */
export const scrollOf = (tabId: string, waitMs = 300) => (pages.value[tabId]?.wvId ? readScroll(tabId, waitMs) : Promise.resolve(undefined));

// ---------------------------------------------------------------- engines: reopen, switch, rules

const readScroll = async (tabId: string, waitMs = 700): Promise<{ x: number; y: number } | undefined> => {
  if (!answersScripts(tabId)) return undefined;
  try {
    const r = await Promise.race([evalIn<[number, number]>(tabId, "[Math.round(window.scrollX), Math.round(window.scrollY)]"), sleep(waitMs).then(() => undefined)]);
    return Array.isArray(r) && (r[0] || r[1]) ? { x: Number(r[0]) || 0, y: Number(r[1]) || 0 } : undefined;
  } catch { return undefined; }
};

/** Create the destination before releasing the source. Failure leaves the live page intact. */
const reopening = new Map<string, Promise<void>>();
export function reopenTab(tabId: string, opts: { engine?: string | null } = {}): Promise<void> {
  const previous = reopening.get(tabId) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(() => replacePage(tabId, opts));
  reopening.set(tabId, next);
  void next.finally(() => { if (reopening.get(tabId) === next) reopening.delete(tabId); }).catch(() => {});
  return next;
}
async function replacePage(tabId: string, opts: { engine?: string | null }) {
  await taking.get(tabId);
  await creating.get(tabId);
  const inflight = pendingCommits.get(tabId);
  if (inflight?.kind === "switch") {
    dropPending(tabId);
    clearTimeout(inflight.timer);
    const prevDest = inflight.destWvId;
    wvToTab.delete(prevDest); forgetPageAudio(prevDest); forgetPageSharing(prevDest); sentBounds.delete(prevDest); sentVis.delete(prevDest); closeSurface(prevDest);
    if (inflight.replacing.wvId) wvToTab.set(inflight.replacing.wvId, tabId);
    pages.value = { ...pages.value, [tabId]: inflight.replacing };
    await wv.close(prevDest).catch(() => {});
  } else if (inflight?.kind === "transfer") {
    pendingTransferOwners.set(tabId, inflight.prevOwner);
    try {
      dropPending(tabId);
      clearTimeout(inflight.timer);
      const prevDest = inflight.destWvId;
      wvToTab.delete(prevDest); forgetPageAudio(prevDest); forgetPageSharing(prevDest); sentBounds.delete(prevDest); sentVis.delete(prevDest); closeSurface(prevDest);
      const { wvId: _w, ...restPage } = pages.value[tabId] ?? { loading: false };
      pages.value = { ...pages.value, [tabId]: { ...restPage, loading: false } };
      await wv.close(prevDest).catch(() => {});
      const restoreTransferOwner = async () => {
        await serial(() => restoreOwner(tabId, inflight.prevOwner, inflight.epoch));
        setPage(tabId, { elsewhere: heldElsewhere(inflight.prevOwner) });
      };
      const tab = tabs.value.tabs.find((t) => t.id === tabId);
      if (!tab || tab.sleeping || tab.snoozedUntil || isInternal(tab.url) || !isWebUrl(tab.url) || stopTab(tab)) {
        await restoreTransferOwner();
        if (tab && opts.engine !== undefined) await dispatch({ type: "update", id: tabId, patch: { engine: opts.engine } });
        return;
      }
      const mergedEngine = opts.engine !== undefined ? opts.engine : inflight.nextEngineOpt;
      const destination = { ...tab, ...(mergedEngine !== undefined ? { engine: mergedEngine } : {}) };
      const target = targetFor(destination);
      if (mode.value === "unknown") await resolveMode();
      if (target.kind === "native" && mode.value === "iframe") {
        await restoreTransferOwner();
        setPage(tabId, { failed: iframeIsolationError(tab) ?? iframeReplacementError });
        return;
      }
      const fromEngine = inflight.prevOwner?.engine ?? currentEngine.value;
      if (!tab.private && fromEngine && target.id && fromEngine !== target.id) {
        await wv.syncCookies(fromEngine, target.id, storeOf(identityOf(tab))).catch(() => {});
      }
      const outcome = await createNative(destination, target, undefined, mergedEngine);
      if (outcome === "committed" && mergedEngine !== undefined) {
        await dispatch({ type: "update", id: tabId, patch: { engine: mergedEngine } });
      } else if (outcome === "failed") {
        await restoreTransferOwner();
        if (mergedEngine !== undefined) {
          quietToast(engineFailureText(new Error(pages.value[tabId]?.failed || "The destination page could not load."), target.info), {
            label: "Retry",
            run: () => { void reopenTab(tabId, { engine: mergedEngine }); },
          });
        }
      }
    } finally {
      pendingTransferOwners.delete(tabId);
    }
    return;
  }
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  if (mode.value === "unknown") await resolveMode();
  const original = pages.value[tabId];
  const destination = { ...tab, ...(opts.engine !== undefined ? { engine: opts.engine } : {}) };
  const target = targetFor(destination);
  if ((original?.wvId || iframeSrc.value[tabId]) && !tab.sleeping && !tab.snoozedUntil) {
    if (!original) return;
    if (!original.wvId && target.kind === "native") return;
    if (target.kind === "native" && mode.value === "iframe") {
      quietToast(iframeIsolationError(tab) ?? iframeReplacementError);
      return;
    }
    const scroll = original.wvId ? await readScroll(tabId) : undefined;
    const fromEngine = original.engine ?? (iframeSrc.value[tabId] ? "system" : currentEngine.value);
    try {
      if (!tab.private && fromEngine && target.id && fromEngine !== target.id) await wv.syncCookies(fromEngine, target.id, storeOf(identityOf(tab))).catch(() => {});
      if (pages.value[tabId]?.wvId !== original.wvId || (!original.wvId && !iframeSrc.value[tabId])) return;
      if (scroll) scrollRestore.set(tabId, scroll);
      const outcome = await createNative(destination, target, original, opts.engine);
      if (outcome === "committed" && opts.engine !== undefined) {
        await dispatch({ type: "update", id: tabId, patch: { engine: opts.engine } });
      }
    } catch (e) {
      scrollRestore.delete(tabId);
      if (!tab.engine && fromEngine && currentEngine.value !== fromEngine) await dispatch({ type: "update", id: tabId, patch: { engine: fromEngine } });
      quietToast(engineFailureText(e, target.info), { label: "Retry", run: () => { void reopenTab(tabId, opts.engine !== undefined ? opts : { engine: target.id }); } });
    }
    return;
  }
  if (opts.engine !== undefined) await dispatch({ type: "update", id: tabId, patch: { engine: opts.engine } });
  setPage(tabId, { askEngine: undefined, failed: undefined });
  await ensurePage(destination);
}

/** The question before a site rule moves this tab to another engine, or null: asking is off, the person already answered for this
 *  tab, or they answered "Always" for this site's rule (ENG-06). */
function askFor(tab: Tab, target: Target): AskFor | null {
  const host = siteOf(tab.url);
  const ask = settings.value.askBeforeEngineSwitch && !acceptedSite(tab.id, host) && !alwaysSite(tab.url, target.id);
  return needsAsk(target, host, ask, declinedFor(tab.id));
}

async function followEngineRule(tab: Tab): Promise<boolean> {
  const info = pages.value[tab.id];
  const target = targetFor(tab);
  if (!info?.wvId || !target.id || target.id === info.engine || tab.engine) return false;
  const ask = askFor(tab, target);
  if (ask) setPage(tab.id, { askEngine: ask });
  else await reopenTab(tab.id);
  return true;
}

/**
 * Explicit reopen-all action: every live tab reopens in the chosen engine, the shown one first. Choices made
 * for single tabs end here (the person just chose an engine for everything). Returns how many pages were reopened.
 */
export async function reopenAll(to: string | undefined): Promise<number> {
  const all = tabs.value.tabs;
  if (mode.value === "iframe" && all.some((t) => pages.value[t.id]?.wvId && targetFor({ ...t, engine: to }).kind === "native")) {
    quietToast(iframeReplacementError);
    return 0;
  }
  if (to) currentEngine.value = to;
  const overrides = all.filter((t) => t.engine);
  if (overrides.length) await dispatch(...overrides.map((t) => ({ type: "update" as const, id: t.id, patch: { engine: null } })));
  const act = activeTab.value?.id;
  const open = all.filter((t) => (held(t.id) || pages.value[t.id]?.askEngine) && !t.snoozedUntil);
  const order = [...open.filter((t) => t.id === act), ...open.filter((t) => t.id !== act)];
  let n = 0;
  for (const t of order) {
    if (!held(t.id)) { setPage(t.id, { askEngine: undefined }); if (t.id === act) await ensurePage(tabs.value.tabs.find((x) => x.id === t.id) ?? t); continue; }
    await reopenTab(t.id);
    n++;
  }
  return n;
}

/** The person answered "Open in Chromium" on a site rule's question. */
export async function acceptEngine(tabId: string) {
  const ask = pages.value[tabId]?.askEngine;
  if (!ask) return;
  acceptSite(tabId, ask.host);
  setPage(tabId, { askEngine: undefined });
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (t) { if (held(tabId)) await reopenTab(tabId); else await ensurePage(t); }
}

/**
 * The person answered "Always open {site} in {engine}" (ENG-06): the site rule is saved as the site menu saves it (so Settings ›
 * Browser engine › Engine per site lists it and it can be removed there or from the site menu), that rule stops asking, and this
 * tab opens there now. Never offered for a private tab: nothing about a private tab is kept. If the save fails, the tab still
 * opens there this once and the person is told the question will come back.
 */
export async function alwaysEngine(tabId: string) {
  const ask = pages.value[tabId]?.askEngine;
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (!ask || !t) return;
  if (t.private) { await acceptEngine(tabId); return; }
  const host = ruleHostOf(siteRules.value, t.url) ?? ask.host;
  const name = shortName(engineById(ask.engine));
  let saved = false;
  try {
    await alwaysOpen(host, ask.engine);
    saved = true;
    quietToast(`${host} now always opens in ${name}, without asking. To undo, choose “Stop opening ${host} in ${name}” in the site menu.`);
  } catch {
    quietToast(`Mini could not save that, so it will ask again next time. This tab opens in ${name} now.`);
  }
  const now = pages.value[tabId]?.askEngine;
  // Only the question that was answered: a tab that went elsewhere meanwhile keeps its own question.
  if (now && now.engine === ask.engine && now.host === ask.host) await acceptEngine(tabId);
  // Other tabs waiting on the same question for this rule have their answer too.
  if (saved) {
    for (const other of tabs.value.tabs) {
      const q = other.id !== tabId ? pages.value[other.id]?.askEngine : undefined;
      if (q && q.engine === ask.engine && alwaysSite(other.url, q.engine)) await acceptEngine(other.id);
    }
  }
}

/** The person answered "Stay here": keep the tab in the usual engine, and do not ask again for this site in this tab. */
export async function declineEngine(tabId: string) {
  const ask = pages.value[tabId]?.askEngine;
  if (!ask) return;
  decline(tabId, ask.host);
  setPage(tabId, { askEngine: undefined });
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (t) { if (held(tabId)) await navigate(tabId, t.url); else await ensurePage(t); }
}

/** The engine this tab's page runs in, or the one it would open in when it has no page yet. */
export function engineOfTab(tabId: string): string | undefined {
  const info = pages.value[tabId];
  if (info?.engine) return info.engine;
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  return t ? targetFor(t).id : undefined;
}
export const engineInfoOfTab = (tabId: string) => engineById(engineOfTab(tabId));

/**
 * False when this tab's engine runs a script but cannot send back what it computed (the host says so in
 * `features.page.evalReturnsValues`; every engine says true since the CEF result channel landed, so this is the
 * fail-safe for an engine or host that says otherwise). A script that only reads the page
 * is then not sent: it would answer nothing, so the caller takes the same fail-safe it takes when a page gives no answer.
 * Scripts that act on the page still run. An engine the host does not describe counts as answering.
 */
export const answersScripts = (tabId: string) => returnsEvalValues(engineInfoOfTab(tabId));

/** Whether what is in the page's form fields is what it loaded with. A page that does not say so in time counts as holding something. */
export async function formIsClean(tabId: string): Promise<boolean> {
  if (!answersScripts(tabId)) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), FORM_CHECK_MS); });
  try { return await Promise.race([evalIn<unknown>(tabId, FORM_DIRTY_SCRIPT).catch(() => undefined), late]) === false; }
  finally { clearTimeout(timer); }
}

const frame = (tabId: string) => frames.get(tabId);
const sameOrigin = (tabId: string): Window | null => readFrameDocument(frame(tabId))?.defaultView ?? null;

function reconcileNavigation(tabId: string, id: string, version: number, result?: NavigationResult) {
  if (!result || pages.value[tabId]?.wvId !== id || loads.loadVersion.get(tabId) !== version || !loads.accepts(tabId, result.loadVersion)) return;
  if (typeof result.canGoBack === "boolean") setPage(tabId, { canBack: result.canGoBack });
  if (typeof result.canGoForward === "boolean") setPage(tabId, { canForward: result.canGoForward });
  if (result.navigated === false || result.loading === false) setPage(tabId, { loading: false });
}

export async function control(tabId: string, op: "back" | "forward" | "reload" | "stop") {
  // Look again (Labs): Back, Forward and Reload leave the page for good, so it is read once more before the engine is sent on.
  if (op !== "stop") { void readOnGoing(tabId).catch(() => false); pageLeftBy(tabId, "browser"); }
  const info = pages.value[tabId];
  // Reload of an address that has no page open asks for that address, as Try again does. The engine would load the page before it once
  // more, or nothing at all; and where the page crashed there is no engine page left to ask, and the tab would say "loading" for ever.
  if (op === "reload" && isWebUrl(tabs.value.tabs.find((t) => t.id === tabId)?.url ?? "") && (info?.failed || info?.stopped)) return retryPage(tabId);
  if (op === "stop" && info?.loading && info.unanswered) {
    // A tab that never showed a page has nothing to go back to, so a card with Try again takes the empty page's place.
    setPage(tabId, { stopped: true, ...(info.loadCompletion && info.wvId ? {} : { failed: STOPPED_BY_YOU }) });
  }
  if (info?.wvId) {
    bumpLoad(info.wvId);
    const version = loadVersion.get(info.wvId);
    if (op === "stop") {
      pendingLoads.delete(info.wvId);
      setPage(tabId, { loading: false, progress: undefined });
      const loadVer = loads.begin(tabId);
      loads.finish(tabId, false);
      const result = await wv.stop(info.wvId);
      reconcileNavigation(tabId, info.wvId, loadVer, result);
      if (pages.value[tabId]?.wvId === info.wvId && loadVersion.get(info.wvId) === version) {
        pendingLoads.delete(info.wvId);
        setPage(tabId, { loading: false, progress: undefined });
      }
      return;
    }
    const pending = beginLoad(info.wvId);
    leaveIfHung(tabId, info.wvId, pending);
    // The note of a page that did not open goes with that page, and comes back when there is nowhere to go.
    const { failed, failedEngine } = info;
    setPage(tabId, { loading: true, loadStart: Date.now(), progress: undefined, failed: undefined, failedEngine: undefined });
    loadBegan.set(tabId, Date.now());
    const loadVer = loads.begin(tabId);
    let result: NavigationResult | undefined;
    try { result = await wv[op](info.wvId); }
    catch (e) {
      endLoad(info.wvId, pending);
      if (pages.value[tabId]?.wvId === info.wvId && loadVersion.get(info.wvId) === version) setPage(tabId, { loading: info.loading, loadStart: info.loadStart, progress: info.progress, failed, failedEngine });
      throw e;
    }
    if (result && pages.value[tabId]?.wvId === info.wvId && loads.loadVersion.get(tabId) === loadVer && loads.accepts(tabId, result.loadVersion)) {
      if (typeof result.canGoBack === "boolean") setPage(tabId, { canBack: result.canGoBack });
      if (typeof result.canGoForward === "boolean") setPage(tabId, { canForward: result.canGoForward });
      if (result.loading === false) { endLoad(info.wvId, pending); setPage(tabId, { loading: false, progress: undefined }); }
    }
    if ((op === "back" || op === "forward") && result?.navigated === false) {
      endLoad(info.wvId, pending);
      if (failed && pages.value[tabId]?.wvId === info.wvId && loadVersion.get(info.wvId) === version) setPage(tabId, { failed, failedEngine });
      const res = await Promise.resolve().then(() => wv.list()).catch(() => undefined);
      const hostIdle = res?.webviews ? res.webviews.find((p) => p.id === info.wvId)?.loading === false : true;
      if (pages.value[tabId]?.wvId === info.wvId && loadVersion.get(info.wvId) === version && !pendingLoads.has(info.wvId) && hostIdle) setPage(tabId, { loading: false, progress: undefined });
    }
    return;
  }
  const tab = tabs.value.tabs.find((x) => x.id === tabId);
  if (tab && iframeSrc.value[tabId] && (op === "back" || op === "forward")) {
    // A frame keeps no history we can read, so the tab's own list decides where Back and Forward go. This is not a new visit.
    const from = trailOf(tab), to = step(from, op);
    if (to === from) return;
    trails.set(tabId, to);
    const url = to.urls[to.i] ?? tab.url;
    await dispatch({ type: "update", id: tabId, patch: { url, title: "" } });
    iframeSrc.value = { ...iframeSrc.value, [tabId]: url };
    setPage(tabId, { loading: true, loadStart: Date.now(), ...trailState(to) });
    return;
  }
  const w = sameOrigin(tabId);
  if (op === "reload") {
    if (w) { w.location.reload(); } else { const src = iframeSrc.value[tabId]; if (src) { iframeSrc.value = { ...iframeSrc.value, [tabId]: "about:blank" }; setTimeout(() => { iframeSrc.value = { ...iframeSrc.value, [tabId]: src }; }, 30); } }
    setPage(tabId, { loading: true, loadStart: Date.now() });
  } else if (op === "stop") {
    try { w?.stop(); } catch { /* ignore */ }
    if (pages.value[tabId]?.stopped) { const { [tabId]: _stopped, ...rest } = iframeSrc.value; iframeSrc.value = rest; }
    setPage(tabId, { loading: false });
  }
  else if (w) { if (op === "back") w.history.back(); else w.history.forward(); }
  // A page of the Browser itself with nothing before it: Back has nowhere to go, and that is no problem to tell of.
  else if (tab && isWebUrl(tab.url) && mode.value === "native") throw new MiniApiError("not_found", `This page isn’t open, so there is nothing to go ${op} to.`);
  else if (!tab || isWebUrl(tab.url)) throw new MiniApiError("unsupported_role", "Back and forward need the Mini desktop app. This preview can't control other sites.");
}

export async function setZoom(tabId: string, factor: number) {
  const f = Math.min(3, Math.max(0.3, Math.round(factor * 100) / 100));
  await dispatch({ type: "update", id: tabId, patch: { zoom: f } });
  const info = pages.value[tabId];
  if (info?.wvId) await wv.zoom(info.wvId, f).catch(() => {});
}

// ---------------------------------------------------------------- page scripts and find

export async function evalIn<T = any>(tabId: string, script: string): Promise<T> {
  const info = pages.value[tabId];
  if (info?.wvId) return wv.eval<T>(info.wvId, script);
  const w = sameOrigin(tabId);
  if (w) return (w as any).eval(script) as T;
  if (mode.value === "iframe") throw new MiniApiError("unsupported_role", "This page can't be read in the browser preview because it belongs to another site. Use the Mini desktop app.");
  throw new MiniApiError("not_found", "The page is not open yet.");
}

/** Look again: what the page's own response said about keeping a copy, where the engine's page layer draws the tab; null otherwise. */
async function docCacheIn(tabId: string): Promise<{ noStore: boolean | null; private: boolean | null } | null> {
  const info = pages.value[tabId];
  return info?.wvId ? wv.docCache(info.wvId) : null;
}

/** Ask from where it asked: the engine's own answer for a tab its page layer draws (`anchor`), or null where there is none. */
export async function anchorIn(tabId: string, a: AnchorArgs): Promise<unknown> {
  const info = pages.value[tabId];
  return info?.wvId ? wv.anchor<unknown>(info.wvId, a) : null;
}

export async function findIn(tabId: string, text: string, backwards = false): Promise<{ found: boolean; count: number; index?: number }> {
  const info = pages.value[tabId];
  if (!text) { if (info?.wvId) await evalIn(tabId, clearFindScript).catch(() => {}); return { found: false, count: 0 }; }
  let found = false;
  let hostCount: number | undefined, hostIndex: number | undefined;
  if (info?.wvId) {
    const r = await wv.find(info.wvId, text, backwards);
    found = r.found; hostCount = r.count; hostIndex = r.index;
  } else { const w = sameOrigin(tabId); if (w) found = (w as any).find?.(text, false, backwards, true) ?? false; else throw new MiniApiError("unsupported_role", "Find in page needs the Mini desktop app (or a same-site page in the preview)."); }
  // The host may report the count itself (CR B3b); otherwise count the visible text.
  if (typeof hostCount === "number") return { found, count: hostCount, index: hostIndex };
  let count = found ? 1 : 0;
  try { count = (await evalIn<{ count: number }>(tabId, findCountScript(text))).count; } catch { /* keep estimate */ }
  return { found, count };
}

/**
 * Read the page's article on this device. With `typeset` (Labs, Typeset Reader) its footnotes and sidenotes are moved into notes
 * and its figures kept; the pictures the page has already loaded are then drawn in the page and handed back as data: URLs (no
 * picture is fetched, and a picture the page will not give up keeps its caption and description). Nothing leaves the device.
 */
export async function fetchArticle(tabId: string, opts: { typeset?: boolean } = {}): Promise<Article & { url: string }> {
  // An engine that cannot send back what a script computed would answer nothing: say so without the round trip.
  if (!answersScripts(tabId)) throw new MiniApiError("upstream_error", "The page didn't give up its text.");
  const r =await evalIn<{ url: string; html: string; error?: string }>(tabId, opts.typeset ? TYPESET_FETCH_SCRIPT : READER_FETCH_SCRIPT);
  if (!r?.html) throw new MiniApiError("upstream_error", "The page didn't give up its text.");
  const article = { ...extractFromHtml(r.html, opts.typeset ? { typeset: true, links: r.url } : { tables: true, links: r.url }), url: r.url };
  if (!opts.typeset) return article;
  const want = figuresWanted(article);
  if (!want.length) return article;
  try {
    const drawn = readFigures(await evalIn<unknown>(tabId, figuresScript(want)), new Set(want.map((w) => w.i)));
    return withFigures(article, drawn);
  } catch { return article; }
}

// ---------------------------------------------------------------- background chores (icon, thumbnail, sound)

export function pollAudible() {
  // needsAudioPoll gates the interval. A one-time check before discarding must also run in parked panes.
  return pollPageAudio(() => pages.value, () => tabs.value.tabs, evalIn, audioPollView);
}

/** What the sound poll needs from this module: whether a tab's engine returns script values, and which pages are drawn now. */
const audioPollView: AudioPollView = { answersScripts, shown: (wvId) => sentVis.get(wvId) === true };

export async function setTabMuted(tabId: string, muted?: boolean) {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  const next = muted ?? !tab.muted;
  await dispatch({ type: "update", id: tabId, patch: { muted: next } });
  const id = pages.value[tabId]?.wvId;
  // Audibility drops when the host confirms the mute (pageAudio), not when it is asked: a pending mute still plays.
  // The view that runs the page may have sent it already (its sync saw the new state): sent once either way.
  if (id) await mutePage(id, next, tabId, { ask: tab.muteAsk ?? 0, ifChanged: true });
  else if (next && audible.value.has(tabId)) { const n = new Set(audible.value); n.delete(tabId); audible.value = n; }
}

/**
 * Ask again for the tab's current mute state, after the host refused it or never confirmed it, from any view. The ask is
 * persisted (`muteAsk`): the view that runs the page sends the request (this one at once, another through its sync of
 * the tab list), so a retry from a view without the page is not lost.
 */
export async function retryTabMute(tabId: string) {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  // Strictly newer than any ask another view may have written meanwhile.
  const ask = Math.max(Date.now(), (tab.muteAsk ?? 0) + 1);
  const muted = !!tab.muted;
  await dispatch({ type: "update", id: tabId, patch: { muteAsk: ask, muted } });
  const id = pages.value[tabId]?.wvId;
  if (id) await mutePage(id, muted, tabId, { ask, ifChanged: true });
}

/**
 * Each tab's unsettled mute request, wherever its page runs: this view's own for the pages it runs, and the holder's
 * (published in its owner entry) for a page another live view runs. Only the view that runs a page knows its request;
 * another view showing nothing would hide a failure (and publish that to the sidebar over the holder's report).
 */
export const tabMuteStatus = computed<Readonly<Record<string, MuteStatus>>>(() => {
  const own = muteStatus.value, o = owners.value, p = pages.value, me = viewInstance(), now = Date.now();
  const out: Record<string, MuteStatus> = {};
  for (const [id, e] of Object.entries(o)) if (e.mute && e.instance !== me && !p[id]?.wvId && ownerOf(o, id, now) === e.instance) out[id] = e.mute;
  const next = { ...out, ...own };
  // `pages` changes on every load event; keep the previous record while the statuses are the same, so subscribers
  // (the sidebar publisher, the tab strip) are not woken by a progress tick (perf plan #3/#4).
  if (lastMuteStatus && sameMuteStatus(lastMuteStatus, next)) return lastMuteStatus;
  lastMuteStatus = next;
  return next;
});
let lastMuteStatus: Readonly<Record<string, MuteStatus>> | null = null;
function sameMuteStatus(a: Readonly<Record<string, MuteStatus>>, b: Readonly<Record<string, MuteStatus>>): boolean {
  const ak = Object.keys(a);
  if (ak.length !== Object.keys(b).length) return false;
  return ak.every((k) => {
    const x = a[k], y = b[k];
    return x === y || (!!x && !!y && x.muted === y.muted && x.state === y.state && x.error === y.error);
  });
}

const thumbTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** Capture the tab's thumbnail a moment from now, if it is still the one on screen. A host without `capture` makes this a no-op. */
export function scheduleThumb(tabId: string, delay = 1800) {
  if (!pages.value[tabId]?.wvId) return;
  clearTimeout(thumbTimers.get(tabId));
  thumbTimers.set(tabId, setTimeout(() => {
    thumbTimers.delete(tabId);
    const t = tabs.value.tabs.find((x) => x.id === tabId);
    const id = pages.value[tabId]?.wvId;
    if (!t || !id || t.private || tabId !== activeTab.value?.id || !visible.value || cover.value || occlusionHolders().length > 0) return;
    // An off-screen page is already a canvas here: no round trip to the host, and no full-size PNG (thumbs.ts scales the
    // canvas straight down to the small JPEG it keeps).
    const cap = isOff(pages.value[tabId]) ? async () => ({ source: surfaceOf(id)?.canvas ?? null }) : () => wv.capture(id, { thumbnail: true });
    void maybeCapture(tabId, cap);
  }, delay));
}

/** A completion can arrive without a loading event. Never carry an earlier document's colour across it. */
async function readPageColor(tab: Tab) {
  const { id, url } = tab;
  if (!isWebUrl(url) || !answersScripts(id)) return;
  let origin: string;
  try { origin = new URL(url).origin; } catch { return; }
  const epoch = epochOf(id);
  const completion = pages.peek()[id]?.loadCompletion;
  const current = () => {
    const page = pages.peek()[id];
    if (!page || page.loading || page.loadCompletion !== completion || pageEpoch.get(id) !== epoch) return false;
    const now = tabs.peek().tabs.find(t => t.id === id);
    if (!now || now.private || now.agent || now.peek || !isWebUrl(now.url)) return false;
    try { return new URL(now.url).origin === origin; } catch { return false; }
  };
  // Retry once if the page sets its theme late. A resolved colour needs no second evaluation.
  for (const wait of [0, 1200]) {
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    if (!current()) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 4000); });
      const color = await Promise.race([evalIn<unknown>(id, pageColorScript(origin)), deadline]);
      if (!current()) return;
      if (typeof color === "string" && color.length <= TOOLBAR_LIMITS.color) {
        setPage(id, { color });
        return;
      }
    } catch { return; }
    finally { clearTimeout(timer); }
  }
}

/** Dark websites (Labs): the page changed its colours. Read the one Mini's bar takes again, or let the bar keep its own. */
export function pageColorAgain(tabId: string, read: boolean): void {
  const t = tabs.peek().tabs.find((x) => x.id === tabId), page = pages.peek()[tabId];
  if (!t || !page || t.private || t.agent || t.peek) return;
  if (!read) setPage(tabId, { color: undefined });
  // While the page still loads, `afterLoad` reads it.
  else if (!page.loading) void readPageColor(t);
}

function afterLoad(tabId: string) {
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (!t || t.private || t.peek) return;
  if (!t.agent) {
    // Dark websites (Labs): a page about to be turned has its colour read after (darkPages.ts).
    if (!darkPending(t)) void readPageColor(t);
    if (answersScripts(tabId)) void fetchIcon(t.url, (s) => evalIn(tabId, s));
  }
  scheduleThumb(tabId);
  // Look again (Labs): with the switch on, read the page's text a moment from now and keep it (lookAgain.ts decides).
  noteLoaded(tabId, (s) => evalIn(tabId, s), undefined, () => docCacheIn(tabId));
  // Pins as places: "Back to …" waits for the place's page to bring it back to the kept spot.
  notePlaceLoaded(tabId, (s) => evalIn(tabId, s));
  // A page that was snoozed further down opens there again.
  void noteSnoozeLoaded(tabId, (s) => evalIn(tabId, s)).catch(() => {});
}

// ---------------------------------------------------------------- events

/** Labs, Ask from where it asked (askPopup.ts): where a pop-up tab is now and whether its page has finished loading. */
function popupTabAt(tabId: string): { url: string; loaded: boolean } | null {
  const t = tabs.peek().tabs.find((x) => x.id === tabId);
  return t ? { url: t.url, loaded: (pages.peek()[tabId]?.loadCompletion ?? 0) > 0 } : null;
}

/** True while an agent drives the tab: its prompts are the agent's to answer or hand to the person. */
const agentDriven = (t: { agent: boolean; control?: string }) => t.agent && t.control !== "person";

/** Drop questions the engine has stopped waiting for. */
export function sweepPrompts(now = Date.now()) { dropExpiredPrompts(now); }

/** Downloads this view answered with `answerDownload` and that have not ended yet: their later events need no stop. */
const heldDownloads = new Set<string>();
const heldKey = (wvId: string, downloadId: string) => JSON.stringify([wvId, downloadId]);

/**
 * Answer a download the engine holds for us (CONTRACT § 3.1.1): no under the organization's `block`, yes otherwise. When the
 * engine turns the answer down (`unsupported`, or the download is gone), a no falls back to stopping it the old way.
 */
function answerHeldDownload(wvId: string, downloadId: string, allow: boolean) {
  const key = heldKey(wvId, downloadId);
  if (heldDownloads.size >= 64) { const oldest = heldDownloads.values().next(); if (!oldest.done) heldDownloads.delete(oldest.value); }
  heldDownloads.add(key);
  void wv.answerDownload(wvId, downloadId, allow).catch(() => {
    heldDownloads.delete(key);
    if (!allow) void wv.cancelDownload(wvId, downloadId).catch(() => wv.stop(wvId).catch(() => {}));
  });
}

/**
 * Pages opened for a tab without being its page: saving several files (pageFiles.ts) fetches them from one, so the tab's own page
 * never moves. Their downloads count as the tab's; nothing else they do is shown.
 */
const sidePages = new Map<string, Tab>();
/** The tab of each page with a download under way: the engine goes on telling of it under that page's id when the page is closed. */
const downloadPages = new Map<string, { tab: Tab; ids: Set<string> }>();
function followDownload(e: WebviewEvent, tab: Tab) {
  if (!e.downloadId) return;
  const page = downloadPages.get(e.id) ?? { tab, ids: new Set<string>() };
  if (e.state === "completed" || e.state === "failed") page.ids.delete(e.downloadId); else page.ids.add(e.downloadId);
  if (page.ids.size) downloadPages.set(e.id, page); else downloadPages.delete(e.id);
}
export function addSidePage(wvId: string, tab: Tab): void { wv.onEvent(onEvent); sidePages.set(wvId, tab); }
export const dropSidePage = (wvId: string): void => { sidePages.delete(wvId); };

/**
 * An address that turned out to be a file opened no page: the tab gets back the address it was at, or is a new tab when it was
 * opened just for that. Chromium puts the address back itself, and of a page that was never anywhere it says "about:blank"; the
 * built-in engine says so only on Linux (`broughtNothing`), so on a Mac the page would load for ever under the file's address.
 */
function fileInstead(tabId: string) {
  const p = pages.value[tabId];
  if (p?.wvId) { bumpLoad(p.wvId); pendingLoads.delete(p.wvId); }
  void dispatch({ type: "update", id: tabId, patch: { url: p?.before ?? NEW_TAB, ...(p?.before ? {} : { title: "" }) } });
  loads.finish(tabId, false);
  setPage(tabId, { loading: false, progress: undefined, ...p?.beforeFailed });
}

const sameAddress = (a: string, b: string) => { try { return new URL(a).href === new URL(b).href; } catch { return a === b; } };
/**
 * WebKitGTK ends a load that brought nothing (a file, an empty answer) as if it had finished, at the address the page still has, or
 * at none in a page that was never anywhere; or the page is back at the address it had with nothing loading. One that brought a document said "loading" when that began to arrive.
 */
function broughtNothing(e: WebviewEvent, tab: Tab): boolean {
  const p = pages.value[tab.id];
  return !!p?.unanswered && isBuiltIn(p) && typeof e.url === "string" && isWebUrl(tab.url)
    && (!e.url || (e.event === "loaded" && !sameAddress(e.url, tab.url)) || (e.loading === false && !!p.before && sameAddress(e.url, p.before)));
}

/**
 * A download starts in this tab. When it is what the address it was asked for turned out to be, the address goes back
 * (`fileInstead`); and a tab that a page opened just for the file has nothing to show, so the page that opened it is in front
 * again and the tab closes. The built-in engine may lose a download with its page, so there the tab waits until the file is in.
 */
function leaveFileTab(tabId: string) {
  const page = pages.value[tabId];
  if (page?.unanswered && page.adapter === "native") fileInstead(tabId);
  const tab = findTab(tabs.value.tabs, tabId);
  if (!page || page.loadCompletion || tab?.url !== NEW_TAB || tab.agent) return;
  const opener = findTab(tabs.value.tabs, tab.parentId);
  if (!opener) return;
  if (tabs.value.activeId === tabId) void dispatch({ type: "activate", id: opener.id, now: Date.now() });
  fileTabs.add(tabId);
  queueMicrotask(closeFileTabs);
}
const fileTabs = new Set<string>();
function closeFileTabs() {
  for (const id of [...fileTabs]) {
    if (downloads.peek().some((d) => d.state === "started" && d.tabId === id && !d.downloadId)) continue;
    fileTabs.delete(id);
    // Only while it is still the empty page behind the others.
    if (tabs.peek().activeId !== id && findTab(tabs.peek().tabs, id)?.url === NEW_TAB) void dispatch({ type: "close", id });
  }
}

function onDownload(e: WebviewEvent, tab: Tab) {
  followDownload(e, tab);
  if (e.state === "failed" && e.downloadId && isCancellationEvent(e.id, e.downloadId)) return;
  const policy = downloadVerdict(orgPolicy.value, hostOf(e.url ?? ""));
  // The engine waits for this answer before the file lands (CONTRACT § 3.1.1), so a blocked file is never saved. An
  // engine that turns the answer down (an older host) gets today's stop below.
  const heldId = e.state === "started" && e.awaitsAnswer === true ? e.downloadId : undefined;
  const waits = !!heldId;
  const answered = waits || (!!e.downloadId && heldDownloads.has(heldKey(e.id, e.downloadId)));
  if (heldId) answerHeldDownload(e.id, heldId, policy.rule !== "block");
  const row = noteDownload(e, { private: tab.private, tabId: tab.id, wvId: e.id, blocked: policy.rule === "block", pageUrl: tab.url });
  // Labs, Projects: Downloads can show one project's (projectTrail.ts).
  if (policy.rule !== "block" && (e.state === "started" || e.state === "completed")) noteTrailSaved(tab, tabs.peek().tabs, row.url);
  if (e.state === "completed" || e.state === "failed") { if (e.downloadId) heldDownloads.delete(heldKey(e.id, e.downloadId)); }
  // One of several files saved together (pageFiles.ts), whose one line speaks for them all.
  if (row.batch && policy.rule !== "block") return;
  if (policy.rule === "block") {
    if (answered) { if (waits) quietToast(`${row.name} was blocked. ${policy.heldNote}`); }
    else {
      if (e.downloadId) void wv.cancelDownload(e.id, e.downloadId).catch(() => wv.stop(e.id).catch(() => {}));
      else if (e.state === "started") void wv.stop(e.id).catch(() => {});
      if (e.state !== "failed") quietToast(`${row.name} was blocked. ${policy.note}`);
    }
  } else if (e.state === "started" && askWhereOn.peek()) {
    // Labs, Ask from where it asked (askDownload.ts): the note also says what on the page was just used, or that Mini couldn't
    // tell. The download itself went on above exactly as before; the organization's own line, when it has one, is said first.
    const policyLine = policy.rule === "ask" && policy.note ? policy.note : "";
    if (policyLine) quietToast(policyLine);
    void noteDownloadStart({ tab, rowId: row.id, name: row.name, say: !policyLine, plain: `Downloading ${row.name}`, at: Date.now() }, { run: evalIn, engine: anchorIn, toast: quietToast });
  } else if (e.state === "started" && policy.rule === "ask" && policy.note) quietToast(policy.note);
  else if (e.state === "completed") quietToast(`${row.name} downloaded`);
  else if (e.state === "failed") quietToast(`${row.name} didn't download`);
  else if (e.state === "started") quietToast(`Downloading ${row.name}`);
}

/** How long after a new address the built-in engine may take to say that a document comes with it. It says both at once. */
export const MOVED_WITHIN_MS = 300;
/**
 * A press on Back, or an address that is another part of the same page, moves within the page and loads nothing. WebKit says so
 * (`loading: false`); WebView2 tells only the new address, so the load that was asked for ends here when no document comes with it.
 * Otherwise the page would say it is loading until it is left.
 */
function endIfWithin(tabId: string, wvId: string) {
  bumpLoad(wvId);
  const version = loadVersion.get(wvId);
  setTimeout(() => {
    if (pages.value[tabId]?.wvId !== wvId || !pages.value[tabId]?.loading || loadVersion.get(wvId) !== version) return;
    pendingLoads.delete(wvId);
    fire(tabId);
    setPage(tabId, { loading: false, progress: undefined });
  }, MOVED_WITHIN_MS);
}

/**
 * The tab has a new address: the questions of the document it left go, the others stay. A page often changes its own address with
 * no new document (a map as it moves), and then it still waits for its answer. In Chromium a question can also come before the
 * address of the document that asks it. The built-in engine says "loading" when a new document takes over, right after the address.
 */
function leaveQuestions(tabId: string, from: string, to: string) {
  const page = pages.value[tabId];
  if (!isBuiltIn(page)) { if (page?.loading) dropTabPrompts(tabId, (p) => p.at < (loadBegan.get(tabId) ?? 0)); return; }
  if (from === to) return;
  let same = false;
  try { same = new URL(from).origin === new URL(to).origin; } catch { /* not an address */ }
  dropTabPrompts(tabId, (p) => !same || p.kind === "auth" || p.kind === "dialog");
}

/** The view that had page `wvId` has closed: its tab is free at once, without waiting for that view to stop renewing its hold. */
async function viewGone(wvId: string): Promise<void> {
  const freed = await updateOwners((o) => {
    const tabId = Object.keys(o).find((id) => o[id]?.wvId === wvId);
    if (!tabId || held(tabId)) return undefined;
    delete o[tabId];
    return o;
  });
  if (freed) await ownershipBeat();
}

function onEvent(e: WebviewEvent) {
  const tabId = wvToTab.get(e.id);
  if (!tabId) {
    const beside = sidePages.get(e.id) ?? downloadPages.get(e.id)?.tab;
    if (beside) { if (e.event === "download") onDownload(e, beside); return; }
    if (e.event === "muteState" && [...pendingCommits.values()].some((p) => p.kind === "switch" && p.replacing.wvId === e.id)) {
      handleMuteState(e.id, e);
      return;
    }
    if (e.event === "closed" && e.reason === "view_closed") void viewGone(e.id).catch(() => {});
    if (pendingCreates && earlyEvents.size < 128) earlyEvents.set(e.id, [...(earlyEvents.get(e.id) ?? []).slice(-63), e]);
    return;
  }
  if (["navigated", "loaded", "loading", "progress"].includes(e.event) && !loads.accepts(tabId, e.loadVersion)) return;
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) {
    // Closed a moment ago, its page on the way out: a small file can be there by then.
    const from = e.event === "download" && downloadPages.get(e.id)?.tab;
    if (from) onDownload(e, from);
    return;
  }
  const pending = pendingCommits.get(tabId);
  if (pending?.destWvId === e.id) {
    if (e.event === "loadError" || e.event === "closed") {
      rollbackPending(tabId, e.error || e.message || e.reason || "The destination page could not load.", e.event === "closed");
      return;
    }
    if (isLoadFinished(e)) {
      commitPending(tabId);
    }
  }
  // Labs, Ask from where it asked (askPopup.ts `followPopupEvent`): a pop-up still opening follows its own redirects, so its mark stays.
  if (askWhereOn.peek()) followPopupEvent(tabId, e);
  switch (e.event) {
    case "starting":
      // A link to a site that has not answered yet: the page on screen is still the old one, and so is the address.
      if (pages.value[tabId]?.loading) break;
      loads.begin(tabId);
      loadBegan.set(tabId, Date.now());
      setPage(tabId, { loading: true, loadStart: Date.now(), progress: undefined });
      break;
    case "navigated":
      // The built-in engine opens nothing at a port that web pages may not use, and says so only by an empty page: no other answer
      // to an address is one. The address stays the one that was asked for, under a note.
      if (e.url === "about:blank" && e.loading === undefined && pages.value[tabId]?.unanswered && isBuiltIn(pages.value[tabId]) && isWebUrl(tab.url)) {
        bumpLoad(e.id); pendingLoads.delete(e.id);
        setPage(tabId, { loading: false, progress: undefined, failed: "net::ERR_UNSAFE_PORT" });
        break;
      }
      if ((e.url === "about:blank" && e.loading === false && isWebUrl(tab.url)) || broughtNothing(e, tab)) { fileInstead(tabId); break; }
      answered(tabId);
      // The page came after all, by itself: Chromium asks again when the network is back. So the note over it goes.
      if (e.opened && e.url && isWebUrl(e.url) && pages.value[tabId]?.failed) setPage(tabId, { failed: undefined, failedEngine: undefined });
      if (e.loading === false) { bumpLoad(e.id); pendingLoads.delete(e.id); fire(tabId); setPage(tabId, { loading: false }); }
      else if (e.loading === undefined && isBuiltIn(pages.value[tabId]) && pendingLoads.has(e.id)) endIfWithin(tabId, e.id);
      if (typeof e.canGoBack === "boolean" || typeof e.canGoForward === "boolean") setPage(tabId, { canBack: e.canGoBack, canForward: e.canGoForward });
      if (e.url && e.url !== tab.url) {
        void dispatch({ type: "update", id: tabId, patch: { url: e.url } }).then(() => { const fresh = tabs.value.tabs.find((t) => t.id === tabId); if (fresh && !blockedTabs.value[tabId] && !pendingCommits.has(tabId)) void followEngineRule(fresh); });
        // A redirect or a followed link can land somewhere the organization blocks: the page goes and the card takes its place.
        if (isWebUrl(e.url) && stopTab({ id: tabId, url: e.url, agent: tab.agent })) { void closePage(tabId); dropTabPrompts(tabId); break; }
        if (isWebUrl(e.url)) { firstVisit.set(tabId, e.id); noteVisit(tab, e.url); }
        leaveQuestions(tabId, tab.url, e.url);
      } else if (e.url && isWebUrl(e.url) && !(e.loading === false && isBuiltIn(pages.value[tabId]))) { firstVisit.set(tabId, e.id); noteVisit(tab, e.url); leaveQuestions(tabId, tab.url, e.url); }
      break;
    case "title":
      // The built-in engine first says that the old page's title is gone, which is no answer yet.
      if (e.title) answered(tabId);
      if (e.title != null) { void dispatch({ type: "update", id: tabId, patch: { title: e.title } }); noteTitle(tab, e.url ?? tab.url, e.title); iconMayChange(tabId); }
      break;
    case "loading": {
      // The page the engine was at already came again under an address that leads to it, so its address did not change for the engine.
      if (isBuiltIn(pages.value[tabId]) && e.url && isWebUrl(e.url) && e.url !== tab.url && !pages.value[tabId]?.failed) onEvent({ ...e, event: "navigated", loading: undefined });
      bumpLoad(e.id);
      pendingLoads.delete(e.id);
      const on = e.loading ?? true;
      // The built-in engine says so once the document has begun to arrive; Chromium as soon as it is asked for.
      if (on && isBuiltIn(pages.value[tabId])) { answered(tabId); dropTabPrompts(tabId); }
      if (on) loadBegan.set(tabId, Date.now());
      if (on && e.url && isWebUrl(e.url) && !isOff(pages.value[tabId])) noteFirstVisit(tab, e.id, e.url);
      // Look again (Labs): a load started, as when a link in the page is followed; where the engine says so before the old page
      // goes, it is read once more (lookAgain.ts keeps the reading only if it came from the page this visit kept).
      if (on) void readOnGoing(tabId).catch(() => false);
      // Look again (Labs): a load the Browser did not ask for, while a password box held text, is a sign-in on the page's own form.
      if (on) pageLeftBy(tabId, "page");
      if (!on) fire(tabId);
      setPage(tabId, on ? { loading: true, loadStart: pages.value[tabId]?.loading ? pages.value[tabId]?.loadStart : Date.now(), progress: undefined } : { loading: false, progress: undefined });
      break;
    }
    case "progress": if (typeof e.progress === "number") progressGate.offer(tabId, Math.max(0, Math.min(1, e.progress)), pages.value[tabId]?.progress); break;
    case "loaded": {
      if (broughtNothing(e, tab)) { fileInstead(tabId); break; }
      if (e.url === "") break; // told already: that page has no document
      bumpLoad(e.id);
      pendingLoads.delete(e.id);
      fire(tabId);
      completeDocumentLoad(tabId);
      afterLoad(tabId);
      restorePageScroll(tabId);
      refreshFrame(e.id);
      break;
    }
    case "cursor": setCursor(e.id, e.cursor); break;
    case "overlayGrab": void onEngineGrab(e.id, tab); break;
    case "marksPressed": void onMarkPressed(e.id, tabId); break;
    case "contextMenu": askPageMenu(tabId, e); break;
    case "audible": handleAudible(e.id, tabId, e, tab.muted); break;
    case "sharing": handleSharing(e.id, tabId, e); break;
    case "muteState": handleMuteState(e.id, e); break;
    case "newWindow":
      if (e.url && isWebUrl(e.url)) {
        // A pop-up becomes a tab next to the page that opened it, with a quiet note and a way back. It takes the front only
        // when the person is looking at the opener (they most likely clicked it); agent and background pages stay quiet.
        const id = uid("t");
        const front = !e.behind && !tab.agent && visible.value && activeTab.value?.id === tabId;
        if (e.popup) openedPages.set(id, { popup: e.popup, engine: e.engine ?? "system" });
        void dispatch({ type: "open", id, url: e.url, private: tab.private, agent: tab.agent, activate: front, now: Date.now(), after: tabId, parentId: tabId, ...(tab.agent && tab.run ? { run: tab.run } : {}), ...(tab.profile ? { profile: tab.profile } : {}) })
          // Its page is at work already, also behind: it waits a minute at most for its tab to take it.
          .then(() => { const opened = e.popup && findTab(tabs.value.tabs, id); return opened ? ensurePage(opened) : undefined; }).catch(() => {});
        const host = hostOf(e.url) || "a page";
        const plain = front ? `${host} opened in a new tab` : e.behind ? `${host} opened behind this tab` : `${host} opened a pop-up in the background`;
        const action = front ? { label: "Back", run: () => { void dispatch({ type: "activate", id: tabId, now: Date.now() }); } } : { label: "Show", run: () => { void dispatch({ type: "activate", id, now: Date.now() }); } };
        // Labs, Ask from where it asked (askPopup.ts): the note also says what on the opener page was just used, or that Mini
        // couldn't tell. The pop-up itself opened above exactly as before.
        if (askWhereOn.peek()) void notePopup({ opener: tab, tabId: id, url: e.url, front, plain, action, at: Date.now() }, { run: evalIn, engine: anchorIn, toast: quietToast, tabOpen: (t) => tabs.peek().tabs.some((x) => x.id === t), tabAt: popupTabAt });
        else quietToast(plain, action);
      }
      break;
    case "download":
      if (e.state === "started") leaveFileTab(tabId);
      onDownload(e, findTab(tabs.value.tabs, tabId) ?? tab);
      break;
    case "permission": case "authRequest": case "dialog": case "fileChooser": {
      const parsed = parsePrompt(e as unknown as Record<string, unknown>, { wvId: e.id, tabId, now: Date.now() });
      if (!parsed) break;
      const p: Prompt = agentDriven(tab) ? { ...parsed, agent: true } : parsed;
      if (autoAnswer(p, tab)) break;
      queuePrompt(p);
      break;
    }
    case "loadError":
      // The engine went away: whatever the page was asking can no longer be answered, so its cards go too.
      // A crashed page is told as a crash (core/pageFailure.ts), with Reload, instead of a blank tab.
      if (e.crashed) { dropTabPrompts(tabId); noteCrash(tabId); }
      setPage(tabId, { loading: false, failed: loadErrorFailed(e), ...(e.crashed ? { failedEngine: pages.value[tabId]?.engine } : {}) });
      break;
    case "hibernated": {
      // The host's memory governor closed this hidden page to free RAM. Show the tab as sleeping (discarded), like one the
      // tab manager put to sleep, so it reloads when shown instead of passing for live. The shown tab is never hibernated.
      if (activeTab.value?.id === tabId) break;
      void markHibernated(tabId).catch(() => {});
      break;
    }
    case "closesItself": closeItself?.(tabId); break;
    case "closed": {
      setFormDirty(tabId, false);
      // Nobody waits for an answer any more: a sign-in or an alert left up would lie over the note that the page crashed.
      dropTabPrompts(tabId);
      forgetPageAudio(e.id); forgetPageSharing(e.id);
      failDownloadsFor(e.id);
      closeSurface(e.id);
      wvToTab.delete(e.id);
      loadVersion.delete(e.id);
      pendingLoads.delete(e.id);
      sentBounds.delete(e.id); sentVis.delete(e.id);
      // What Back and Forward led to went with the page.
      const { wvId: _w, ...rest } = { ...(pages.value[tabId] ?? { loading: false }), canBack: false, canForward: false };
      loads.drop(tabId);
      // Pre-mended (STA-03): a crash soon after an earlier one in this tab is told as "crashed twice" (core/pageFailure.ts).
      if (e.reason === "crashed") noteCrash(tabId);
      // A Chromium page that closes itself is gone at once: there is nothing to try again.
      if (e.reason === "target_closed" && closeItself) { pages.value = { ...pages.value, [tabId]: { ...rest, loading: false } }; closeItself(tabId); break; }
      pages.value = { ...pages.value, [tabId]: { ...rest, loading: false, failed: e.error || e.reason || "The page closed unexpectedly. Try again or open it in Built-in.", failedEngine: rest.engine } };
      break;
    }
  }
}

/**
 * Questions nobody needs to be asked: a remembered permission answer on the person's own tab, and a permission the person already
 * allowed for the agent's task on an agent tab. Everything else stays queued. On a tab an agent drives, dialogs, sign-ins and file
 * choosers are the agent's to answer (browser.prompt.answer.v1 / dismiss.v1, which every agent result points at) or to hand to the
 * person; the engine's own backstop still applies if nobody does.
 */
function autoAnswer(p: Prompt, tab: Tab): boolean {
  const quiet = (what: Promise<unknown>) => { void what.catch(() => {}); };
  if (p.kind === "permission" && !tab.private && !tab.agent) {
    // A request for several permissions at once (camera and microphone) is answered for all of them: it is allowed only when every
    // one was allowed, refused when any was blocked, and asked otherwise, so a remembered yes never covers more than it said.
    const known = (p.includes && p.includes.length > 1 ? p.includes : [p.permission]).map((x) => rememberedAnswer(p.origin, x, tab.profile));
    const decided = known.includes("deny") ? "deny" : known.every((k) => k === "allow") ? "allow" : null;
    if (decided) {
      quiet(wv.answerPermission(p.wvId, p.requestId, decided === "allow"));
      // Labs, Ask from where it asked: the mark in the address says it was settled as before (shown only, after the answer).
      noteAnsweredAsBefore(tab, p.origin, p.includes && p.includes.length > 1 ? p.includes : [p.permission], decided);
      // Round thirty-one: and the button that asked keeps a small mark saying so (askBeforeMarks.ts), shown only.
      void markAsBefore(tab, p.origin, p.includes && p.includes.length > 1 ? p.includes : [p.permission], decided, p.requestId, { run: (s) => evalIn(tab.id, s), engine: (a) => anchorIn(tab.id, a) });
      return true;
    }
  }
  // Labs, Ask from where it asked: the person allowed this for the task that is still going on this tab (askWhere.ts).
  if (p.kind === "permission" && allowedForTask(tab, p.origin, permissionKey(p))) {
    quiet(wv.answerPermission(p.wvId, p.requestId, true));
    if (tab.agent) noteForAgent(tab.id, `The page asked to ${permissionPhrase(p.permission)} and was allowed, as the person said earlier in this task.`);
    return true;
  }
  if (p.kind === "permission" && tab.agent && permitFor(tab.id, p.origin, p.permission)) {
    quiet(wv.answerPermission(p.wvId, p.requestId, true));
    noteForAgent(tab.id, `The page asked to ${permissionPhrase(p.permission)} and was allowed, as the person said earlier in this task.`);
    return true;
  }
  return false;
}

/** iframe load (preview mode) */
export function onFrameLoad(tabId: string) {
  if (pendingCommits.get(tabId)?.kind === "switch") return;
  // The local preview reload uses a blank placeholder; it is not the destination's load receipt.
  if (iframeSrc.peek()[tabId] === "about:blank") {
    noteFrameLoad(tabId, "about:blank", null);
    return;
  }
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  fire(tabId);
  completeDocumentLoad(tabId);
  const doc = readFrameDocument(frame(tabId));
  const title = doc?.title;
  if (tab && title && title !== tab.title) { void dispatch({ type: "update", id: tabId, patch: { title } }); noteTitle(tab, tab.url, title); }
  else if (tab && !tab.title) { const h = hostOf(tab.url); if (h) void dispatch({ type: "update", id: tabId, patch: { title: h } }); }
  const href = doc?.URL ?? null;
  if (tab && href && href !== "about:blank" && isWebUrl(href) && href !== tab.url) void dispatch({ type: "update", id: tabId, patch: { url: href } });
  // SET-39: a site that refused to be shown in a frame leaves it blank; the page then says so.
  noteFrameLoad(tabId, iframeSrc.value[tabId], href, !!tab && !tab.private && !tab.agent);
  afterLoad(tabId);
  fire(tabId);
}

function restorePageScroll(tabId: string) {
  const back = scrollRestore.get(tabId);
  if (back) { scrollRestore.delete(tabId); void evalIn(tabId, `window.scrollTo(${back.x}, ${back.y})`).catch(() => {}); }
  // BRW-29: a tab that woke from sleep says so once its page is back (only the tab in front, quietly, inside the Browser).
  const woke = waking.get(tabId);
  if (woke === undefined) return;
  waking.delete(tabId);
  const note = wakeNote({ scrolled: woke && !!back, inFront: tabs.value.activeId === tabId });
  if (note) quietToast(note);
}

function fire(tabId: string) { loads.finish(tabId); }

/**
 * After an action that may start a navigation (click, submit): wait `graceMs` for loading to begin; if it does,
 * wait for it to end (up to timeoutMs). Resolves quickly when nothing navigates. Never rejects.
 */
export function settled(tabId: string, graceMs = 600, timeoutMs = 15000): Promise<void> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let started = !!pages.value[tabId]?.loading;
    const tick = () => {
      const loading = !!pages.value[tabId]?.loading;
      if (loading) started = true;
      const el = Date.now() - t0;
      if ((started && !loading) || (!started && el >= graceMs) || el >= timeoutMs) return resolve();
      setTimeout(tick, 50);
    };
    tick();
  });
}

/**
 * Resolves true when the tab has a page that is not loading (now, or once it finishes), false after timeoutMs.
 * State-based, so it is safe to call after the load already finished. Never rejects.
 */
export function waitLoaded(tabId: string, timeoutMs = 15000): Promise<boolean> {
  const idle = () => { const i = pages.value[tabId]; return !!i && !i.loading && (!!i.wvId || !!iframeSrc.value[tabId]); };
  if (idle()) return Promise.resolve(true);
  // A tab that can have no page here (an agent's or a private one outside the desktop app) never loads. Each step of an agent waited
  // the whole time before it was told so.
  const tab = tabs.value.tabs.find((t) => t.id === tabId), page = pages.value[tabId];
  if (tab && mode.value === "iframe" && !page?.loading && page?.failed && page.failed === iframeIsolationError(tab)) return Promise.resolve(false);
  return loads.wait(tabId, false, timeoutMs);
}

/**
 * Resolves true when the page finishes its next load: now if one is under way, otherwise the next one to start and end.
 * False after timeoutMs, or when `abort()` turns true (the person took over). Never rejects.
 */
export function waitNextLoad(tabId: string, timeoutMs: number, abort: () => boolean = () => false): Promise<boolean> {
  return loads.wait(tabId, true, timeoutMs, abort);
}

export const isNative = () => mode.value === "native";
export const webviewIdOf = (tabId: string) => pages.value[tabId]?.wvId;

/** Close every webview this instance owns (the host also closes them with the instance). */
export async function closeAll() { await Promise.allSettled(Object.keys(pages.peek()).map((id) => closePage(id))); }

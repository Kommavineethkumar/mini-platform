import { appKeysFor } from "./appKeys";
import { registerInstantPage } from "./instantSidebar";
import { RAIL_W } from "./sidebarSlide";
// AppFrame: the sandboxed iframe host for one app view + its side of the bridge (CONTRACT § 5).
import { effect, signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { stampKinSource, type Context, type Slot } from "@mini/types";
import type { Home } from "@mini/types/homeBoot";
import { AppIcon, Button, ErrorCard, Icon, Spinner, StatePanel, getMotion, useExit } from "@mini/kit";
import { copyText } from "@mini/kit/src/copyText";
import { api, entryUrlMissing, expectsEntryUrl, explain, hostUrl, type ShellApp } from "../api/client";
import { useIconLayers } from "./launcher/tileIcon";
import type { AppMessage } from "../state/bridgeMsg";
import { materialField } from "../state/glass";
import { expectGlowOpen } from "../state/glowOpen";
import { registerGlassFrame, scheduleGlass } from "../state/glassBridge";
import { stampSender } from "../state/intents";
import { applyIsland } from "../state/island";
import { findItem, type ViewItem } from "../state/layout";
import { otherPaneOf, paneIdOf } from "../state/otherWorkspaceModel";
import { expectBesideOpen } from "../state/besideOpen";
import { isHere, sayNoRoomBeside } from "../state/otherWorkspace";
import { activeContext, closeViewGlided, connection, contexts, deliverParams, expectQuietOpen, handoffTaken, isRuntimeWindow, retargetOpenView, dragging, finishTabDrag, focused, focusView, islands, openView, openViewUndoable, pendingRequests, resolvedTheme, reviewRequestId, sidebarMode, sidebarShown, sidebarSheet, sidebarWidth, sidebarToggleStyle, layout, titles, failToast, toast } from "../state/store";
import { startGoalFor, startIdeaFor } from "./goalCommands";
import { answerInPlace } from "../pages/requests/route";
import { openConnectModel } from "../state/connectModel";
import { openPollsFor } from "../state/pollsStore";
import { openRulesFor } from "../state/teamRulesOpen";
import { openFolderSetup } from "../state/workspaceFolder";
import { openLedgerLinkInPane } from "./PaneTouch";
import { appMotion } from "../state/motion";
import { engineAction } from "../state/engineActions";
import { hostQuiet } from "../state/hostQuiet";
import { setTabDrag, tabDrag } from "../state/tabDrag";
import { recordAppCrossing, recordAppLift } from "../state/seamsCrossed";
import { sourceChanged } from "../state/seamTake";
import { cableSelection } from "../state/cablesStore";
import { noteAppDid } from "../state/recdoStore";
import { isDesktop, liftsAtRest, liftsUnderShield, occludeApp, postDesktop, type AppHold } from "../state/occlusion";
import { parseOverlayEvent, type AppOverlay, type FrameBox } from "../state/appOverlay";
import { keepClearShown, setKeepClear } from "../state/keepClear";
import { act as actOnSuggestion, dashboardWatching, postToDashboard, refreshSuggestions, suggestFromApp } from "../state/suggestions";
import { DASHBOARD_APP } from "../state/widgets";
import { clearDashOpens, postDashWrite } from "../state/dashWriteStore";
import { postBatonTo } from "../state/baton";
import { placeFromDashboard, postLibraryToDashboard } from "../state/dashboardCatalog";
import { audienceContext } from "../state/audience";
import { roomFor, roomWire } from "./customsRoom";
import { teamLook, teamWire } from "../state/teamLook";
import { appearanceMessage, lookMessages } from "../state/appLooks";
import { appliedAppOverrides, framesEditing } from "../state/layoutEdit";
import { initBundle } from "./initBundle";
import { bottomRadius, bottomRadiusFromCss, computePageInset, cornersFromCss, NO_CORNERS, pageCorners, predictPageBounds, sameCorners, sameRect, shellZoom, toWindowRect, type Corners, type PageInset, type Rect } from "./rect";
import { firstFor, restFor, wasHad } from "../state/handoffQueue";
import { slotFor, slotUpdate } from "../state/slotMsg";
import { frameById, markReady, post, registerFrame } from "./bridge";
import { frameBusyWanted } from "./frameBusy";
import { micBridge, micFrameOf } from "./micRuntime";
import { onPlaced, type PlacedInfo } from "./layer/placed";
import { markUnsaved, mountedFrames, rememberTitle, unsavedViews } from "../state/frames";
import { viewForgot, viewSaid } from "../state/viewRows";
import { NO_SHARED_INFO, SHARED_PARAM } from "@mini/types/sharedItem";
import { takesPages } from "../state/pageTakers";
import { phonePadForgot, phonePadSaid } from "../state/phonePadStore";
import { openWord, wordsIn } from "../state/teamWordsStore";
import { openGiven } from "../state/awayDays";
import { openWhoCanDo } from "../state/appRolesStore";
import { openWhoSees, seeSheet } from "../state/whoCanSeeStore";
import { knownWords } from "@mini/types/wordMarks";
import { peopleOnItems } from "../state/itemPeople";
import { askShared, handTaps, sharedDid, sharedForgot, sharedGone, sharedInfoOf, sharedSaid, sharedViews } from "../state/sharedItems";
import { LINK_NOT_YOURS, linkContext } from "../state/openLink";
import { linkableOf, linkableSaid, openLinkedSheet } from "../state/linkedItems";
import { onNewHost, onRenewTokens } from "../state/frameTokens";
import { FrameToken } from "./frameToken";
import { frameHidden, refocusLoaded } from "./focusKeeper";
import { startFrameTimer, type FrameTimer } from "../state/frameTiming";
import { frameIdentities, frameIdentity } from "../state/frameLru";
import { sameContext } from "../state/contextSwitch";
import { showAppMenu } from "../state/appMenu";
import { clearLassoSelection, runLassoOn, setLassoSelection, toShellRect } from "../state/lasso";
import { selectionSeamPlace } from "../state/seamQuote";
import { BROWSER_APP } from "../state/layoutEditSites";
import type { FrameHandoff, HandoffInit } from "../state/popHandoff";
import { isTeamFrameReader } from "../state/teamFrameRoute";
import { announce, announceFromFrame, forgetFrameAnnouncer } from "../state/announce";
import { moltHeld } from "../state/molt";
import { notePaneVersion } from "../state/moltShell";
import { buildOf, mustSaveFirst, openNow, SAVE_MS, setHeldUpdate } from "../state/updateHold";
import { setTyping, typingViews } from "../state/unsaved";
import { FrameSays } from "./FrameSays";
import { FrameUpdate } from "./FrameUpdate";
import { tellToSave } from "./tellToSave";
import { appReloads, wireAppReloads } from "../state/appReloads";
import { readSettings, takePrefetchedSettings } from "./settingsPush";
import { topBar } from "../state/bars";
import { labChromeOnDemand, labCircleIt, labGlide, labPremended } from "../state/labSignals";
import { tailWatchMessage, tailWatched } from "../state/pointerTailStore";
import { windowLoad } from "../state/windowLoad";
import { pastedHandUp } from "./PastedHand";
import { ErrorState } from "../pages/common/ui";
import { reportStarted } from "../state/probation";
import { maybeNewTo } from "../state/appTour";
import { sayRolledBack } from "../state/updates";
import { faultNote, stoppedAgain, stoppedCard, type LastStop } from "./appStopped";
import { appCollabMode, forgetCollabStatus, recordCollabStatus, recordWaiting, relayCollabLocal, frameCollabScopes, setAppCollabMode, wireCollabRelay } from "../state/collabScope";
import { noteUnsent, sendingScope, unsentClosed } from "../state/unsent";
import { pageBack } from "./pageBack";

/** `lifecycle {state}` (CONTRACT § 5, "Frame lifecycle"); "discarding" is sent by state/frames.ts. */
const lifecycleOf = (hidden: boolean | undefined) => (hidden ? "hidden" : "active");

/** App-requested context menu, rendered by <AppContextMenu/> at shell level (state/appMenu.ts). */
export { appMenu } from "../state/appMenu";

const SAFE_PATH = /^[A-Za-z0-9._\-/]+$/;
const enc = encodeURIComponent;

/**
 * What an app's page may do by itself. Never Mini's origin, and never the window it is in. A new window is a website Mini did not ask
 * about, so only an app that came with Mini may open one; any other sends `open.url`, which asks (`asksForSite`, state/intents.ts).
 */
export const frameSandbox = (app: { firstParty?: boolean }) =>
  `allow-scripts allow-forms ${app.firstParty === false ? "" : "allow-popups "}allow-modals allow-downloads`;

/**
 * What an app's page may ask the browser for. Filling the whole screen hides Mini's own bars, so only an app that came with Mini may:
 * another one could draw a window that is not Mini's (frameSandbox, above). Escape leaves it whatever the page does.
 * Keeping the screen on is for Mini's own apps too (Cookbook, while someone cooks): it lasts as long as the page is in sight.
 */
export const frameAllow = (app: { firstParty?: boolean }) =>
  `clipboard-read; clipboard-write; microphone${app.firstParty === false ? "" : "; fullscreen; screen-wake-lock"}`;

export function frameSrc(app: ShellApp, viewId: string, instance: string): string | null {
  const entry = app.manifest.entry?.ui;
  if (!entry || !SAFE_PATH.test(entry) || entry.includes("..") || entry.startsWith("/")) return null;
  const version = app.source !== "dev" && app.sha256 ? `${app.version}~${app.sha256}` : app.version;
  return `${hostUrl()}/apps/${enc(app.id)}/${enc(version)}/${entry}?view=${enc(viewId)}&instance=${enc(instance)}`;
}

/**
 * The scheme and the pack's colours the frame will be told in `init`/`pack`, as the `mb` query of its address, so the app's
 * boot script (sdk/js/src/vite.ts, `mini-boot.js`) can set them before the page's first paint. The SDK writes the same values
 * when the messages arrive, so nothing changes then. `h` is where the person is (state/region.ts). Read when the frame is opened (a reload takes the current ones).
 */
export function withBoot(url: string, appId: string): string {
  const theme = resolvedTheme.peek();
  const { tokens, look } = lookMessages(appId, theme).pack;
  // `c` and `m` only beside a look that says something; lookMessages leaves the look out under Increase contrast.
  const mb: { d: number; t: Record<string, string> | null; c?: Record<string, string>; m?: string[]; h?: Home } = { d: theme === "dark" ? 1 : 0, t: tokens };
  if (look && Object.keys(look.c).length > 0) mb.c = look.c;
  if (look && look.m.length > 0) mb.m = look.m;
  const home = (globalThis as { miniHome?: Home }).miniHome;
  if (home) mb.h = home;
  return `${url}&mb=${enc(JSON.stringify(mb))}`;
}

const GRANT_PATH = /^\/(?:_grant|_relay\/assets)\/[^\s?#\\]+$/;

/**
 * The frame's address from the `entryUrl` its token came with (`/_grant/{grant}/apps/{id}/{selector}/{entry}` or
 * `/_relay/assets/{grant}/apps/{id}/{selector}/{entry}`): the app's entry under a fresh file grant, so the frame
 * opens with no redirect from the public name (`frameSrc`). Null when the host named none, or named anything but a
 * grant path of this app: the frame then opens on the public name.
 */
export function grantedFrameSrc(entryUrl: unknown, appId: string, viewId: string, instance: string): string | null {
  if (typeof entryUrl !== "string" || !GRANT_PATH.test(entryUrl) || entryUrl.includes("..") || entryUrl.includes("//")) return null;
  if (!entryUrl.includes(`/apps/${appId}/`)) return null;
  return `${hostUrl()}${entryUrl}?view=${enc(viewId)}&instance=${enc(instance)}`;
}

/** How long after the shell last moved a page the app's own word on where it goes is taken again. Past the 120 ms in which it teaches no inset. */
const BOUNDS_SETTLE_MS = 130;
// Reuse a live file-grant path for the same immutable package (`appId + version + sha256`) within a shell session
// (TTL 6h < host's 8h GRANT_IDLE_MS). Reopens, split panes and pop-outs then start loading the iframe at t=0ms without
// waiting for `POST /token` AND hit 100% of the browser's HTTP + V8/JSC bytecode cache instead of a cold random URL.
const GRANT_CACHE_TTL_MS = 6 * 3600_000;
const GRANT_STORAGE_KEY = "mini.entryUrls.v1";
const entryUrlCache = new Map<string, { entryUrl: string; at: number }>();
let entryUrlHydrated = false;
const entryCacheKey = (app: ShellApp): string | null =>
  app.source !== "dev" && app.sha256 ? `${hostUrl()}|${app.id}|${app.version}|${app.sha256}` : null;

function hydrateEntryUrlCache(): void {
  if (entryUrlHydrated) return;
  entryUrlHydrated = true;
  try {
    if (typeof sessionStorage === "undefined") return;
    const raw = sessionStorage.getItem(GRANT_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, { entryUrl?: unknown; at?: unknown }>;
    if (!parsed || typeof parsed !== "object") return;
    const now = Date.now();
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.entryUrl === "string" && typeof v.at === "number" && now - v.at < GRANT_CACHE_TTL_MS && GRANT_PATH.test(v.entryUrl)) {
        entryUrlCache.set(k, { entryUrl: v.entryUrl, at: v.at });
      }
    }
  } catch { /* private mode or storage unavailable */ }
}

function persistEntryUrlCache(): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    const obj: Record<string, { entryUrl: string; at: number }> = {};
    for (const [k, v] of entryUrlCache) obj[k] = v;
    sessionStorage.setItem(GRANT_STORAGE_KEY, JSON.stringify(obj));
  } catch { /* quota or private mode */ }
}

function cachedEntryUrl(app: ShellApp): string | null {
  hydrateEntryUrlCache();
  const key = entryCacheKey(app);
  if (!key) return null;
  const hit = entryUrlCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at >= GRANT_CACHE_TTL_MS) {
    entryUrlCache.delete(key);
    persistEntryUrlCache();
    return null;
  }
  return hit.entryUrl;
}

function rememberEntryUrl(app: ShellApp, entryUrl: unknown): void {
  if (typeof entryUrl !== "string" || !GRANT_PATH.test(entryUrl) || entryUrl.includes("..") || entryUrl.includes("//")) return;
  if (!entryUrl.includes(`/apps/${app.id}/`)) return;
  hydrateEntryUrlCache();
  const key = entryCacheKey(app);
  if (!key) return;
  if (entryUrlCache.size > 128 && !entryUrlCache.has(key)) {
    const oldest = entryUrlCache.keys().next().value;
    if (oldest !== undefined) entryUrlCache.delete(oldest);
  }
  entryUrlCache.set(key, { entryUrl, at: Date.now() });
  persistEntryUrlCache();
}

/** Clear cached grant URLs (useful in tests or after host reconnect). */
export function clearEntryUrlCache(): void {
  entryUrlCache.clear();
  entryUrlHydrated = true;
  try { if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(GRANT_STORAGE_KEY); } catch { /* ignore */ }
}
onNewHost(clearEntryUrlCache);

/**
 * One app view's iframe. `layered`: it lives in the frame layer (frame/layer/), which places it over its slot and
 * tells it when it moved; `hidden` then flips without remounting anything (the iframe keeps running). `handoff`: a pop-out
 * window's view (state/popHandoff.ts) takes its init params from there and gets its queued `view.params` after init.
 */
interface AppFrameProps {
  item: ViewItem; app: ShellApp; contextOverride?: Context; hidden?: boolean; slotOverride?: Slot; layered?: boolean; surface?: string; handoff?: FrameHandoff;
}

export function AppFrame(props: AppFrameProps) {
  const { app, item, layered, surface, contextOverride } = props;
  const binding = useRef<{ app: ShellApp; context: Context | undefined }>();
  const mounted = layered ? mountedFrames.value.get(item.id) : undefined;
  const isParked = layered && mounted?.kind === "parked";
  // Keep a parked document's original { app, context } binding even while another workspace is active. Molt (labs.molt):
  // an app being updated keeps its running document too, until the veil over it is shut.
  const held = binding.current?.app.id === app.id && moltHeld.value.has(app.id);
  // Any other change of version under an open pane: its running document saves first (state/updateHold.ts).
  const next = buildOf(app);
  const savedFor = useRef<string>();
  const [, letGo] = useState(0);
  if (held) savedFor.current = next; // Molt tells the app to save itself
  const shown = binding.current && { id: binding.current.app.id, build: buildOf(binding.current.app) };
  const saving = mustSaveFirst({ shown, next: { id: app.id, build: next }, savedFor: savedFor.current, held: held || !!isParked });
  useLayoutEffect(() => {
    if (!saving) return;
    const go = () => { savedFor.current = next; letGo((n) => n + 1); };
    const ctx = frameById(item.id);
    if (!ctx?.ready) { go(); return; } // nothing is running that could save
    let t: ReturnType<typeof setTimeout> | undefined, gone = false, stop: (() => void) | undefined;
    // What its page could not save even now is only there: the new version waits until it is saved, or the page is reloaded or closed.
    // So is what someone is in the middle of typing: they finish it, or press Open now (frame/FrameUpdate.tsx).
    let asked = false;
    const save = () => void tellToSave(ctx, item.viewId, surface).then(() => { if (!gone) t = setTimeout(ready, SAVE_MS); });
    const ready = () => {
      let done = false;
      stop = effect(() => {
        if (unsavedViews.value.has(item.id)) return;
        const typing = typingViews.value.has(item.id) && !openNow.value.has(item.id);
        if (typing) { asked = true; setHeldUpdate(item.id, true); return; }
        // It has something new to save since it was last told to.
        if (done) return;
        done = true;
        queueMicrotask(() => { stop?.(); if (gone) return; if (asked) { asked = false; save(); } else go(); });
      });
    };
    save();
    return () => { gone = true; clearTimeout(t); stop?.(); setHeldUpdate(item.id, false); };
  }, [saving, next, item.id]);
  if (!binding.current || (!isParked && !held && !saving)) {
    binding.current = { app, context: contextOverride ?? activeContext.value };
  }
  if (!binding.current || isTeamFrameReader(app.id, item.viewId)) return null;
  const bound = binding.current;
  const key = JSON.stringify([item.id, item.viewId, surface, frameIdentity(bound.context, bound.app)]);
  return <BoundAppFrame key={key} {...props} {...bound} />;
}

function BoundAppFrame({ item, app, context, hidden, slotOverride, layered, surface, handoff }: AppFrameProps & { context: Context | undefined }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [err, setErr] = useState("");
  // Reload by the user (Reload / Try again) plus reloads the host asked for when `mini app dev` linked this app again.
  const [retried, setAttempt] = useState(0);
  const attempt = retried + (appReloads.value[app.id] ?? 0);
  useEffect(() => { wireAppReloads(); }, []);
  // An app that could not start because the host was away starts by itself once the host is back.
  useEffect(() => {
    if (phase !== "error") return;
    let away = connection.peek() !== "online";
    return effect(() => {
      if (connection.value !== "online") away = true;
      else if (away) setAttempt((n) => n + 1);
    });
  }, [phase]);
  // Molt (labs.molt): a version that changed under this pane without a molt (updated elsewhere) opens out of the veil.
  useEffect(() => { notePaneVersion(item.id, app.id, `${app.version}~${app.sha256 ?? ""}`); }, []);
  // The app's page threw after it loaded (`app.error`, sent by the SDK runtime). While it still shows something it gets a quiet
  // notice over the page, which stays; a page left blank gets the error state. Dismissing the notice silences the page until it is reloaded.
  const [fault, setFault] = useState<{ blank: boolean; message: string; again?: boolean } | null>(null);
  const faultQuiet = useRef(false);
  // An app made in Builder before 1.8.0 whose page could not save, or read what it had saved: only Mini can say so.
  const [oldUnsaved, setOldUnsaved] = useState<"saving" | "reading" | null>(null);
  // Pre-mended (STA-11 after start): when this frame's page was last left blank by an error, so a stop after a reload says "again".
  const lastStop = useRef<LastStop | undefined>(undefined);
  // Apps that never say hello (no SDK) still lose the boot placeholder a moment after their page loaded.
  const [loaded, setLoaded] = useState(false);
  // ...and one still without a word is most often an app whose page broke as it started, so that is said over what the page shows.
  const [silent, setSilent] = useState(false);
  const view = app.manifest.views.find((v) => v.id === item.viewId) ?? app.manifest.views.find(v => !isTeamFrameReader(app.id, v.id));
  const src = view ? frameSrc(app, view.id, item.id) : null;
  // Fixed for this document: a theme change reaches an open frame as messages, and must not navigate it.
  const bootSrc = useMemo(() => (src ? withBoot(src, app.id) : undefined), [src, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  // Decided once for this frame: wait for the token and open on the grant path it names, or open on `src` at once.
  // (Changing the iframe's `src` attribute later would load the app a second time.)
  const [viaGrant] = useState(expectsEntryUrl);
  // If we already hold a live grant URL for this exact immutable package (`version~sha256`), open the iframe at t=0ms
  // without waiting for `POST /token` and hit 100% of the browser's HTTP + V8 bytecode cache.
  const initialGranted = useMemo(() => {
    if (!viaGrant || !view || !src) return undefined;
    const hit = cachedEntryUrl(app);
    const granted = hit ? grantedFrameSrc(hit, app.id, view.id, item.id) : null;
    return granted ? { path: granted, src: withBoot(granted, app.id) } : undefined;
  }, [viaGrant, src, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  const initialGrantedSrc = initialGranted?.src;
  // Latest props for handlers registered once per frame.
  const live = useRef({ item, app, hidden, handoff });
  live.current = { item, app, hidden, handoff };
  // The slot the app was last told (init, then `slot` messages). A move keeps the iframe, so it must be told.
  const slotNow = slotFor(item.slot, slotOverride);
  const slotSent = useRef(slotNow);
  useEffect(() => {
    const next = slotUpdate(slotSent.current, slotNow);
    const ctx = frameById(item.id);
    if (next && ctx?.ready) { post(ctx, { type: "slot", slot: next }); slotSent.current = next; }
  }, [slotNow, item.id]);

  // Shown ⇄ hidden without a reload: tell the app (visibility + lifecycle) synchronously before paint (useLayoutEffect)
  // so native webviews (host.webview) and app frames never ghost for 1–2 frames on workspace or app switches.
  const shownRef = useRef(!hidden);
  const releaseHold = useRef<(() => void) | null>(null);
  // The `visibility` value the app was last told. A window the OS covers and uncovers can fire `visibilitychange` several
  // times in a row (macOS: occlusion, Mission Control, switching between two Mini windows); an app hears a change, not
  // every event, or each repeat would make it reload its data and redraw (the "flicker" of CONTRACT § 5, Frame lifecycle).
  const visSent = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    const shown = !hidden;
    if (shownRef.current === shown) return;
    shownRef.current = shown;
    scheduleGlass(); // a hidden frame's glass goes, a shown one's comes back
    keepClearShown(item.id);
    const ctx = frameById(item.id);
    if (!shown) releaseHold.current?.(); // a hidden frame has no menu open, ready or not
    if (!shown && ref.current) frameHidden(ref.current);
    if (!ctx?.ready) return;
    if (!shown) { micBridge.release(micFrameOf(ctx), "clip"); clearLassoSelection(app.id); }
    const visible = shown && document.visibilityState === "visible";
    if (visSent.current !== visible) { visSent.current = visible; post(ctx, { type: "visibility", visible }); }
    post(ctx, { type: "lifecycle", state: lifecycleOf(hidden) });
  }, [hidden, item.id]);
  // The open being timed (state/frameTiming.ts). "Shown" is the first moment the frame is on screen: for a frame kept warm
  // that is after it started loading.
  const openTimer = useRef<FrameTimer | null>(null);
  useEffect(() => { if (!hidden) openTimer.current?.shown(); }, [hidden, item.id, attempt]);

  // A layout effect: the frame must be registered with the bridge in the same task that put its iframe in the page.
  // A passive effect runs after the next paint (or a timer), and by then a small app has loaded and said `hello` to
  // a shell that was not listening yet; in a new native window the paint can be late by a long way (CONTRACT § 5).
  useLayoutEffect(() => {
    const iframe = ref.current;
    const win = iframe?.contentWindow;
    if (!win || !view || !src) return;
    setPhase("loading");
    setLoaded(false);
    setSilent(false);
    const timer = startFrameTimer(app.id, item.id, !!live.current.hidden);
    openTimer.current = timer;
    let rectOn = false;
    let raf = 0;
    let gone = false;
    faultQuiet.current = false; setFault(null); setOldUnsaved(null);
    let loadTimer: ReturnType<typeof setTimeout> | undefined;
    // False while the iframe still waits for its address (`viaGrant` without a cached grant): the empty document's `load` is not the app's.
    let opened = !viaGrant || initialGrantedSrc !== undefined;
    const onLoad = () => {
      refocusLoaded(iframe);
      clearTimeout(loadTimer);
      // The document's load counts even when its handshake beat it here.
      if (opened) timer.loaded();
      if (!opened || reg.ctx.ready || handoffDoc) return; // one that said hello keeps the placeholder: it waits for its `init`
      loadTimer = setTimeout(() => { setLoaded(true); loadTimer = setTimeout(() => setSilent(true), SILENT_MS); }, 1500);
    };
    iframe.addEventListener("load", onLoad);
    const tokenView = { id: view.id, instance: item.id, surface, install: { scope: app.scope, sha256: app.sha256, installedAt: app.installedAt } };
    const issueToken = async (boundContext: Context | undefined) => {
      const issued = await api.appToken(app.id, { ...tokenView, context: boundContext });
      if (boundContext && issued.context && !sameContext(boundContext, issued.context)) {
        throw new Error("The app token was issued for a different workspace or project.");
      }
      return issued;
    };
    // Prefetch app settings in parallel with iframe loading and token minting so `hello` answers immediately.
    let initialSettingsP: ReturnType<typeof readSettings> | null = takePrefetchedSettings(app.id);
    // Tokens last a day by the clock on the wall, asleep or not: the app gets a new one before (`token` message, CONTRACT § 5).
    const frameToken = new FrameToken({
      issue: () => issueToken(reg.ctx.context),
      deliver: (token) => { if (reg.ctx.ready) post(reg.ctx, { type: "token", token }); },
    });
    // One still starting asks with the window's new token when it tries again.
    const stopRenew = onRenewTokens(async () => { if (reg.ctx.ready) await frameToken.renew(); });
    const tokenR = issueToken(context).then((issued) => {
      if (!gone) {
        reg.ctx.context = issued.context ?? context;
        frameIdentities.set(reg.ctx, frameIdentity(reg.ctx.context, app));
        frameToken.start(issued, !!reg.ctx.context);
        if (viaGrant) {
          const granted = grantedFrameSrc(issued.entryUrl, app.id, view.id, item.id);
          if (granted) rememberEntryUrl(app, issued.entryUrl);
          else entryUrlMissing();
          if (!opened) {
            // The token names the entry's grant path: open there (no 307 from the public name). A host that named none
            // gets the public name, and the frames after this one stop waiting for their token.
            opened = true;
            iframe.src = withBoot(granted ?? src, app.id);
          } else if (initialGranted && granted && granted !== initialGranted.path && !handoffDoc && !reg.ctx.ready) {
            // The cached grant is one the host has forgotten (it restarted): that first document is an empty 403 page
            // that will never say hello. A frame that already said hello (its `init` waits for this token) is left alone.
            iframe.src = withBoot(granted, app.id);
          }
        }
      }
      return issued;
    });
    tokenR.catch((e) => { if (!gone) { setErr(explain(e)); setPhase("error"); timer.finish(false); } });
    /** Ask the host for something as this app, with a token that is not over; `closed` instead when the frame went meanwhile. */
    const asApp = async (ask: (token: string) => Promise<unknown>, closed?: () => void): Promise<unknown> => {
      await tokenR;
      const token = frameToken.good() ?? (gone ? "" : await frameToken.usable());
      return gone ? closed?.() : ask(token);
    };

    // Liquid Glass: the app's `glass.panels`, offset by this iframe and clipped to it; nothing while hidden.
    const glass = registerGlassFrame(iframe, () => !live.current.hidden);

    // Rect pushes (native pages follow them): measured once per animation frame, sent only when they changed.
    let lastRect: (Rect & { radius: number }) | null = null;
    /** Every corner of the frame at `lastRect`, for the page that fills it (the app is only told `radius`). */
    let lastCorners: Corners = NO_CORNERS;
    let followUntil = 0; // keep measuring every frame until then (CSS transitions, drags, live resizes)
    // `radius`: the frame's bottom-corner radius (its host box wears the pane's corners), so a native page can round the same way.
    let cachedZoom = 0;
    let cachedZoomAt = 0;
    const readZoom = () => {
      const now = performance.now();
      if (cachedZoom && now - cachedZoomAt < 500) return cachedZoom;
      cachedZoom = shellZoom();
      cachedZoomAt = now;
      return cachedZoom;
    };
    let corners: Corners = NO_CORNERS; // of the last `measure`
    const measure = (placed?: PlacedInfo): (Rect & { radius: number }) | null => {
      const z = readZoom();
      if (placed) {
        corners = cornersFromCss(placed.radiusCss, z);
        return { ...toWindowRect(placed, z), radius: bottomRadiusFromCss(placed.radiusCss, z) };
      }
      const el = ref.current;
      if (!el) return null;
      const host = el.parentElement ? getComputedStyle(el.parentElement) : null;
      corners = host ? cornersFromCss([host.borderTopLeftRadius, host.borderTopRightRadius, host.borderBottomRightRadius, host.borderBottomLeftRadius].map((v) => v || "0").join(" "), z) : NO_CORNERS;
      return { ...toWindowRect(el.getBoundingClientRect(), z), radius: host ? bottomRadius(host, z) : 0 };
    };
    let activePageInset: PageInset | null = null;
    let lastPredictedAt = 0;
    let lastRectAt = 0;
    let skippedRect = false;
    // The page's own bounds that came while the shell was moving it by prediction. They may be old by a frame, so they are not used
    // at once, but the app sends each change once: what it said last is applied when the move is over (`applyHeldBounds`).
    let heldBounds: Extract<AppMessage, { type: "webview.bounds" }> | null = null;
    let heldTimer: ReturnType<typeof setTimeout> | undefined;
    const moving = (ms: number) => skippedRect || staging !== null || performance.now() - lastPredictedAt < ms;
    const applyHeldBounds = () => {
      heldTimer = undefined;
      if (!heldBounds) return;
      if (moving(BOUNDS_SETTLE_MS)) { heldTimer = setTimeout(applyHeldBounds, BOUNDS_SETTLE_MS); return; }
      const last = heldBounds;
      heldBounds = null;
      if (activePageInset?.pageId === last.pageId) void handler(last);
    };
    type Placement = "prepare" | "slide" | "commit";
    let lastPostedBounds: { phase: Placement; id: string; x: number; y: number; w: number; h: number; radius?: number; radii?: Corners } | null = null;
    const sendWebviewBounds = (id: string, b: { x: number; y: number; w: number; h: number }, radius?: number, phase: Placement = "commit") => {
      const prev = lastPostedBounds;
      const radii = lastRect ? pageCorners(lastRect, lastCorners, b) : undefined;
      if (
        prev &&
        prev.phase === phase && prev.id === id &&
        Math.abs(prev.x - b.x) < 0.5 &&
        Math.abs(prev.y - b.y) < 0.5 &&
        Math.abs(prev.w - b.w) < 0.5 &&
        Math.abs(prev.h - b.h) < 0.5 &&
        prev.radius === radius &&
        sameCorners(prev.radii ?? NO_CORNERS, radii ?? NO_CORNERS)
      ) {
        return;
      }
      lastPostedBounds = { phase, id, x: b.x, y: b.y, w: b.w, h: b.h, radius, radii };
      postDesktop({
        type: "webview.bounds",
        ...(phase === "commit" ? {} : { phase }),
        id,
        viewInstance: live.current.item.id,
        bounds: { x: b.x, y: b.y, w: b.w, h: b.h },
        ...(radius !== undefined ? { radius } : {}),
        ...(radii ? { radii } : {}),
      });
    };
    const macOS = (window as Window & { __MINI__?: { platform?: string } }).__MINI__?.platform === "macos";
    let staging: number | null = null;
    const unregisterInstant = macOS && layered ? registerInstantPage((ticket, target) => {
      const inset = activePageInset;
      if (!rectOn || !lastRect || !inset?.pageId.startsWith("cef_") || live.current.hidden ||
          !isDesktop() || skippedRect || layout.peek().items.length !== 1) return;
      const shell = document.querySelector(".shell");
      if (!shell) return;
      const gap = parseFloat(getComputedStyle(shell).getPropertyValue("--card-gap"));
      const width = (mode: string) => mode === "full" ? sidebarWidth.peek() : mode === "rail" ? RAIL_W : gap;
      const dx = Math.round(width(target) * readZoom()) - Math.round(width(sidebarMode.peek()) * readZoom());
      if (!Number.isFinite(dx) || !dx) return;
      const old = predictPageBounds(lastRect, inset);
      if (!old || old.w <= dx) return;
      staging = ticket;
      lastPostedBounds = null;
      postDesktop({ type: "webview.bounds", phase: "preflight", ticket, id: inset.pageId,
        viewInstance: live.current.item.id, bounds: { x: old.x + dx, y: old.y, w: old.w - dx, h: old.h } });
      return () => {
        if (staging !== ticket || gone) return;
        sendWebviewBounds(inset.pageId, old, old.radius);
        staging = null;
      };
    }) : null;
    const placePage = (id: string, bounds: Rect & { radius: number }, sliding: boolean, instant = false) => {
      staging = null;
      const cef = macOS && id.startsWith("cef_");
      if (cef && instant && !sliding) sendWebviewBounds(id, bounds, bounds.radius, "prepare");
      // Use the same layout sample as the band and sidebar. A queued rAF
      // exposes exactly the previous edge minus the current edge on collapse.
      sendWebviewBounds(id, bounds, bounds.radius, cef && sliding ? "slide" : "commit");
    };
    const pushRect = (placed?: PlacedInfo) => {
      raf = 0;
      if (!rectOn) return;
      const r = measure(placed);
      const sliding = !!document.querySelector(".shell.sb-sliding");
      const changed = !!(r && !(sameRect(r, lastRect) && r.radius === lastRect?.radius && sameCorners(corners, lastCorners)));
      if (r && (changed || (skippedRect && !sliding))) {
        if (changed) {
          // Instant moves the same edge in a single layout. Present the page
          // with the sidebar even though there is no sb-sliding class.
          const instant = !!lastRect && lastRect.x !== r.x && lastRect.x + lastRect.w === r.x + r.w
            && sidebarToggleStyle.peek() === "instant" && !document.querySelector(".shell.sb-live, .shell.is-resizing, .shell.is-dragging");
          lastRect = r;
          lastCorners = corners;
          const now = performance.now();
          lastRectAt = now;
          // Predict directly from FrameLayer placement without a round trip through the app iframe.
          let predicted = false;
          if (activePageInset && isDesktop() && !live.current.hidden) {
            const pred = predictPageBounds(r, activePageInset);
            if (pred) {
              predicted = true;
              lastPredictedAt = now;
              placePage(activePageInset.pageId, pred, sliding, instant);
            }
          }
          // During a live sidebar glide where 0-hop native bounds is already driving the WKWebView,
          // skip redundant cross-frame postMessage churn; the final post-glide sync sends one clean rect.
          if (predicted && sliding) {
            skippedRect = true;
          } else {
            skippedRect = false;
            post(reg.ctx, { type: "rect", ...r });
          }
        } else {
          flushSlideRect();
        }
      }
      if (!layered && (performance.now() < followUntil || dragging.value !== null || document.querySelector(".shell.is-resizing, .shell.is-dragging"))) raf = requestAnimationFrame(() => pushRect());
    };
    const schedule = () => { glass.changed(); appHold?.moved(); if (rectOn && !raf) raf = requestAnimationFrame(() => pushRect()); };
    const follow = (ms = 450) => { followUntil = Math.max(followUntil, performance.now() + ms); schedule(); };
    // An app asked for pop-up room over its native pages (`occlude` message, CONTRACT § 5).
    let appHold: AppHold | null = null;
    // ...and, before it, where its own menu is (`overlay.rects`): that keeps the page live under the menu, with the boxes
    // clipped to this frame (state/appOverlay.ts). Kept only while the app holds; every way the hold ends forgets it.
    let appOverlay: AppOverlay | null = null;
    // What this app was last told about live overlays (`init.liveOverlays`, then `overlay.live` when it turns false). A hold
    // takes the app's boxes only while the shell can lift a page: after a refusal the pages are pictures, so the app must not
    // count on a live page (it would leave its own page up, under a picture, with its menu hidden by it).
    let liveTold = false;
    const frameBox = (): FrameBox | null => {
      const b = iframe?.getBoundingClientRect();
      return b ? { left: b.left, top: b.top, width: b.width, height: b.height, scale: iframe && iframe.clientWidth > 0 ? b.width / iframe.clientWidth : 1 } : null;
    };
    const dropHold = () => { appHold?.release(); appHold = null; appOverlay = null; };
    releaseHold.current = dropHold;

    const given = (params: unknown) => ({ params, ...(wasHad(params) ? { resume: true as const } : {}) });
    // The document the handoff controller last started (`hello.doc`), and the init it got (state/popHandoff.ts).
    let handoffDoc: { doc?: string; start?: HandoffInit; given?: { params: unknown; resume?: true }; settings?: ReturnType<typeof readSettings> } | undefined;
    /** The scope this frame was last told (serialised), so an unchanged one is not sent twice. */
    let scopeSent = "";
    let sharedSent = "";
    /** This document marks the team's words, and what it was told of them last. */
    const wantsWords = signal(false);
    let wordsSent = "[]";
    /** The Room this frame was last told (Customs, labs; the Agent only): "" while it was told none. */
    let roomSent = "";
    /** The organisation this frame was last told it belongs to: "" while it was told none. */
    let teamSent = "";
    const teamNow = () => teamLook(reg.ctx.context, contexts.value);
    let sendsTo = ""; // the scope key this view's team changes go to (state/unsent.ts)
    const scopePayload = () => frameCollabScopes(app.id, contexts.value, reg.ctx.context, appCollabMode.value[app.id]);
    /** The words this view may mark: only for an app that came with Mini, in the workspace in front, and never in a personal copy. */
    const wordsFor = () => { const scope = app.firstParty === true ? scopePayload()?.scope : null; return scope && scope.kind !== "personal" ? wordsIn(scope) : null; };
    const handler = async (msg: AppMessage) => {
      const { item: it, app: a, hidden: hid } = live.current;
      switch (msg.type) {
        case "ui/engineAction": {
          const result = await engineAction(a.id, msg);
          post(reg.ctx, { type: "ui/engineAction.result", re: msg.id, ...result });
          break;
        }
        case "ui/tabDrag":
          if (a.id !== "dev.mini.browser") break;
          if (msg.active && msg.tab) { if (!hid) setTabDrag({ ...msg.tab, appId: a.id, sourceInstance: it.id }); }
          else if (tabDrag.value?.sourceInstance === it.id) {
            const bounds = ref.current?.getBoundingClientRect();
            finishTabDrag(msg.end && bounds && !hid ? { ...msg.end, x: bounds.left + msg.end.x, y: bounds.top + msg.end.y } : undefined);
          }
          break;
        case "hello": {
          // Said before anything is awaited: on a busy computer the token can take longer than the app waits for a shell that is not there.
          post(reg.ctx, { type: "hello.wait" });
          // A (re)loaded page in the same window is a new document: whatever the old one was recording ends here.
          micBridge.release(micFrameOf(reg.ctx), "drop");
          glass.report([]); // ...and its glass panels went with it
          sharedSent = ""; sharedForgot(item.id); linkableSaid(item.id, null); takesPages(item.id, null); // ...and the item it showed
          phonePadForgot(item.id); // ...and its pad on the phone
          wantsWords.value = false; wordsSent = "[]"; // ...and the words it marked
          dropHold(); // ...and its menu: a reload mid-overlay must not leave the pages held
          if (tabDrag.peek()?.sourceInstance === item.id) setTabDrag(null); // ...and the tab dragged out of it, which holds them too
          setKeepClear(item.id, null); // ...and its message box
          clearLassoSelection(a.id); // ...and so did its selection

          // The SDK repeats its `hello` until it hears `init`, with the same `doc` token. A repeat is the same document:
          // it must not start a new handoff document (that would post its in-flight events to it a second time).
          // A `hello` without a token (an older SDK) counts as a new document.
          const repeat = msg.doc !== undefined && handoffDoc?.doc === msg.doc;
          if (!repeat) handoffDoc = { doc: msg.doc };
          const thisDoc = handoffDoc!;
          clearTimeout(loadTimer); setLoaded(false); setSilent(false);
          // Until this document has its init, the old document's `ready` no longer holds.
          if (!repeat) { reg.ctx.ready = false; reg.ctx.eventSubs.clear(); faultQuiet.current = false; setFault(null); setOldUnsaved(null); markUnsaved(it.id, false); setTyping(it.id, false); }
          try {
            const prefetchedSettings = initialSettingsP;
            initialSettingsP = null;
            const [token, settings] = await Promise.all([
              tokenR.then(() => frameToken.usable()),
              thisDoc.settings ??= (prefetchedSettings ?? readSettings(a.id).catch(() => ({}))),
            ]);
            if (gone || thisDoc !== handoffDoc) break;
            const ho = live.current.handoff;
            // `handoff: 1` with a `doc` token: the SDK completes handoffs explicitly and tells its repeats apart.
            const start = ho ? (thisDoc.start ??= ho.begin(msg.handoff === 1 && msg.doc !== undefined)) : (thisDoc.given ??= given(firstFor(it.id, live.current.item.params)));
            const scopes = scopePayload();
            const collab = scopes?.scope;
            scopeSent = scopes && !scopes.teamScope ? JSON.stringify(scopes) : "";
            // Where the document stands, read once: `init` carries it (a 1-shot `init`, the SDK's `InitBundle`), so an SDK
            // that reads the bundle paints its first frame with the final values. When the SDK advertises `bundle: 1`, skip
            // the redundant separate messages below; older SDKs without `bundle: 1` still receive them.
            const bundled = msg.bundle === 1;
            const hiddenNow = live.current.hidden;
            const visibleNow = !hiddenNow && document.visibilityState === "visible";
            const connectedNow = connection.value === "online";
            const motionNow = appMotion(getMotion());
            const sidebarNow = sidebarShown.value;
            const audienceNow = audienceContext.value;
            const roomNow = roomFor(a.id);
            roomSent = roomWire(roomNow);
            const team = teamNow();
            teamSent = teamWire(team);
            liveTold = liftsUnderShield();
            const movedKeys = appKeysFor(a.id);
            const shownIn = windowLoad();
            post(reg.ctx, {
              type: "init", hostUrl: hostUrl(), token, app: { id: a.id, version: a.version }, desktop: isDesktop(), eventMux: true, liveOverlays: liveTold, remindsDue: true, ...(shownIn ? { window: shownIn } : {}),
              view: { id: view.id, instance: it.id, slot: (slotSent.current = slotFor(it.slot, slotOverride)), params: start.params, ...("resume" in start ? { resume: start.resume } : {}), ...("handoff" in start && start.handoff ? { handoff: start.handoff } : {}), ...(maybeNewTo(a) ? { newcomer: true } : {}) },
              context: reg.ctx.context ?? { workspace: "" }, ...(team ? { team } : {}), theme: resolvedTheme.value, ...materialField(), ...(movedKeys.length ? { appKeys: movedKeys } : {}), settings, ...(collab ? { collab } : {}), ...(roomNow ? { room: roomNow } : {}),
              ...initBundle({
                look: lookMessages(a.id, resolvedTheme.value), appearance: appearanceMessage(), visible: visibleNow, lifecycle: lifecycleOf(hiddenNow), motion: motionNow, off: getMotion() === "off",
                sidebarVisible: sidebarNow, audience: audienceNow, eventsConnected: connectedNow,
                // While the layout editor is open the frame gets `layoutEdit.enter` (frame/layoutEdit/frameLink.ts), not what is saved.
                layoutOverrides: framesEditing.peek() ? undefined : appliedAppOverrides(a.id),
              }),
              ...(msg.id ? { re: msg.id } : {}),
            });
            reg.ctx.bundledInit = bundled;
            markReady(reg.ctx);
            // The frame has its params: a question in them is asked once, not again each time this pane starts (state/agentHandoff.ts).
            if (thisDoc.given) handoffTaken(it.id, thisDoc.given.params);
            // More was handed over while it started: each reaches it as it would an open view.
            if (thisDoc.given) for (const params of restFor(it.id)) deliverParams(it.id, params);
            if (scopes?.teamScope) pushScope();
            if (!bundled) post(reg.ctx, { type: "events.status", connected: connectedNow });
            ho?.ready(reg.ctx);
            setPhase("ready");
            timer.finish(true);
            clearTimeout(loadTimer);
            console.debug(`[mini] frame ready ${it.id} (${a.id})`);
            // LIB-10: the first start of a new version is reported once (state/probation.ts); the host keeps it on probation.
            reportStarted(a);
            // A new document always hears where it stands, whatever the last one was told.
            visSent.current = visibleNow;
            if (!bundled) {
              post(reg.ctx, { type: "visibility", visible: visibleNow });
              post(reg.ctx, { type: "lifecycle", state: lifecycleOf(hiddenNow) });
              // A frame that loads after the setting or the layout changed still starts from the right values.
              post(reg.ctx, { type: "motion", motion: motionNow, ...(getMotion() === "off" ? { off: true } : {}) });
              post(reg.ctx, { type: "sidebar", visible: sidebarNow });
            }
            // Glide's chord (lab `labs.glide`) is forwarded by the frame only while the lab is on; nothing is sent with it off.
            // With Copy as call's ring up (frame/PastedHand.tsx) it is also asked to say an Escape or a press on its page.
            if (labGlide.peek() || pastedHandUp()) post(reg.ctx, { type: "shell.chords", glide: labGlide.peek(), ...(pastedHandUp() ? { dismiss: true } : {}) });
            // Chrome on demand (lab `labs.chromeond`): the frame tells the shell it is being typed or read in only while the lab is on.
            // Hide details when others can see (`labs.glance`) asks for the same, so writing here is not taken for being away.
            if (labChromeOnDemand.peek() || topBar.peek() === "hidden" || frameBusyWanted()) post(reg.ctx, { type: "shell.chrome", watch: true });
            // Circle it (lab `labs.circleit`): the frame forwards pen strokes, points only, only while the lab is on.
            if (labCircleIt.peek()) post(reg.ctx, { type: "ink.watch", on: true });
            // Pointer tail (lab `labs.pointertail`): the frame says where the pointer and the caret are, positions only, only while the lab is
            // on and the tail can show (not in tablet mode, not on touch), so Shift+Esc stays the app's wherever the tail is not drawn.
            if (tailWatched.peek()) post(reg.ctx, tailWatchMessage());
            // Baton (lab `labs.baton`): a Notes frame hears the switch only while the lab is on (state/baton.ts).
            postBatonTo(reg.ctx);
            if (!bundled) post(reg.ctx, { type: "audience", audience: audienceNow });
            if (a.id === DASHBOARD_APP) { postToDashboard(); postDashWrite(); void postLibraryToDashboard(); }
          } catch (e) {
            if (gone || thisDoc !== handoffDoc) break;
            const message = explain(e);
            setErr(message); setPhase("error");
            timer.finish(false);
            void sayRolledBack(app, api.started(app, false, message));
          }
          break;
        }
        case "setTitle": {
          rememberTitle(it.id, { title: msg.title, subtitle: msg.subtitle });
          // Every tab, the dock and the remote sync read the whole map: a repeated title must not replace it.
          const cur = titles.peek()[it.id];
          if (!hid && (cur?.title !== msg.title || cur?.subtitle !== msg.subtitle)) titles.value = { ...titles.peek(), [it.id]: { title: msg.title, subtitle: msg.subtitle } };
          break;
        }
        case "sidebar.shows":
          viewSaid(it.id, msg.id);
          break;
        case "shared.show":
          sharedSaid(it.id, msg.item && { ...msg.item, appId: a.id, viewId: it.viewId, bound: reg.ctx.context });
          break;
        case "shared.linkable":
          linkableSaid(it.id, msg.item && { ...msg.item, appId: a.id, context: reg.ctx.context });
          break;
        case "shared.linked": { // as `shared.ask`: a hidden view opens nothing
          const v = hid ? null : linkableOf(it.id);
          if (v) openLinkedSheet(v, msg.add);
          break;
        }
        case "shared.did": // also from a view just put aside: its save can end after that
          sharedDid(it.id, msg.words, msg.item && { ...msg.item, appId: a.id, viewId: it.viewId, bound: msg.whole && reg.ctx.context ? { ...reg.ctx.context, project: undefined } : reg.ctx.context });
          break;
        case "shared.gone": // as above: a view may be put aside while it saves
          sharedGone({ key: msg.key, appId: a.id, viewId: it.viewId, bound: reg.ctx.context }, msg.under);
          break;
        case "shared.set": // only Mini's own apps: a made app changes its records itself, and no app another's
          void import("../state/madeRecords").then((m) => m.setFor(app, reg.ctx.context, msg), () => ({ ok: false as const, why: "Mini could not do this. Try again." }))
            .then((r) => { if (!gone) post(reg.ctx, { type: "shared.set.result", re: msg.id, ...r }); });
          break;
        case "shared.look": // as above: only Mini's own apps, and what it reads is what the person may
          void import("../state/recordCards").then((m) => m.lookFor(app, reg.ctx.context, msg.items, reg.ctx)).catch(() => null)
            .then((looked) => { if (!gone) post(reg.ctx, { type: "shared.looked", re: msg.id, looked }); });
          break;
        case "shared.find":
          void import("../state/recordCards").then((m) => m.findFor(app, reg.ctx.context, msg.query, msg.limit)).catch(() => null)
            .then((found) => { if (!gone) post(reg.ctx, { type: "shared.found", re: msg.id, found }); });
          break;
        case "phone.show": // a hidden view keeps its pad: it may present while the person shows something else
          phonePadSaid(it.id, a.id, msg.pad, (press) => post(reg.ctx, { type: "phone.press", press }));
          break;
        case "words.want": wantsWords.value = true; break;
        case "token.refused": // the new token goes first, as its own message, so the app holds it when it hears the answer
          void frameToken.refused().then((ok) => { if (!gone) post(reg.ctx, { type: "token.refused.result", re: msg.id, ok }); });
          break;
        case "words.open": // a hidden view opens nothing, and no app opens the list that is not given it
          if (!hid && wantsWords.peek() && wordsFor()) openWord({ word: msg.word });
          break;
        case "shared.ask": // a hidden view opens nothing
          if (!hid) askShared(it.id, msg.act, msg.to, msg.note);
          break;
        case "shared.roles": { // the app says which of its own records; the workspace and the app are the ones this frame is
          const scope = hid ? null : scopePayload()?.scope;
          if (scope && openWhoCanDo({ scope, appId: a.id, name: a.manifest.name, key: msg.key })) post(reg.ctx, { type: "shared.rolesOpen", key: msg.key });
          break;
        }
        case "shared.open": {
          if (hid) break;
          // Opened as this app: the host checks its `shell.views` grant and that the item's app is in that workspace, picks the
          // app's first view, and says why not in words. The key is all the item's app is given.
          // One read from a link has the Portal's own ids in it and no account (`linkContext`): when that is nowhere of theirs, nothing opens.
          const named = msg.context && (linkContext(contexts.peek(), activeContext.peek(), msg.context) ?? (msg.context.account ? msg.context : null));
          if (msg.context && !named) { failToast(new Error(LINK_NOT_YOURS)); break; }
          const context = named ?? otherPaneOf(layout.peek(), it.id)?.other.context;
          void asApp((token) => api.openViewAs(token, { appId: msg.app, params: { [SHARED_PARAM]: msg.key }, ...(context ? { context } : {}) })).catch((e) => failToast(e));
          break;
        }
        case "toolbar.state":
          // The Browser names its tab here. The band keeps the rest (state/toolbar.ts), but a window of its own has no band to keep it.
          if (msg.state?.tabId !== undefined) viewSaid(it.id, msg.state.tabId);
          break;
        case "toolbar.page":
          if (!hid) pageBack(it.id, msg.op);
          break;
        case "island":
          islands.value = applyIsland(islands.value, { appId: a.id, state: msg.state, text: msg.text, progress: msg.progress });
          break;
        case "openView": {
          // `context` (checked by bridgeMsg): open it in that workspace; the store switches there first.
          // Shown from another workspace (D103): what it opens belongs to that workspace too, in this pane or one beside it.
          const other = !msg.context && msg.app !== "core" ? otherPaneOf(layout.peek(), it.id) : null;
          const routing = other ? { context: other.other.context, instance: it.id }
            : { ...(msg.context ? { context: msg.context } : {}), instance: msg.instance, newInstance: msg.newInstance, slot: msg.slot };
          // Kin: a hand-off names its sender's own entry (`kinFrom`); who the sender is comes from here, never from the app.
          const params = stampSender(stampKinSource(msg.params, a.id), a.id);
          // `undoName` (AGT-11): the shell says what opened in a pane, with Undo (`openViewUndoable`).
          // `arrive`: a pane this adds arrives with the light (state/glowOpen.ts).
          // `beside`: a view in another place in a pane beside, and the window stays (state/otherWorkspace.ts `openAppBeside`).
          const open = (asked: Parameters<typeof openView>[0]) => {
            const req = { ...asked, ...(msg.arrive ? { arrive: msg.arrive } : {}), ...(msg.beside ? { beside: true } : {}) };
            return msg.undoName ? openViewUndoable(req, msg.undoName, a.manifest.name) : openView(req);
          };
          // "Only if open" (CONTRACT § 5): new params for a view that is open, never an open or a focus change. Nothing open: nothing.
          if (msg.ifOpen) {
            const appId = msg.app ?? a.id;
            if (appId === "core" || msg.context || msg.newInstance || other) break;
            if (appId === a.id) { retargetOpenView(a.id, msg.view, params); break; }
            if (!expectQuietOpen(appId, msg.view)) break;
            void asApp((token) => api.openViewAs(token, { appId, viewId: msg.view, params, ...(msg.slot ? { slot: msg.slot } : {}) })).catch((e) => failToast(e));
            break;
          }
          if (!msg.app || msg.app === a.id) open({ appId: a.id, viewId: msg.view, params, ...routing });
          // Mini's own pages (Settings, Library, Requests …) need no grant: the person sees exactly what opened.
          else if (msg.app === "core") {
            // NTF-05: the Dashboard's Approve or Deny on a waiting request raises Mini's own approval card over the
            // Dashboard, which answers through the same path as the Requests page; the person still presses on the card.
            const inPlace = answerInPlace(a.id, msg.view, params as Record<string, unknown> | undefined, pendingRequests.peek(), Date.now());
            if (inPlace) reviewRequestId.value = inPlace;
            // A goal pressed on the Dashboard's first card whose app is not here yet: added and opened as first run does it.
            else if (startGoalFor(a.id, msg.view, params)) break;
            // The same for something the Agent can do, whose app is not here yet.
            else if (startIdeaFor(a.id, msg.view, params)) break;
            // Round two hundred and fourteen (TRUST-SPEC.md 6.11): a link to one Trust line (a step's "Allowed by your yes"
            // mark) opens the ledger's sheet over the pane whose app the line reaches, with a split pane open, not Settings.
            else if (msg.view === "settings" && !msg.context && !msg.slot && !msg.newInstance && !msg.instance && openLedgerLinkInPane(params)) break;
            // An app with no model to use (`settings {section: "models", connect}`): the sheet over it, not a trip to Settings.
            else if (msg.view === "settings" && !msg.context && openConnectModel(params)) break;
            // An app in a workspace with no folder (`settings {section: "workspaces", edit, focus: "folder"}`): asked over it too.
            else if (msg.view === "settings" && !msg.context && openFolderSetup(params)) break;
            // The rules of the team in front (`settings {section: "team-rules"}`, docs/design/team-rules.md), over the app too.
            else if (msg.view === "settings" && !msg.context && openRulesFor(params)) break;
            // The polls of a team (`settings {section: "polls", at?}`), over the app too, in the place it names.
            else if (msg.view === "settings" && openPollsFor(params, msg.context)) break;
            else open({ appId: "core", viewId: msg.view, params, ...routing, ...(otherPaneOf(layout.peek(), it.id) ? { placement: "beside" as const } : {}) });
          }
          // Another app's view: the host checks the `shell.views` grant and that the app is in the target workspace.
          else {
            const appId = msg.app;
            // The host's own `view.open` does not say how the pane arrives, so the ask waits for it here.
            const ask = (besideIn?: Context) => {
              const unasked = [msg.arrive ? expectGlowOpen(appId, msg.view) : undefined, besideIn ? expectBesideOpen(appId, msg.view, besideIn) : undefined];
              const unask = () => { for (const f of unasked) f?.(); };
              void asApp((token) => api.openViewAs(token, { appId, viewId: msg.view, params, ...routing }), unask).catch((e) => { unask(); failToast(e); });
            };
            // A window of its own never shows another place, and the main window, which opens it, does not know it was to go beside.
            if (msg.beside && isRuntimeWindow && !isHere(msg.context)) sayNoRoomBeside(() => ask());
            else ask(msg.beside ? msg.context : undefined);
          }
          break;
        }
        case "toast": {
          // Either button's press goes back to the app the same way, `toast.action` with the label pressed.
          const pressed = (action: string) => () => post(reg.ctx, { type: "command", name: "toast.action", args: { action } });
          const words = msg.copy;
          if (words) {
            toast(msg.text, { from: a.manifest.name, icon: "warn", private: true, ttl: 20_000, action: "Copy the words",
              onAction: () => void copyText(words).then((ok) => { if (ok) toast("Copied.", { icon: "copy" }); else toast("Mini could not copy that.", { icon: "warn" }); }) });
            break;
          }
          toast(msg.text, {
            from: a.manifest.name, action: msg.action, icon: msg.tone === "error" ? "warn" : undefined,
            onAction: msg.action ? pressed(msg.action) : undefined,
            ...(msg.action && msg.secondAction ? { second: { label: msg.secondAction, run: pressed(msg.secondAction) } } : {}),
          });
          break;
        }
        case "focus":
          if (!hid) focusView(it.id);
          break;
        case "closeView":
          // An app may close only its own view, the one this frame shows, and only while it is on screen (a parked frame's
          // view is not in front of the person). Like Close view (Mod+W): the layout decides what fills the space.
          if (!hid && findItem(layout.peek(), paneIdOf(it.id))) closeViewGlided(paneIdOf(it.id));
          break;
        case "events.sub":
          reg.ctx.eventSubs = new Set(msg.types);
          break;
        case "handoff.mode":
          // Only a document that got its init can change what it is judged by.
          if (handoffDoc?.start) live.current.handoff?.mode(msg.complete);
          break;
        case "handoff.done":
          // Only the document that got this init can name its handoff id; a stale or unknown id changes nothing. A failed
          // one (`ok: false`) stays uncompleted: the next document gets it again.
          if (handoffDoc?.start?.handoff === msg.handoff) live.current.handoff?.done(msg.handoff, msg.ok);
          break;
        case "requestRect": {
          rectOn = true;
          // A child refresh must not overwrite the placement between Instant
          // prepare and commit, or between two Slide ticks.
          const r = (skippedRect || staging !== null || (layered && activePageInset && macOS && activePageInset.pageId.startsWith("cef_"))) && lastRect ? lastRect : measure();
          if (r) { lastRect = r; lastCorners = corners; post(reg.ctx, { type: "rect", ...r, ...(msg.id ? { re: msg.id } : {}) }); }
          break;
        }
        case "webview.bounds": {
          const now = performance.now();
          // While 0-hop prediction is actively driving this page's bounds during a sidebar/pane/window resize,
          // ignore stale echoes from the iframe (whose internal container layout can lag 1 frame behind) so
          // the native WKWebView never flickers backwards or poisons `activePageInset.right` (white strip on expand).
          if (activePageInset && activePageInset.pageId === msg.pageId && moving(80)) {
            heldBounds = msg;
            heldTimer ??= setTimeout(applyHeldBounds, BOUNDS_SETTLE_MS);
            break;
          }
          heldBounds = null;
          // Full-width pages have no horizontal inset, even when the child
          // reports a width from a previous layout after the echo guard expires.
          // Use this pane's edges (also in split view), never the window width.
          const bounds = msg.fillWidth && lastRect ? { ...msg.bounds, x: lastRect.x, w: lastRect.w } : msg.bounds;
          // Mixed-origin echoes cannot legitimately extend beyond the pane.
          if (macOS && msg.pageId.startsWith("cef_") && layered && lastRect &&
              (bounds.x < lastRect.x - 1 || bounds.x + bounds.w > lastRect.x + lastRect.w + 1)) break;
          if (lastRect && now - lastRectAt >= 120) {
            const candidate = computePageInset(msg.pageId, bounds, lastRect);
            if (candidate.left + candidate.right < lastRect.w * 0.5 && candidate.top + candidate.bottom < lastRect.h * 0.5) {
              activePageInset = candidate;
            }
          } else if (lastRect && !activePageInset) {
            const candidate = computePageInset(msg.pageId, bounds, lastRect);
            if (candidate.left <= 4 && candidate.right <= 4 && candidate.top + candidate.bottom < lastRect.h * 0.5) {
              activePageInset = candidate;
            }
          }
          // Direct desktop IPC fast-path: skips HTTP fetch round-trip during sidebar/split transitions.
          if (isDesktop() && !hid) {
            staging = null;
            sendWebviewBounds(msg.pageId, bounds, msg.radius);
          }
          break;
        }
        case "webview.bounds.clear":
          // Hiding an unrelated background tab must not cancel the active
          // page's staged commit or return it to iframe-driven resizing.
          if (msg.pageId && msg.pageId !== (activePageInset?.pageId ?? lastPostedBounds?.id)) break;
          staging = null;
          heldBounds = null;
          activePageInset = null;
          lastPredictedAt = 0;
          lastPostedBounds = null;
          break;
        case "widgets.suggest": { // AK10: an app suggests one of its widgets; the shell decides, the person adds
          const r = suggestFromApp(a.id, msg);
          post(reg.ctx, { type: "widgets.suggest.result", re: msg.id, ...r });
          break;
        }
        case "suggestion.act": // the Dashboard's Suggested shelf; no other app may press a card
          if (a.id === DASHBOARD_APP && !hid) void actOnSuggestion(msg.card, msg.op);
          break;
        case "suggestions.watch":
          if (a.id === DASHBOARD_APP) { dashboardWatching.value = msg.visible && !hid; if (msg.visible) { postToDashboard(); postDashWrite(); void refreshSuggestions(); void postLibraryToDashboard(); } }
          break;
        case "dashwrite.clear": // Dashboard that writes itself: "Forget what it noticed"; no other app may clear it
          if (a.id === DASHBOARD_APP && !hid) clearDashOpens();
          break;
        case "widget.place": // the Dashboard's catalog: add to the sidebar, or open the Widget Gallery; no other app may
          if (a.id === DASHBOARD_APP && !hid) void placeFromDashboard(msg);
          break;
        case "occlude":
          if (msg.on && !hid) { if (!appHold) appHold = occludeApp(a.id, frameBox, appOverlay); }
          else dropHold();
          break;
        case "keepClear": // kept while hidden too: it counts again when the frame is back on screen
          setKeepClear(item.id, { rects: msg.rects, frame: iframe, box: frameBox, shown: () => !live.current.hidden });
          break;
        case "seam.crossed": // Living seams (labs): something arrived in this pane from outside; kinds only, a no-op with the lab off
          if (!hid) recordAppCrossing({ app: a.id, item: it.id }, msg);
          break;
        case "seam.lifted": // Living seams (labs): this pane copied or started a drag; a hidden frame's copy only makes the last copy unknown
          recordAppLift({ app: a.id, item: it.id }, msg, { hidden: hid });
          break;
        case "seam.changed": // Living seams (labs): what this pane lifted changed here since; marks the crossings, moves nothing
          sourceChanged(it.id, msg.source, a.manifest.name);
          break;
        case "action.did": // Recipes by doing (labs): one of this app's own actions, run in its screen; kept only while recording
          // Who sent it comes from the frame, never from the message: an app can only describe its own actions.
          if (!hid) noteAppDid(a.id, msg.action, msg.input);
          break;
        case "glass.panels":
          glass.report(msg.panels);
          break;
        case "mic.start": case "mic.devices":
          // Only a frame the person can see may ask for the microphone; the grant check happens in the bridge.
          if (hid) {
            post(reg.ctx, { type: "mic.pending", re: msg.id });
            post(reg.ctx, { type: "mic.error", re: msg.id, name: "NotAllowedError", message: "A hidden view cannot use the microphone." });
          } else void micBridge.handle(micFrameOf(reg.ctx), msg);
          break;
        case "mic.stop": case "mic.cancel":
          void micBridge.handle(micFrameOf(reg.ctx), msg);
          break;
        // Collaborative rooms (docs/design/collaborative-sdk-and-accessibility.md § 4.5).
        case "collab.scope.get": {
          const scopes = scopePayload();
          // No workspace yet: no answer, and the SDK keeps its fail-closed (read-only) fallback.
          if (scopes) { scopeSent = JSON.stringify(scopes); post(reg.ctx, { type: "collab.scope", re: msg.id, ...scopes }); }
          break;
        }
        case "collab.local": // to this app's other frames here and in the other windows; never back to the sender
          relayCollabLocal(reg.ctx, { room: msg.room, scopeKey: msg.scopeKey, payload: msg.payload });
          break;
        case "collab.mode": {
          // The override is per app: every frame of the app hears the new scope from its own `pushScope` effect.
          const changed = setAppCollabMode(a.id, msg.mode);
          if (!changed) pushScope(true); // the asker always gets an answer
          else if (reg.ctx.context?.account) announce(msg.mode === "personal" ? `${a.manifest.name}: working in your personal copy.` : `${a.manifest.name}: back to the team workspace.`, { key: `collab-mode:${a.id}` });
          break;
        }
        case "collab.who": // a hidden view opens nothing, and one that is up keeps its place (and any words typed in it)
          if (!hid && !seeSheet.peek()) { const s = scopePayload(); if (s) openWhoSees(s.teamScope ?? s.scope, { ...(msg.item ? { item: msg.item } : {}), ...(msg.ask ? { ask: true } : {}) }); }
          break;
        case "collab.away": // the same: only from a view on show
          if (!hid) { const s = scopePayload(); if (s) openGiven(s.teamScope ?? s.scope, msg); }
          break;
        case "collab.status":
          recordCollabStatus(it.id, { room: msg.room, status: msg.status, readOnly: msg.readOnly, peers: msg.peers, ...(msg.waiting ? { waiting: msg.waiting } : {}) });
          sendsTo = sendingScope(scopePayload())?.key ?? "";
          if (sendsTo) noteUnsent(a.id, sendsTo, msg);
          break;
        case "collab.keeps": // counted under a name no room can have, so an app's own never takes a room's place
          recordWaiting(it.id, `~${msg.room}`, msg.waiting);
          sendsTo = sendingScope(scopePayload())?.key ?? "";
          if (sendsTo) noteUnsent(a.id, sendsTo, { room: `~${msg.room}`, status: msg.waiting ? "offline" : "live", waiting: msg.waiting });
          break;
        case "app.error":
          // Dismissing the small "ran into a problem" note quiets later small notes only: a page left blank always says so.
          if (msg.blank || !faultQuiet.current) {
            const now = Date.now();
            const again = !!msg.blank && stoppedAgain(lastStop.current, attempt, now);
            if (msg.blank && !(lastStop.current && lastStop.current.attempt === attempt)) lastStop.current = { at: now, attempt };
            setFault((cur) => (cur?.blank ? cur : { blank: msg.blank, message: msg.message, again }));
          }
          break;
        case "unsaved":
          markUnsaved(it.id, msg.on, live.current.app.id);
          break;
        case "typing":
          setTyping(it.id, msg.on);
          break;
        case "old.unsaved":
          setOldUnsaved((cur) => (cur === "reading" ? cur : msg.reading ? "reading" : "saving"));
          break;
        case "announce": // a hidden view does not speak; a visible one at most once per 500 ms
          if (!hid) announceFromFrame(it.id, msg.text, msg.priority);
          break;
        case "contextMenu": {
          const r = ref.current?.getBoundingClientRect();
          if (hid) { if (msg.id) post(reg.ctx, { type: "commandResult", re: msg.id, output: { selected: null } }); break; }
          showAppMenu({ items: msg.items, x: (r?.left ?? 0) + (msg.x ?? 24), y: (r?.top ?? 0) + (msg.y ?? 24), answer: (selected) => { if (msg.id) post(reg.ctx, { type: "commandResult", re: msg.id, output: { selected } }); } });
          break;
        }
        case "lasso.run": { // flow BRW-21: the Browser's right-click menu ran a Lasso shortcut; only the first-party Browser, only while it shows
          const el = ref.current;
          if (a.id !== BROWSER_APP || hid || !el) break;
          void runLassoOn({
            app: a.id, appName: a.manifest.name, kind: "text", text: msg.text, url: msg.url, title: msg.title, item: it.id,
            rect: toShellRect(el.getBoundingClientRect(), { w: el.offsetWidth, h: el.offsetHeight }, msg.rect),
          }, msg.action);
          break;
        }
        case "selection": { // Lasso: only the visible, focused frame's selection counts (a hidden tab or a side pane must not raise the panel)
          const el = ref.current;
          // Patch cables (labs): a selection the person makes in this pane may cross a plugged cable; an empty or private one cancels.
          if (!hid && focused.value?.id === it.id) cableSelection({ app: a.id, item: it.id }, { text: msg.text, private: msg.private });
          if (msg.text === "" || msg.private) { clearLassoSelection(a.id); break; } // empty = cleared; a private selection is never acted on
          if (hid || !el || focused.value?.id !== it.id) break;
          // Living seams: where in the app it was selected (ids only), kept only with the lab on, for a quote across a seam.
          const place = selectionSeamPlace(msg.place);
          setLassoSelection({
            app: a.id, appName: a.manifest.name, kind: "text", text: msg.text, url: msg.url, title: msg.title, item: it.id,
            rect: toShellRect(el.getBoundingClientRect(), { w: el.offsetWidth, h: el.offsetHeight }, msg.rect),
            ...(msg.editable ? { editable: true } : {}),
            ...(place ? { place } : {}),
            ...(msg.whereFrom ? { whereFrom: true as const } : {}),
            ...(msg.addTo ? { addTo: msg.addTo } : {}),
          });
          break;
        }
      }
    };

    const reg = registerFrame({ itemId: item.id, appId: app.id, win, hostOrigin: new URL(hostUrl()).origin, context, handler });
    // `overlay.rects` is read here, not in the bridge: only this frame's window counts, and only while it is shown.
    const onOverlayRects = (ev: MessageEvent) => {
      const report = parseOverlayEvent(ev, reg.ctx.win, reg.ctx.hostOrigin);
      if (!report || live.current.hidden) return;
      appOverlay = report.rects.length > 0 && (report.modal ? liftsUnderShield() : liftsAtRest()) ? report : null;
      appHold?.set(appOverlay);
    };
    window.addEventListener("message", onOverlayRects);
    // Follow role and personal-copy changes within the context the token was issued for.
    wireCollabRelay();
    function pushScope(force = false) {
      const scopes = scopePayload();
      if (!scopes || !reg.ctx.ready) return;
      const wire = JSON.stringify(scopes);
      if (!force && wire === scopeSent) return;
      scopeSent = wire;
      post(reg.ctx, { type: "collab.scope", ...scopes });
    }
    const stopScope = effect(() => pushScope());
    // Shared items: what the team has on the item this view shows, for the app's own button.
    const stopShared = effect(() => {
      const view = sharedViews.value.get(item.id);
      if (!view) {
        // Into the personal copy, or no item: what was said about the last one no longer holds.
        if (sharedSent) post(reg.ctx, { type: "shared.info", ...NO_SHARED_INFO, key: (JSON.parse(sharedSent) as { key: string }).key });
        sharedSent = "";
        return;
      }
      const here = peopleOnItems.value.get(item.id)?.length;
      const info = { key: view.key, ...sharedInfoOf(view), ...(here ? { here } : {}) };
      const wire = JSON.stringify(info);
      if (wire === sharedSent) return;
      sharedSent = wire;
      post(reg.ctx, { type: "shared.info", ...info });
    });
    // Handed on by this person: an app made in Builder keeps who does what in its own records, and puts the name there too. It knows
    // the people of its shared records already; only the id goes, and no other app hears of it.
    const onHand = (of: { appId: string; key: string; scope: { key: string } }, to: string | null) => {
      if (of.appId === app.id && of.key.startsWith("record:") && scopePayload()?.scope.key === of.scope.key) post(reg.ctx, { type: "shared.handed", key: of.key, to });
    };
    handTaps.add(onHand);
    // The team's words, for an app that marks them where people write to each other.
    const stopWords = effect(() => {
      if (!wantsWords.value) return;
      const words = knownWords(wordsFor() ?? []), wire = JSON.stringify(words);
      if (wire === wordsSent) return;
      wordsSent = wire;
      post(reg.ctx, { type: "words", words });
    });
    // The desktop refused a lift (a window that cannot lift a page): the app's boxes stop counting and the app is told, so it
    // puts its own page away like for any other pop-up. `liftsUnderShield` reads the signal, so this runs when it flips.
    const stopLive = effect(() => {
      const on = liftsUnderShield();
      if (!reg.ctx.ready || on === liveTold) return;
      liveTold = on;
      if (!on) { appOverlay = null; appHold?.set(null); }
      post(reg.ctx, { type: "overlay.live", on });
    });
    // The organisation changed its name, colour or logo while the app is open.
    const stopTeam = effect(() => {
      const team = teamNow();
      if (!reg.ctx.ready || teamWire(team) === teamSent) return;
      teamSent = teamWire(team);
      post(reg.ctx, { type: "team", team });
    });
    // Customs (labs): the Agent hears when its window's Room changes, and `null` once it leaves one or the lab goes off.
    const stopRoom = effect(() => {
      const room = roomFor(app.id);
      if (!reg.ctx.ready || roomWire(room) === roomSent) return;
      roomSent = roomWire(room);
      post(reg.ctx, { type: "room", room });
    });
    const ro = layered ? null : new ResizeObserver(schedule);
    if (ro && ref.current) ro.observe(ref.current);
    const onResize = () => follow(250);
    const onMotion = () => follow();
    const motionEvents = ["transitionrun", "transitionend", "animationstart", "animationend"] as const;
    // In the frame layer, the layer tells the frame when it moved (it already follows layout, sidebar and motion)
    // and passes the pre-measured box + radius so we never trigger a second layout read per frame.
    // Elsewhere (pop-out window, voice island) the frame follows the window itself.
    // Rounding can reach the final pixel before the last animation tick. In that
    // case FrameLayer has no movement to report once prediction stops.
    const flushSlideRect = () => {
      if (!skippedRect || !lastRect || !rectOn) return;
      skippedRect = false;
      // Rounding can reach the endpoint before the final tick. A preview
      // still needs a commit even when none of the four edges changed.
      if (lastPostedBounds?.phase === "slide" && activePageInset?.pageId === lastPostedBounds.id) {
        sendWebviewBounds(lastPostedBounds.id, lastPostedBounds, lastPostedBounds.radius);
      }
      post(reg.ctx, { type: "rect", ...lastRect });
    };
    if (layered) window.addEventListener("mini:sidebar-settled", flushSlideRect);
    const offPlaced = layered ? onPlaced(item.id, (info) => { glass.changed(); if (rectOn) { cancelAnimationFrame(raf); pushRect(info); } }) : null;
    if (!layered) {
      window.addEventListener("resize", onResize);
      window.addEventListener("scroll", schedule, { capture: true, passive: true });
      for (const ev of motionEvents) document.addEventListener(ev, onMotion, true);
      document.addEventListener("fullscreenchange", onResize);
    }
    const onVis = () => {
      const visible = !live.current.hidden && document.visibilityState === "visible";
      // A window that goes to the background stops listening: the clip so far goes back to the app that asked.
      if (!visible) micBridge.release(micFrameOf(reg.ctx), "clip");
      // Before the handshake there is nobody to tell: `hello` answers with the state as it is then.
      if (!reg.ctx.ready || visSent.current === visible) return;
      visSent.current = visible;
      post(reg.ctx, { type: "visibility", visible });
    };
    document.addEventListener("visibilitychange", onVis);
    // Anything that moves the frame without resizing it (layout swaps, sidebar width) also re-pushes the rect.
    const stop = layered ? () => {} : effect(() => { layout.value; sidebarWidth.value; sidebarMode.value; sidebarSheet.value; dragging.value; follow(); });
    return () => {
      unregisterInstant?.();
      gone = true; frameToken.stop(); stopRenew();
      timer.finish(false); // an open still unfinished here never got ready: leave it on the record (a no-op after ready)
      clearTimeout(loadTimer); iframe.removeEventListener("load", onLoad);
      if (tabDrag.value?.sourceInstance === item.id) setTabDrag(null);
      micBridge.release(micFrameOf(reg.ctx), "drop"); // the frame is gone: nobody to give audio to
      window.removeEventListener("message", onOverlayRects);
      dropHold();
      setKeepClear(item.id, null);
      clearLassoSelection(live.current.app.id);
      releaseHold.current = null;
      if (layered) window.removeEventListener("mini:sidebar-settled", flushSlideRect);
      markUnsaved(item.id, false); setTyping(item.id, false);
      stop(); stopScope(); stopShared(); handTaps.delete(onHand); stopWords(); sharedForgot(item.id); linkableSaid(item.id, null); takesPages(item.id, null); phonePadForgot(item.id); stopLive(); stopTeam(); stopRoom(); offPlaced?.(); ro?.disconnect(); cancelAnimationFrame(raf); glass.dispose();
      forgetCollabStatus(item.id); forgetFrameAnnouncer(item.id);
      if (sendsTo) unsentClosed(app.id, sendsTo);
      if (!layered) {
        window.removeEventListener("resize", onResize); window.removeEventListener("scroll", schedule, true);
        for (const ev of motionEvents) document.removeEventListener(ev, onMotion, true);
        document.removeEventListener("fullscreenchange", onResize);
      }
      document.removeEventListener("visibilitychange", onVis);
      clearTimeout(heldTimer);
      reg.unregister();
      viewForgot(item.id);
    };
    // The parent keys the view and its binding. A retry replaces this iframe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, attempt]);

  if (!view || !src) {
    return <div class="frame-note"><Icon name="warn" size={20} /><div>{app.manifest.name} has no view called "{item.viewId}".</div></div>;
  }
  return (
    <>
      <iframe
        key={`${src}:${attempt}`} ref={ref} src={viaGrant ? initialGrantedSrc : bootSrc} data-item={item.id}
        data-native={app.manifest.capabilities?.some((c) => c.id === "host.webview") ? "1" : undefined}
        title={`${app.manifest.name}${view.title && view.title !== app.manifest.name ? ` · ${view.title}` : ""}`}
        sandbox={frameSandbox(app)} allow={frameAllow(app)} referrerpolicy="no-referrer"
      />
      {phase === "loading" && !hidden && (layered
        ? !loaded && <BootNote key={attempt} app={app} onRetry={() => setAttempt((n) => n + 1)} />
        : <div class="frame-note" style={{ pointerEvents: "none", background: "transparent" }} aria-hidden="true" />)}
      {phase === "loading" && layered && !hidden && silent && (
        <div class="mini-toast frame-fault" role="status">
          <span class="ti"><Icon name="warn" size={15} /></span>
          <span class="tt">{slowWords(app.manifest.name)}</span>
          <span class="ta"><Button size="sm" icon="refresh" onClick={() => setAttempt((n) => n + 1)}>Try again</Button></span>
          <button type="button" class="ib tx" aria-label="Dismiss" title="Dismiss" onClick={() => setSilent(false)}><Icon name="x" size={13} /></button>
        </div>
      )}
      {phase === "ready" && oldUnsaved && !fault?.blank && (
        <FrameSays class="mini-toast frame-fault" role="alert">
          <span class="ti"><Icon name="warn" size={15} /></span>
          {oldUnsaved === "saving"
            ? <span class="tt">Your latest change in {app.manifest.name} may not be saved<span class="ts">Keep it open, copy what you need, then make the change again.</span></span>
            : <span class="tt">{app.manifest.name} couldn't open what you saved<span class="ts">Reload it before you add anything. What you add now isn't kept.</span></span>}
          {oldUnsaved === "reading" && <span class="ta"><Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Reload</Button></span>}
          <button type="button" class="ib tx" aria-label="Dismiss" title="Dismiss" onClick={() => setOldUnsaved(null)}><Icon name="x" size={13} /></button>
        </FrameSays>
      )}
      {phase === "ready" && !hidden && !fault && !oldUnsaved && <FrameUpdate id={item.id} app={app} />}
      {phase === "ready" && fault && !fault.blank && !faultQuiet.current && !oldUnsaved && (
        <FrameSays class="mini-toast frame-fault" role="status">
          <span class="ti"><Icon name="warn" size={15} /></span>
          {labPremended.value
            ? <span class="tt" title={fault.message || undefined}><span class="tl">{faultNote(app.manifest.name).head}</span><span class="ts">{faultNote(app.manifest.name).line}</span></span>
            : <span class="tt" title={fault.message || undefined}><span class="tl">{app.manifest.name} ran into a problem</span><span class="ts">Reload if something looks wrong.</span></span>}
          <span class="ta"><Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Reload</Button></span>
          <button type="button" class="ib tx" aria-label="Dismiss" title="Dismiss" onClick={() => { faultQuiet.current = true; setFault(null); }}><Icon name="x" size={13} /></button>
        </FrameSays>
      )}
      {phase === "ready" && fault?.blank && labPremended.value && (() => {
        // Pre-mended (STA-11 after start): the three-part card. The one fix is Reload, which only reloads this frame; the
        // app's own message is its text, not Mini's, so it waits behind Details.
        const w = stoppedCard(app.manifest.name, { again: fault.again, message: fault.message, version: app.version });
        return (
          <FrameSays class="frame-note frame-note-card" data-testid="frame-stopped">
            <div class="mini-error-state" style={{ display: "flex", justifyContent: "center", padding: "var(--sp-6) var(--sp-4)" }}>
              <div style={{ width: "100%", maxWidth: 520 }}>
                <ErrorCard title={w.title} happened={w.happened} safe={w.safe} todo={w.todo} details={w.details}
                  action={{ label: "Reload", icon: "refresh", onClick: () => setAttempt((n) => n + 1) }}
                  attrs={{ "data-stopped": fault.again ? "again" : "once" }} />
              </div>
            </div>
          </FrameSays>
        );
      })()}
      {phase === "ready" && fault?.blank && !labPremended.value && (
        <FrameSays class="frame-note">
          <StatePanel kind="error" title={`${app.manifest.name} stopped working`} message={fault.message || "Its page ran into a problem and has nothing left to show."} action={{ label: "Reload", onClick: () => setAttempt((n) => n + 1) }} />
        </FrameSays>
      )}
      {phase === "error" && labPremended.value && (
        // Pre-mended (STA-11): the three-part card. The frame never got its token or its init, so the app had no way to
        // reach Mini and could not change anything; the other frames are separate documents and keep running.
        <FrameSays class="frame-note frame-note-card" data-testid="frame-error">
          <ErrorState
            title={`${app.manifest.name} could not start`}
            error={err || "It stopped before it was ready."}
            safe={`Your other apps keep running. ${app.manifest.name} never connected to Mini, so it changed nothing.`}
            onRetry={() => setAttempt((n) => n + 1)}
            autoRetry={false}
          />
        </FrameSays>
      )}
      {phase === "error" && !labPremended.value && (
        // The kit's error state, as on every page: the same icon tile, title, reason and retry in every theme.
        <FrameSays class="frame-note" role="alert">
          <StatePanel kind="error" title={`${app.manifest.name} could not start`} message={err} action={{ label: "Try again", onClick: () => setAttempt((n) => n + 1) }} />
        </FrameSays>
      )}
    </>
  );
}

/** An app that is still not up after this long says so in words, with a way to start it again. */
const SLOW_BOOT_MS = 6000;
/** A page that loaded and never said a word to Mini gets the same words this long after its placeholder went. */
const SILENT_MS = 2500;
const slowWords = (name: string) =>
  connection.value === "online" && !hostQuiet.value ? `${name} is taking longer than usual to open.` : `Mini is not answering. ${name} opens once it does.`;

/** While a frame boots: the ground at once, then the app's icon and a spinner (frame/layer/layer.css). Both fade off the
 *  app's first picture (kit exit.ts), each from as much of it as had come in, so a quick start shows no icon at all. */
function BootNote({ app, onRetry }: { app: ShellApp; onRetry: () => void }) {
  const layers = useIconLayers(app);
  const ground = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLDivElement>(null);
  useExit(ground);
  useExit(mark);
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), SLOW_BOOT_MS); return () => clearTimeout(t); }, []);
  const name = app.manifest.name;
  const words = slow ? slowWords(name) : "";
  return (
    <>
      <div ref={ground} class="fl-boot" role="status" aria-label={slow ? undefined : `Opening ${name}`}>{slow && <span class="sr-only">{words}</span>}</div>
      <div ref={mark} class="fl-boot-mark" aria-hidden={slow ? undefined : "true"}>
        <AppIcon src={api.iconUrl(app.id)} size={28} fallback="box" layers={layers} play="open" />
        <Spinner size={14} color="var(--muted)" />
        {slow && (
          <div class="fl-boot-slow">
            <span aria-hidden="true">{words}</span>
            <Button size="sm" icon="refresh" onClick={onRetry}>Try again</Button>
          </div>
        )}
      </div>
    </>
  );
}

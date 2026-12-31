import { eventTaps } from "./eventTaps";
import { blockedHostNotice } from "./hostCompatibility";
// The shell store: Preact signals + actions. Pure logic lives in layout.ts / island.ts / rank.ts / schema.ts.
import { batch, computed, effect, signal, type ReadonlySignal } from "@preact/signals";
import { connection } from "./connection";
import { opens, watchHostQuiet } from "./hostQuiet";
import { noteFrameAsk } from "./frameTiming";
import { labKind, labPhoneShell, labPremended, labTabletRooms, labTide, labTideLine } from "./labSignals";
import { TABLET_COLS, tabletModeFor } from "./tabletRooms";
import { phoneModeFor } from "./phoneShell";
import { denialTarget, denialWords, readDenial } from "../pages/common/denial";
import { fixAction, kindFailure, kindLine, setKindFixRunner, type KindFixRunner } from "../pages/common/kindFailures";
import { quietHeldRequests } from "./quietSignals";
import { focusHeldRequests, unionHeld } from "./focusDimSignals";
import { goalsHere, type ApprovalRequest, type Context, type ContextsTree, type Layout, type MiniEvent, type Slot } from "@mini/types";
import { bundledApps, loadBundledApps } from "./bundledApps";
import { UNDO_WINDOW_MS, getMotion, onMotion, setMotion, type MotionPref } from "@mini/kit";
import { readAbout } from "@mini/types/reminderAbout";
import { HOUR_MS, NOTICE_MS, REMINDER_MOVE, REMINDER_SET, againInput, missedOf, remindedOf } from "./reminderTimersModel";
import { namesFromApps } from "./actionNames";
import { noteWentOff, putOffHere } from "./reminderWent";
import { api, bootstrap, explain, HostError, hostUrl, invalidateAppSettingsCache, invalidateCoreSettingsCache, isSelfAppSettingsEcho, isSelfCoreSettingsEcho, renewSession, req, shellToken, type BootstrapPayload, type HostStatus, type SessionInfo, type ShellApp } from "../api/client";
import { broadcast, broadcastEventsStatus, callFrame, forwardHostBinary, forwardHostEvent, frameById, post, shellTopics, tapFrameMessages, type FrameCtx } from "../frame/bridge";
import { createEventClient, eventsUrl } from "./events";
import { renewFrameTokens } from "./frameTokens";
import { mini } from "./mini";
import { REGION_KEY, settleRegion } from "./region";
import { recordOpen } from "./usage";
import { noteAppIcons } from "./iconFresh";
import { applyIsland, pickIsland, pruneIsland, requestEntry, sortEntries, sweepIsland, type IslandEntry, type IslandMap } from "./island";
import {
  CORE, absorb, closeSlot, closeView as lClose, columnSlots, columns, dockOf, emptyLayout, findItem, fromLayout, maxPanesFor, moveView, newId, openView as lOpen, prune, release, setMode as lSetMode, sidePanelOf, toLayout,
  applyPreset, insertView, setDockHeight, setDockSpan, swapColumns, weights, type Preset,
  type MoveTarget, type Mode, type ShellLayout, type ViewItem,
} from "./layout";
import { canUndoLayout, emptyHistory, hiddenAfterRestore, popLayout, pushLayout, restoreDefaultLayout, sameLayout, type LayoutHistory } from "./layoutHistory";
import { takeLayoutUndo } from "./layoutUndoFirst";
import { pageIcon, pageTitle } from "./pages";
import { canProbeWebPop, closeThisWindow, desktopRuntimeId, desktopWindowId, discoverPopWindows, findPopInstance, forgetDesktopPop, isDesktop, isPrimary, openNativeWindow, paramsFit, parseWindowMode, popFrameId, popUrl, probeWebPop, registerWebPop, requestWindows, runtimeUrl, setWebPopRefusalHandler, shouldAnswerUi, showMainWindow, windowsMeta, windowsSupported, type WindowMode } from "./popWindows";
import { postDesktop } from "./occlusion";
import { unsavedQuestion, unsavedStays, unsavedViews, type EndKind } from "./unsaved";
import { postWindowOp } from "./windowOps";
import { protection, showsLock } from "./lock";
import { tabDrag, setTabDrag } from "./tabDrag";
export { tabDrag, setTabDrag } from "./tabDrag";
import { outsideTabDrop, tabDropRequest } from "./tabDrop";
import { MAX_TRANSFER_VIEWS, absorbHandoff, createRuntime, newRuntimeId, releaseHandoff, toTransfer, transferFits, type AbsorbEdge, type RuntimeSession, type ViewTransfer } from "./runtime";
import { setBandDock } from "./bandDock";
import { dropRuntimeLayout, loadRuntimeLayout, saveRuntimeLayout, sweepRuntimes } from "./runtimeStore";
import { runtimeBus, selfWindowId, type AbsorbMsg, type RuntimePeer, type SendResult } from "./runtimeBus";
import { magneticAttach, setPeerTitles } from "./magnet";
import { viewParamsCommand } from "./viewParams";
import { PopHandoff, reloadedNavigation, sessionHandoffStore, urlPopParams, type FrameHandoff } from "./popHandoff";
import { appMotion, createMotionSync } from "./motion";
import { crossfade } from "./crossfade";
import { syncAppearance } from "./appearance";
import { isHandoff, restingParams, withoutHandoff } from "./agentHandoff";
import { hasHad, waitFor } from "./handoffQueue";
import { applyThemePack, packNarrowRule, setInstalledPacks, themePackPref } from "./themePack";
import { drawnPack } from "./packStrength";
import { agentPanelStep, agentPanelView, agentShown, sidebarViewOf } from "./agentPanel";
import { narrowHides } from "./packLayout";
import { startAppLookBridge } from "./appLooks";
import { CLAIM_GRACE_MS, ReviewTracker, type PendingReview } from "./installReviews";
import { BROWSER_APP_ID, DASHBOARD_START, startTarget } from "./startPage";
import { BOOK_KEY, parseBook, welcomeWaits } from "./newHere";
import { sidebarTintFromSettings, type SidebarTint } from "./sidebarTint";
import { layoutMode } from "./layoutModeModel";
import { goneLine, goneQuestion, placeGone, wordsThere } from "./leftPlace";
import { isTeamFrameReader } from "./teamFrameRoute";
import { resolveContext, sameContext } from "./contextSwitch";
import { innerIdOf, isOtherItem, otherPaneOf, paneIdOf } from "./otherWorkspaceModel";
import { DISCARD_GRACE_MS, frameIdentities, frameIdentity, setFrameReuseCheck } from "./frameLru";
import { hydrateSidebarPrefs, seedSidebar } from "./sidebar";
import { firstRunAgent, firstRunChoices, firstRunForced, isTrueFirstRun, resumeSummary, type ResumeInfo } from "./resumeModel";
import { noteRestore } from "./restoreFocus";
import { takeBesideAsk } from "./besideOpen";
import { noteGlowPane, takeGlowAsk } from "./glowOpen";
import { setToolsOpen, toolsOpen } from "./toolsPanel";
import { glassSnapshot, materialField, syncGlassPrefs } from "./glass";
import { parseOpenContext } from "./bridgeMsg";
import { PREVIEW } from "./packPreview";
import { startSwitchTimer } from "./switchTiming";
import { setAppLookup } from "./askWords";
import { readAnew } from "./sameRead";

// ------------------------------------------------------------------ small persistence helpers
const ls = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v === null ? d : (JSON.parse(v) as T); } catch { return d; } },
  // A pack preview (state/packPreview.ts) shares the person's origin, so it never writes what they chose.
  set(k: string, v: unknown) { if (PREVIEW) return; try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};

// ------------------------------------------------------------------ core signals
export const boot = signal<{ state: "loading" | "ready" | "error"; error?: string }>({ state: "loading" });
export const status = signal<Awaited<ReturnType<typeof api.status>> | null>(null);
/** Non-null when this shell is running inside a Mini Relay browser session (`GET /api/v1/status` -> `relaySession`). */
export const relaySessionId = computed<string | null>(() => {
  const sid = status.value?.relaySession;
  return typeof sid === "string" && sid.length > 0 ? sid : null;
});
/** Whether this Mini Relay session automatically opens/switches apps when the host machine changes apps (off by default). */
export const relayFollowHostApps = signal<boolean>(false);
export function setRelayFollowHostApps(sid: string, enabled: boolean) {
  relayFollowHostApps.value = enabled;
  ls.set(`mini.relay.follow.${deviceScope(sid)}`, enabled);
}
/**
 * The key the device-local layout and follow-host-apps choice live under. A remote-environment window is a shell over a
 * Relay session that changes on every launch, so it uses the stable environment id; a browser over Relay keeps the session id.
 */
function deviceScope(sid: string): string {
  const env = mini()?.environment;
  return env?.kind === "remote" && /^[A-Za-z0-9_-]+$/.test(env.id) ? env.id : sid;
}
/** The device-local scope of this window's layout (null when it is not over Relay: the host keeps the layout then). */
const layoutScope = (): string | null => {
  const sid = relaySessionId.value;
  return sid ? deviceScope(sid) : null;
};
const relayLayoutKey = (sid: string, ws: string) => `mini.relay.layout.${sid}.${ws}`;
export const contexts = signal<ContextsTree | null>(null);
/** Installed apps in the active context, with slim manifests (`api.app(id)` has the full one). */
export const apps = signal<ShellApp[]>([]);
/** Status of the existing inventory refresh, separate from the last list of apps and the Portal catalogue. */
export const appInventoryRefresh = signal<{ context: Context | undefined; kind: "checking" | "unavailable" }>();
export const layout = signal<ShellLayout>(emptyLayout());
export const focusedId = signal<string | null>(null);
export const titles = signal<Record<string, { title: string; subtitle?: string }>>({});
export const pendingRequests = signal<ApprovalRequest[]>([]);
export const dismissedRequests = signal<ReadonlySet<string>>(new Set());
export const islands = signal<IslandMap>({});
export { connection };
export const catalogVersion = signal(0);
/** Bumped on every `activity.appended` event, so pages can refresh live. */
export const activityTick = signal(0);
export const badges = signal<Record<string, number>>({});
/**
 * Bumped by host events that Settings pages watch to refresh when something changes behind their back (the CLI, another
 * window, an agent): `models.changed`, `rules.changed`, `mcp.changed`, `vault.status` (CONTRACT § 7). A page reloads on its
 * tick the way Activity does on `activityTick`.
 */
export const modelsTick = signal(0);
export const rulesTick = signal(0);
export const mcpTick = signal(0);
export const vaultTick = signal(0);
/** The vault's lock state from the last `vault.status` event (null until one arrives). */
export const vaultLocked = signal<boolean | null>(null);
/** Bumped by `schedule.fired` and `schedule.paused`: views that show schedules and their next runs reload. */
export const scheduleTick = signal(0);
/** Bumped by `running.changed` and `service.exited`: what runs in the background changed (Settings › Running). */
export const runningTick = signal(0);
/** The motion preference applied in this window ("system" follows the OS). Settings › General shows it live (PL-20). */
export const motionPref = signal<MotionPref>(getMotion());
/** Install reviews that came from outside this window (`mini app install` in a terminal) and are waiting for an answer. */
export const incomingReviews = signal<PendingReview[]>([]);
/** The incoming review whose dialog is open. */
export const incomingReviewId = signal<string | null>(null);
/** Running sessions (terminals) of the apps in the active context, for the sidebar (CR F4). */
export const sessions = signal<SessionInfo[]>([]);
export const route = signal("");
export const hiddenFrames = signal<{ id: string; appId: string; viewId: string }[]>([]);
export const recents = signal<{ appId: string; viewId: string; params?: unknown }[]>([]);
export const onboarded = signal<boolean>(ls.get("mini.onboarded", false));
/** Which shell this is (magnetic-layout-and-runtimes.md § 2.2): the main window, or a runtime window (`?pop=`, `?runtime=`). */
export const windowMode: WindowMode = parseWindowMode(location.search);
/** A runtime window: its own panes, no sidebar, its layout kept on this device. */
export const isRuntimeWindow = windowMode.kind === "runtime";
/** Fledge (Labs): a runtime window that holds one app as an app of its own, in a satellite process (frame/Standalone.tsx). */
export const isStandaloneWindow = windowMode.kind === "runtime" && windowMode.standalone === true;
/** Standalone global floating command palette window (`?palette=1`). */
export const isPaletteWindow = windowMode.kind === "palette";
/** Standalone menu bar extra popover window (`?menubar=1`). */
export const isMenubarWindow = windowMode.kind === "menubar";
/** The notch island window (`?island=1`, macOS). */
export const isIslandWindow = windowMode.kind === "island";
/** A live card in a window of its own (`?livecard=1`, Labs). */
export const isLiveCardWindow = windowMode.kind === "livecard";
export const isAuxiliaryWindow = isPaletteWindow || isMenubarWindow || isIslandWindow || isLiveCardWindow;
/** The view a runtime window was opened with. Kept for callers that still ask "is this a pop-out". */
export const popMode = windowMode.kind === "runtime" ? (windowMode.seed ?? null) : null;
/** This window's runtime: the views here share it (workspace, handoff). A torn-off view starts a new one. */
export const runtime = signal<RuntimeSession>(createRuntime(selfWindowId(), "", { id: desktopRuntimeId() ?? (windowMode.kind === "runtime" ? windowMode.runtimeId : undefined) }));

// ------------------------------------------------------------------ UI signals
export const paletteOpen = signal(false);
export const paletteSeed = signal("");
/** The row the palette opens at, by its id (`launch:<app>/<command>`, `own:<id>` …), when `launcher.open` named one. Gone once it closes. */
export const paletteRow = signal<string | null>(null);
/** The row the palette presses, as Return would, once it lists it (`pressLauncherRow`). Taken once; gone when the palette closes. */
export const palettePress = signal<string | null>(null);
/** A list an app or an agent sent for the person to pick from (`launcher.show`), until the palette has taken it (frame/picker/shown.ts). */
export const paletteList = signal<MiniEvent | null>(null);
paletteOpen.subscribe((open) => { if (!open) { paletteRow.value = null; palettePress.value = null; paletteList.value = null; } });
/** Open the launcher and press one of its rows: what a key bound to `row:<id>` does (state/shortcuts.ts). It asks what that row asks. */
export function pressLauncherRow(row: string): void {
  batch(() => { openWorkspaceSearch(""); paletteRow.value = row; palettePress.value = row; });
}
/**
 * Open workspace search: the palette's "All" scope, which searches the open Browser tabs, the files open in the Editor and
 * the agent's chats of the workspace in front (state/crossSearch.ts). `query` fills the field (a palette that is already
 * open takes it too). For keyboard commands and anything else that wants the same search the visible UI uses.
 */
export function openWorkspaceSearch(query = "", scoped = false): void {
  paletteSeed.value = query;
  paletteScoped.value = scoped;
  paletteOpen.value = true;
}
/**
 * The palette is "Search this workspace" (SRC-20): only the workspace's own things, grouped under each app's name, with a
 * "Scoped to <workspace>" label and a way to widen to everything. Set by `openWorkspaceSearch(q, true)`; the palette
 * clears it when it closes, when the person widens, or when they pick another scope.
 */
export const paletteScoped = signal(false);
export const shortcutsOpen = signal(false);
export const islandOpen = signal(false);
export const reviewRequestId = signal<string | null>(null);
export const moveDialogFor = signal<string | null>(null);
export const newWorkspaceOpen = signal(false);
export const dragging = signal<string | null>(null);
export const sidebarSheet = signal(false);
export const sidebarCollapsed = signal<boolean>(ls.get("mini.sidebarCollapsed", false));
export const sidebarHidden = signal<boolean>(ls.get("mini.sidebarHidden", false));
export const hideSidebarOnCollapse = signal(ls.get<boolean>("mini.hideSidebarOnCollapse", true) !== false);
/** Too narrow for the whole sidebar, the window keeps the icons beside the page all the same: the person chose so (state/bars.ts). */
export const narrowRail = signal(false);
export type SidebarToggleStyle = "instant" | "overlay" | "slide";
const VALID_TOGGLE_STYLES = new Set<SidebarToggleStyle>(["instant", "overlay", "slide"]);
const savedToggleStyle = ls.get<string>("mini.sidebarToggleStyle", "overlay") as SidebarToggleStyle;
export const sidebarToggleStyle = signal<SidebarToggleStyle>(VALID_TOGGLE_STYLES.has(savedToggleStyle) ? savedToggleStyle : "overlay");

/** Keep the preferred collapse behavior separate from the current position, including a manual drag to hide. */
export function setSidebarCollapsed(collapsed: boolean) {
  batch(() => {
    sidebarSheet.value = false;
    sidebarHidden.value = collapsed && hideSidebarOnCollapse.peek();
    sidebarCollapsed.value = collapsed && !hideSidebarOnCollapse.peek();
  });
}

export const sidebarHoverReveal = signal<boolean>(ls.get("mini.sidebarHoverReveal", true));
/**
 * Settings › Appearance › Top bar (SET-09): which of the band's own entries show, kept on this device like the sidebar's
 * choices. The Search entry is new to the band, so it starts off (the sidebar already has the search pill); the Relay chip
 * and the Voice button start as they always were, on. Hidden, each stays reachable: ⌘K, Controls › Mini Relay, the talk shortcut.
 */
export const topbarSearchEntry = signal<boolean>(ls.get("mini.topbar.search", false));
export const topbarRelayChip = signal<boolean>(ls.get("mini.topbar.relay", true));
export const topbarVoiceButton = signal<boolean>(ls.get("mini.topbar.voice", true));
// Earlier builds wrote mini.resumeStrip=true on every first launch, even without a user choice.
const resumePreference = "mini.resumeStrip.optIn";
export const resumeStripEnabled = signal(ls.get<boolean>(resumePreference, false) === true);
/** What came back at launch, when a previous session was restored; null otherwise. The strip reads it. */
export const resumeInfo = signal<ResumeInfo | null>(null);
/** True on the very first run (nothing saved, nothing opened before): the Browser / Editor / Agent choice shows instead of an app. */
export const firstRunChoice = signal(false);
/** The first run opened the Agent itself: the frame moves keyboard focus into it once, then clears this. */
export const firstRunFocusAgent = signal(false);
/** What that choice offers: whichever of Browser, Editor and Agent can be opened here. */
export const firstRunOffer = computed(() => firstRunChoices(launchable.value.map((a) => ({ id: a.id, name: a.manifest.name }))));
/** What there is to do here ("Plan my week"): the goals whose apps are installed or come with Mini. The choice offers these before app names. */
export const firstRunGoals = computed(() => {
  const goals = firstRunChoice.value ? goalsHere(launchable.value.map((a) => a.id), bundledApps.value.keys()) : [];
  // Asking the Agent is one choice among goals. With no other goal to start, the apps themselves say more.
  return goals.some((g) => g.id !== "ask") ? goals : [];
});
/** The choice is on screen: asked for, nothing open yet, and something to offer. It stands in for the empty pane, which steps aside. */
export const firstRunShown = computed(() => firstRunChoice.value && layout.value.items.length === 0 && (firstRunGoals.value.length > 0 || firstRunOffer.value.length > 0));
/** The sidebar's width when the person has not dragged it (the design's 252 px; releases before 0.2 stored 238). */
export const SIDEBAR_WIDTH_DEFAULT = 274;
const storedSidebarWidth = ls.get<number>("mini.sidebarWidth", SIDEBAR_WIDTH_DEFAULT);
export const sidebarWidth = signal<number>(Math.max(200, Math.min(320, (storedSidebarWidth === 238 || storedSidebarWidth === 252) && !ls.get("mini.sidebarWidthExplicit", false) ? SIDEBAR_WIDTH_DEFAULT : storedSidebarWidth)));
export const sidebarResizing = signal(false);
export const winW = signal(window.innerWidth);
export const winH = signal(window.innerHeight);
export const confirmDlg = signal<{ title: string; body: string; /** Shown under the body as a list, one line each (Quit's running work). */ list?: readonly string[]; confirm: string; danger?: boolean; run: () => void | Promise<void>; /** Called when the person cancels or closes the dialog. */ cancel?: () => void } | null>(null);

export type SidebarMode = "full" | "rail" | "hidden";
/** The shell at phone widths (labs.phoneshell, state/phoneShell.ts): the lab is on and the window is narrower than a phone.
 *  One pane at a time, Rooms and the sidebar as sheets, the commands fan. Never on with the lab off. */
export const phoneMode = computed(() => phoneModeFor({ on: labPhoneShell.value, width: winW.value }));
/** A single-surface `layout.mode` (X8) tucks the sidebar away like a narrow window does: ⌘\ still opens it as a sheet. */
export const sidebarMode = computed<SidebarMode>(() => {
  if (layoutMode.value !== "shell" || phoneMode.value || narrowHides(winW.value, packNarrowRule.value) || sidebarHidden.value) return "hidden";
  if (winW.value < 1100) return hideSidebarOnCollapse.value && !narrowRail.value ? "hidden" : "rail";
  return sidebarCollapsed.value ? "rail" : "full";
});
/** The window has room for the sidebar beside the page: the ordinary shell, and wide enough that it would not fold on its own. */
export const sidebarCanDock = computed(() => layoutMode.value === "shell" && !phoneMode.value && winW.value >= 1100);
/** Keep the sidebar beside the page again, from wherever it is: hidden, folded, or floating over the page. */
export function dockSidebar() {
  batch(() => {
    sidebarHidden.value = false;
    sidebarCollapsed.value = false;
    sidebarSheet.value = false;
  });
}
/** Is the sidebar's list on screen: full width, or opened as a sheet in a narrow window (not the icon rail). Apps hear it as `sidebar {visible}` (CONTRACT § 5). */
export const sidebarShown = computed(() => sidebarMode.value === "full" || sidebarSheet.value);
/** The main pointer is a finger (`(pointer: coarse)`). Followed as a convertible switches by state/tabletRoomsStore.ts. */
export const coarsePointer = signal(typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches);
/** Rooms on a tablet (labs.tabletrooms, state/tabletRooms.ts): the window is tablet-sized or touch-first, and the lab is on. */
export const tabletMode = computed(() => tabletModeFor({ on: labTabletRooms.value, width: winW.value, coarse: coarsePointer.value }));
/**
 * Columns a split may hold here. In the tablet mode a split holds three: two side by side and the slide-over (Panes.tsx).
 * At phone widths (labs.phoneshell) a split holds three too, shown one at a time, so entering a room keeps all its panes
 * to step through rather than folding it to the one a phone-wide window would otherwise hold.
 */
export const maxPanes = computed(() => (tabletMode.value || phoneMode.value ? TABLET_COLS : maxPanesFor(winW.value)));

// ------------------------------------------------------------------ theme
export type ThemePref = "light" | "dark" | "system";
export const themePref = signal<ThemePref>(ls.get<ThemePref>("mini.theme", "system"));
const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
const systemDark = signal(!!mq?.matches);
mq?.addEventListener?.("change", (e) => { systemDark.value = e.matches; });
/** The system's own mode now: what "System" shows. */
export const systemTheme = (): "light" | "dark" => (systemDark.peek() ? "dark" : "light");
export const resolvedTheme = computed<"light" | "dark">(() => (themePref.value === "system" ? (systemDark.value ? "dark" : "light") : themePref.value));
/**
 * The appearance the desktop window is told (`{type:"window", op:"appearance"}`). On Linux "System" is sent as such: the
 * host then follows the desktop's own light/dark preference, and WebKitGTK's `prefers-color-scheme` follows the GTK
 * setting the host writes, so sending the resolved mode would pin the window to it and "System" could never change again.
 */
export const desktopAppearance = computed<ThemePref>(() =>
  themePref.value === "system" && (window as Window & { __MINI__?: { platform?: string } }).__MINI__?.platform === "linux" ? "system" : resolvedTheme.value);

// A window kept ready beside the main one (the menu bar panel, the floating command bar) hears a new choice too: it read the theme
// once, as it loaded, and stayed light over a dark Mini.
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key !== "mini.theme" || !e.newValue) return;
    try { const t: unknown = JSON.parse(e.newValue); if (t === "light" || t === "dark" || t === "system") themePref.value = t; } catch { /* not ours */ }
  });
}

export function setTheme(pref: ThemePref) {
  crossfade(() => { themePref.value = pref; }); // light to dark is a fade of the whole window, not a flash (state/crossfade.ts)
  ls.set("mini.theme", pref);
  void (async () => {
    try {
      const cur = (await api.coreSettings().catch(() => ({}))) ?? {};
      const a = (cur as any).appearance;
      await api.saveCoreSettings(a && typeof a === "object" ? { appearance: { ...a, theme: pref } } : { appearance: pref });
    } catch (e) { failToast(e); }
  })();
}
export const sidebarTint = signal<SidebarTint>("clear");
let tintSaves = Promise.resolve();
let tintPending = 0;
let tintGeneration = 0;
let tintRead = 0;
export function setSidebarTint(tint: SidebarTint) {
  sidebarTint.value = tint;
  tintGeneration++;
  tintPending++;
  tintSaves = tintSaves.then(async () => {
    try { await api.saveCoreSettings({ "appearance.sidebarTint": tint }); }
    catch (e) { failToast(e); }
    finally {
      tintPending--;
      if (!tintPending) void refreshSidebarTint();
    }
  });
}
async function refreshSidebarTint() {
  const generation = tintGeneration;
  const read = ++tintRead;
  const settings = await api.coreSettings().catch(() => null);
  syncSidebarTint(settings, generation, read);
}
function syncSidebarTint(settings: Record<string, unknown> | null | undefined, generation: number, read: number) {
  if (settings && !tintPending && generation === tintGeneration && read === tintRead) sidebarTint.value = sidebarTintFromSettings(settings);
}
export const sidebarTransparency = signal<number | null>(null);
let transparencyPending = false, transparencyGeneration = 0, transparencyRead = 0;
let transparencyNext: number | null = null;
export function setSidebarTransparency(value: number) {
  if (!Number.isFinite(value)) return;
  const next = Math.max(0, Math.min(100, Math.round(value)));
  sidebarTransparency.value = next;
  transparencyGeneration++;
  transparencyNext = next;
  if (transparencyPending) return;
  transparencyPending = true;
  void (async () => {
    // ponytail: keep only the latest unsent value while a write is in flight.
    while (transparencyNext !== null) {
      const value = transparencyNext;
      transparencyNext = null;
      try { await api.saveCoreSettings({ "appearance.sidebarTransparency": value }); }
      catch (e) { failToast(e); }
    }
    transparencyPending = false;
    void refreshSidebarTransparency();
  })();
}
function transparencySnapshot() { return [transparencyGeneration, ++transparencyRead] as const; }
async function refreshSidebarTransparency() {
  const snapshot = transparencySnapshot();
  const settings = await api.coreSettings().catch(() => null);
  syncSidebarTransparency(settings, snapshot);
}
function syncSidebarTransparency(settings: Record<string, unknown> | null | undefined, [generation, read]: readonly [number, number]) {
  if (!settings || transparencyPending || generation !== transparencyGeneration || read !== transparencyRead) return;
  const value = settings["appearance.sidebarTransparency"];
  sidebarTransparency.value = typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
}
/** Dotted core-setting lookup that accepts flat ("general.startPage") or nested ({general:{startPage}}) objects. */
export function readSetting<T>(s: Record<string, unknown> | null | undefined, key: string, fallback: T): T {
  if (!s) return fallback;
  if (key in s) return s[key] as T;
  let cur: any = s;
  for (const p of key.split(".")) { if (!cur || typeof cur !== "object" || !(p in cur)) return fallback; cur = cur[p]; }
  return (cur ?? fallback) as T;
}
function themeFromSettings(s: Record<string, unknown> | null | undefined): ThemePref | null {
  const a: any = s?.appearance ?? s?.theme;
  const v = typeof a === "string" ? a : a?.theme;
  return v === "light" || v === "dark" || v === "system" ? v : null;
}

// ------------------------------------------------------------------ derived
export const appById = computed(() => new Map(apps.value.map((a) => [a.id, a])));
setAppLookup((id) => appById.value.get(id));
namesFromApps(() => appById.value.values());
const APP_ORDER = ["browser", "agent", "terminal", "editor", "voice", "notes", "portal"];
export const launchable = computed(() =>
  apps.value
    .filter((a) => a.enabled && a.manifest.views?.some(v => !isTeamFrameReader(a.id, v.id)) && a.manifest.entry?.ui)
    .sort((a, b) => {
      const ia = APP_ORDER.indexOf(a.id.split(".").pop()!), ib = APP_ORDER.indexOf(b.id.split(".").pop()!);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.manifest.name.localeCompare(b.manifest.name);
    }),
);
export const agentApp = computed(() => launchable.value.find((a) => a.manifest.category === "agent" || a.id.split(".").pop() === "agent") ?? null);
export const activeWorkspaceId = computed(() => contexts.value?.active?.workspace ?? "");
function canonicalActive(tree: ContextsTree): Context {
  const resolved = resolveContext(tree, tree.active);
  // The host can report an active project before the cached tree knows it. Keep the specific binding in that case.
  return resolved && (!tree.active.project || resolved.project) ? resolved : tree.active;
}
export const activeContext = computed(() => contexts.value ? canonicalActive(contexts.value) : undefined);

setFrameReuseCheck((item) => {
  const context = activeContext.peek();
  const frame = frameById(item.id);
  if (!context) return !frame || !frameIdentities.has(frame);
  const app = appById.peek().get(item.appId);
  return !!app?.enabled && !!frame && frameIdentities.get(frame) === frameIdentity(context, app);
});

export const activeLabel = computed(() => {
  const t = contexts.value;
  const act = t?.active;
  if (!t || !act) return { workspace: "Workspace", org: undefined as string | undefined, project: undefined as string | undefined, account: undefined as string | undefined };
  const loc = t.local.find((w) => w.id === act.workspace);
  if (loc) return { workspace: loc.name, org: undefined, project: undefined, account: undefined };
  const acct = t.accounts.find((a) => a.id === act.account);
  const org = acct?.orgs.find((o) => o.id === act.org);
  const ws = org?.workspaces.find((w) => w.id === act.workspace);
  return { workspace: ws?.name ?? "Workspace", org: org?.name, project: ws?.projects.find((p) => p.id === act.project)?.name, account: acct?.user.name ?? acct?.user.email };
});

export const focused = computed<ViewItem | null>(() => findItem(layout.value, focusedId.value) ?? columns(layout.value)[0] ?? null);
/** The view the sidebar follows: the focused one, except the Agent's side pane, which leaves the sidebar on the view beside it. */
export const sidebarFocused = computed<ViewItem | null>(() => sidebarViewOf(layout.value, focused.value, agentApp.value?.id));

/** At or under this window width the top band has no room for a title (styles.css hides `.tb-title` at the same width). */
export const BAND_TITLE_HIDDEN_AT = 1000;
/**
 * Whether the stage is the plain full shell (not the launcher strip, not a skin). The stage mode reads the store, so the
 * store cannot import it: state/stageMode.ts registers its computed here (`registerSoloStage`). Until it does, the stage
 * counts as the full shell.
 */
const soloStage = signal<ReadonlySignal<boolean> | null>(null);
export function registerSoloStage(fullShell: ReadonlySignal<boolean>) { soloStage.value = fullShell; }
/**
 * The zero-redundancy frame: the one view on screen when it is alone (one column shown, no dock), in a window wide
 * enough for the band to name it. The top band then carries its name and controls and its pane draws no header. Null
 * whenever two views share the stage, in a runtime window, or in a single-surface layout mode.
 */
export const soloPane = computed<ViewItem | null>(() => {
  const l = layout.value;
  if (isRuntimeWindow || layoutMode.value !== "shell" || winW.value <= BAND_TITLE_HIDDEN_AT) return null;
  if (l.mode !== 1 || dockOf(l)) return null;
  if (soloStage.value && !soloStage.value.value) return null;
  return columns(l)[0] ?? null;
});

/** Slots a view may be shown in (its manifest's declaration; core pages: pane, dock, full-page). */
export function slotsOf(item: ViewItem): Slot[] {
  if (item.appId === CORE) return ["pane", "dock", "full-page"];
  const v = appById.value.get(item.appId)?.manifest.views.find((x) => x.id === item.viewId);
  const slots = withPane(v?.slots ?? ["pane"]);
  // A runtime window has no sidebar panel slot, so nothing is offered for it.
  return isRuntimeWindow ? slots.filter((x) => x !== "sidebar-panel") : slots;
}
/** A view that can fill the page can also be a column: every full-page view takes part in 2- and 3-column splits. */
export function withPane(slots: readonly Slot[]): Slot[] {
  return slots.includes("full-page") && !slots.includes("pane") ? [...slots, "pane"] : [...slots];
}

export function itemTitle(item: ViewItem): { app: string; title: string; icon: string } {
  if (isOtherItem(item)) return hooks.otherTitle(item);
  if (item.appId === CORE) { const t = pageTitle(item.viewId); return { app: t, title: "", icon: pageIcon(item.viewId) }; }
  const app = appById.value.get(item.appId);
  const view = app?.manifest.views.find((v) => v.id === item.viewId);
  const said = titles.value[item.id]?.title;
  const live = said === app?.manifest.name ? "" : said; // "Schedule, Schedule" says nothing twice
  return { app: app?.manifest.name ?? item.appId, title: live || (view && view.title !== app?.manifest.name ? view.title : ""), icon: app?.manifest.category === "agent" ? "agent" : "box" };
}

/** Everything the island can show: per-app states plus a synthetic "Needs you" for pending requests. */
export const islandEntries = computed<IslandEntry[]>(() => {
  const list = Object.values(islands.value);
  // Quiet hour (labs.quiet) holds requests that can wait: still pending, just not raised here until the hour ends.
  // Focus dims the world (labs.focusdim) shows the requests that arrive during a block only as a soft dot, never this banner.
  const held = unionHeld(quietHeldRequests.value, focusHeldRequests.value);
  const r = requestEntry(pendingRequests.value, held.size ? new Set([...dismissedRequests.value, ...held]) : dismissedRequests.value);
  return r ? [...list, r] : list;
});
const tick = signal(Date.now());
export const island = computed(() => pickIsland(islandEntries.value, tick.value));
export const sortedIslandEntries = computed(() => sortEntries(islandEntries.value.filter((e) => e.kind !== "rest")));
export const livePending = computed(() => pendingRequests.value);

// ------------------------------------------------------------------ toasts
// The attention clock: milliseconds the window has been visible and focused this session. A toast notes the clock when
// raised; at its timeout the difference is how long it could have been seen.
const raisedAttention = new Map<number, number>();
const attention = { total: 0, since: null as number | null };
/** The window is visible and has focus (focus inside an app's frame counts). */
export function windowAttended(): boolean {
  if (typeof document === "undefined") return true;
  if (document.visibilityState === "hidden") return false;
  return typeof document.hasFocus !== "function" || document.hasFocus();
}
function attentionMs(now = Date.now()): number { return attention.total + (attention.since != null ? now - attention.since : 0); }
function followAttention(): void {
  const now = Date.now();
  const on = windowAttended();
  if (on && attention.since == null) attention.since = now;
  else if (!on && attention.since != null) { attention.total += now - attention.since; attention.since = null; }
}
// Only the Tide lab reads the clock, so its listeners exist only while the lab is on; turning it off banks the time and
// removes them, leaving plain toasts with nothing listening.
if (typeof window !== "undefined" && typeof document !== "undefined") {
  effect(() => {
    if (!labTide.value) return;
    followAttention();
    window.addEventListener("focus", followAttention);
    window.addEventListener("blur", followAttention);
    document.addEventListener("visibilitychange", followAttention);
    return () => {
      window.removeEventListener("focus", followAttention);
      window.removeEventListener("blur", followAttention);
      document.removeEventListener("visibilitychange", followAttention);
      const now = Date.now();
      if (attention.since != null) { attention.total += now - attention.since; attention.since = null; }
    };
  });
}

/** `ttl`: how long it stays up. With the Tide lab on, the kit's toast stack times it (pausing on hover and focus, and
 *  while the window is hidden); without it the store's timer waits the same way (`holdToasts`). `actionFor`: how long
 *  the action stays good after the toast was raised, when it outlasts the toast (a delete that can be undone for 10
 *  minutes); without it the action ends with the toast. `alsoOnPage`: the same news is already shown on a page (an
 *  error the page keeps), so the tide line does not keep a second copy. */
export interface ToastItem {
  id: number; text: string; action?: string; onAction?: () => void; icon?: string; ttl?: number;
  actionFor?: number; alsoOnPage?: boolean; at?: number;
  /** The app that sent it, by name. */
  from?: string;
  /** The words came from an app or a request (Glance-safe shortens both while anyone else may be looking; state/glanceSafe.ts). */
  private?: boolean;
  /** The app (and, from the bridge, the pane) that raised it. A shell notice has none. */
  source?: NoticeSource;
  /** Its action is its own Undo (an app's `undo` action, or an action labelled Undo). */
  undo?: boolean;
  /** Shown but not said (the kit's `StackToast.quiet`): the page that raised it already says the same result in its own status
   *  line, so a screen reader hears it once (round two hundred and seventy-seven, the Trust ledger's results). */
  quiet?: boolean;
  /** A second button beside `action` (an app's `toast` bridge message with `secondAction`). It is only ever pressed on the
   *  toast itself: it is never Undo (`isUndoAction` reads `action` alone), and the tide line and the gates keep `action` only. */
  second?: ToastSecond;
}
/** A notice's second button: its label and what a press does. */
export interface ToastSecond { label: string; run: () => void }
/** Who raised a notice: the app's id, and when it came over the bridge, the pane (`item`, a layout item id) and that
 *  pane's workspace. Remembered so the tide line's tray can offer Open (frame/TideLine.tsx), which only moves focus. */
export interface NoticeSource { app: string; item?: string; workspace?: string }
export const toasts = signal<ToastItem[]>([]);
let toastSeq = 0;
const noHold = (): boolean => false;
let toastHold: () => boolean = noHold;
/** The toast stack says whether the person is reading the toasts (hovered, focused, or the window hidden): while `held`
 *  answers true the store's timer does not dismiss one. Returns the undo, which only clears its own `held`. */
export function holdToasts(held: () => boolean): () => void {
  toastHold = held;
  return () => { if (toastHold === held) toastHold = noHold; };
}
/** Whether a notice's action is its own Undo, the only action of an app's notice the tide line may run. */
export const isUndoAction = (t: Pick<ToastItem, "action" | "undo">): boolean => !!t.action && (!!t.undo || /^undo$/i.test(t.action.trim()));

// An app's `toast` bridge message (state/bridgeMsg.ts) reaches toast() from frame/AppFrame.tsx's handler, which the
// bridge calls right after its taps, in the same task. The tap notes which frame sent it; toast() takes the note when
// the words and the app's name match, and the note is dropped at the end of the task either way.
let bridgeToast: { text: string; source: NoticeSource } | null = null;
tapFrameMessages((ctx, msg) => {
  if (msg.type !== "toast") return;
  const source: NoticeSource = { app: ctx.appId, item: ctx.itemId };
  if (ctx.context?.workspace) source.workspace = ctx.context.workspace;
  const note = { text: msg.text, source };
  bridgeToast = note;
  queueMicrotask(() => { if (bridgeToast === note) bridgeToast = null; });
});

/** Quiet hour (labs.quiet; state/quietHour.ts) may take a notice instead of showing it. `notice` returns true when it took a
 *  new toast (it is not shown, and goes into the hour's account); `missed` returns true when it took a toast that would have
 *  collected in the tide line. With no gate set (the lab off, no hour running) nothing changes. */
export interface ToastGate { notice(item: ToastItem): boolean; missed(item: TideItem): boolean }
// One gate per owner (Quiet hour, Focus dims the world): the first that takes a notice keeps it, so it is never held twice.
const toastGates = new Map<string, ToastGate>();
export function setToastGate(g: ToastGate | null, owner = "quiet"): void { if (g) toastGates.set(owner, g); else toastGates.delete(owner); }
const gateNotice = (item: ToastItem): boolean => { for (const g of toastGates.values()) if (g.notice(item)) return true; return false; };
const gateMissed = (item: TideItem): boolean => { for (const g of toastGates.values()) if (g.missed(item)) return true; return false; };
export function toast(text: string, o: { action?: string; onAction?: () => void; icon?: string; ttl?: number; actionFor?: number; alsoOnPage?: boolean; from?: string; private?: boolean; source?: NoticeSource; undo?: boolean; quiet?: boolean; second?: ToastSecond } = {}): number {
  const id = ++toastSeq;
  const ttl = o.ttl ?? (o.action ? 7000 : 4500);
  const item: ToastItem = { id, text, action: o.action, onAction: o.onAction, icon: o.icon, ttl, at: Date.now() };
  if (o.actionFor != null) item.actionFor = o.actionFor;
  if (o.alsoOnPage) item.alsoOnPage = true;
  if (o.from) item.from = o.from;
  if (o.private) item.private = true;
  if (o.undo) item.undo = true;
  if (o.quiet) item.quiet = true;
  // Only beside a first action, and never with its label (the app tells the two apart by label).
  if (o.second && o.action && o.second.label.trim().toLowerCase() !== o.action.trim().toLowerCase()) item.second = o.second;
  const note = bridgeToast;
  if (o.source) item.source = o.source;
  else if (note && o.from && note.text === text) { item.source = note.source; bridgeToast = null; }
  if (gateNotice(item)) return id;
  raisedAttention.set(id, attentionMs());
  // Its action's own window starts now (the tide line offers what is left of it if the toast is missed).
  if (o.action && o.onAction) actionWindows.set(id, actionWindow(item, item.at!));
  for (const old of toasts.value.slice(0, -3)) { raisedAttention.delete(old.id); actionWindows.delete(old.id); }
  toasts.value = [...toasts.value.slice(-3), item];
  // Under Tide the toast stack dismisses it (frame/Overlays.tsx); this timer only checks again, so a toast that is
  // still up when the lab is turned off goes within one more ttl. Without Tide it dismisses the toast itself, unless the
  // person is reading the toasts (`holdToasts`): then it checks again a ttl later, so a toast never goes from under them.
  const arm = () => setTimeout(() => {
    if (!toasts.peek().some((t) => t.id === id)) return;
    if (labTide.peek() || toastHold()) arm();
    else dismissToast(id);
  }, ttl);
  arm();
  return id;
}
/**
 * The shell's error toast. With Kind failures off (labs.kind) it is exactly `toast(lead + explain(e), { icon: "warn" })`, as
 * every caller said before. With it on, the toast says what happened, what is safe and the one thing to do in plain words
 * (pages/common/kindFailures.ts), never the code, and its button is the one fix Mini can make itself: `retry` when the
 * caller hands it over, reload the window, or open the Settings row that decides. `lead`: what the caller was doing, said
 * first ("Could not remember that: "); with the lab off it is put before `explain(e)` as it is.
 */
export function failToast(e: unknown, o: { lead?: string; retry?: () => unknown; alsoOnPage?: boolean } = {}): number {
  // Pre-mended, STA-07: an action a rule blocked says so and opens that rule in the Trust ledger; a request declined or left
  // to expire offers Ask again (the caller's retry, a new request for the person to answer). Nothing is let through.
  const denial = labPremended.peek() ? readDenial(e) : undefined;
  if (denial) {
    const w = denialWords(denial, { canRetry: !!o.retry });
    const lead = o.lead ? `${o.lead.trim().replace(/[:.\s]+$/, "")}. ` : "";
    const act = w.open ? { label: w.open.label, run: () => { const t = denialTarget(w.open); if (!ledgerLinkInPane(t)) openCore("settings", t.section, t); } }
      : w.again && o.retry ? { label: w.again.label, run: () => { void o.retry?.(); } } : undefined;
    return toast(`${lead}${[w.happened, w.safe, w.todo].filter(Boolean).join(" ")}`, {
      icon: "warn",
      ...(act ? { action: act.label, onAction: act.run, ttl: 9000 } : { ttl: 7000 }),
      ...(o.alsoOnPage ? { alsoOnPage: true } : {}),
    });
  }
  if (!labKind.peek()) return toast(`${o.lead ?? ""}${explain(e)}`, { icon: "warn", ...(o.alsoOnPage ? { alsoOnPage: true } : {}) });
  const f = kindFailure(e, { canRetry: !!o.retry });
  const fix = fixAction(f.fix, o.retry);
  return toast(kindLine(f, o.lead), {
    icon: "warn",
    ...(fix ? { action: fix.label, onAction: fix.run, ttl: 9000 } : { ttl: 7000 }),
    ...(o.alsoOnPage ? { alsoOnPage: true } : {}),
  });
}

/** How a Kind failures fix runs in this window: reload it, or open a Settings section at its row, or an app's Library page.
 *  Each only shows a page or reconnects; the person makes any change there. */
export const runKindFix: KindFixRunner = (fix) => {
  if (fix.id === "reload") { location.reload(); return; }
  if (fix.id === "settings") {
    const params = { section: fix.section, ...(fix.row ? { row: fix.row } : {}), ...(fix.line ? { line: fix.line } : {}) };
    if (!ledgerLinkInPane(params)) openCore("settings", fix.section, params);
    return;
  }
  if (fix.id === "library") openCore("library", `app/${fix.appId}`, { appId: fix.appId });
};
/** Round two hundred and seventeen (TRUST-SPEC.md 6.11): a link the shell itself draws to one Trust ledger line (a refusal's
 *  toast, or a refusal's card through `runKindFix`) opens the ledger's sheet over the pane whose app the line reaches, when it
 *  can; false leaves it to Settings › Trust as before. Set by the frame (frame/PaneTouch.tsx `wireLedgerLinks`), so the store
 *  imports nothing from the frame; until then, and in a page's own tests, every link opens Settings. */
let ledgerLinkInPane: (params: Record<string, unknown>) => boolean = () => false;
export function setLedgerLinkOpener(open: (params: Record<string, unknown>) => boolean): void { ledgerLinkInPane = open; }
/** Let error cards and toasts run Kind failures fixes (called once by the frame). */
export function wireKindFixes(): void { setKindFixRunner(runKindFix); }

export const dismissToast = (id: number) => {
  raisedAttention.delete(id);
  actionWindows.delete(id);
  toasts.value = toasts.value.filter((t) => t.id !== id);
};

// ------------------------------------------------------------------ the tide line (Tide lab, start-command.md §7 item 10)
// A toast whose timer ran out while the person was elsewhere is not lost: it collects in the tide line at the window's
// bottom edge (frame/TideLine.tsx). "Elsewhere": the window is hidden or not focused when the toast times out, or it
// was visible and focused for less than TIDE_SEEN_MS while the toast was up. Session only: nothing is persisted.

/** A toast that had the window visible and focused for at least this long while it was up counts as seen. */
export const TIDE_SEEN_MS = 1500;
/** The tide keeps this many, oldest out first (kept ones go last). */
export const TIDE_MAX = 50;

/** How long a toast's action stays good. The caller's `actionFor` is a promise in plain time from when it was raised
 *  ("can be undone for 10 minutes"). Without it the action's window is the toast's own: its ttl, raised to the undo
 *  window, counted only while the window is visible and focused. A toast that times out while the person is elsewhere
 *  so still has the rest of its window, which the tide line offers; the kit's stack already holds a toast (and its
 *  action) while the window is hidden, so this offers nothing the toast would not have. */
export type ActionWindow = { until: number } | { seenUntil: number };
const actionWindows = new Map<number, ActionWindow>();
function actionWindow(t: Pick<ToastItem, "ttl" | "actionFor">, at: number): ActionWindow {
  if (t.actionFor != null) return { until: at + t.actionFor };
  return { seenUntil: attentionMs(at) + Math.max(t.ttl ?? 0, UNDO_WINDOW_MS) };
}

/** A missed toast: what it said, when it timed out, and its action while it is good (`window`). `actionEndedAt`: when
 *  its action ran out (the action is then dropped, its label kept to say so). `kept`: the person chose Keep in the tray,
 *  so it stays through Clear and is never pushed out by newer ones. `source`: the app or pane that raised it (the tray
 *  offers Open). `appAction`: an app's action that is not its own Undo; the tray never runs it (only its label is kept). */
export interface TideItem {
  id: number; text: string; icon?: string; action?: string; onAction?: () => void; at: number; missedAt: number;
  window?: ActionWindow; actionEndedAt?: number; kept?: boolean; source?: NoticeSource; appAction?: true;
  /** The app that sent it, by name. */
  from?: string;
}
export const tide = signal<TideItem[]>([]);

/** Milliseconds left on a missed toast's action at `now` (0 when it has none or it ran out). */
export function tideActionLeft(t: Pick<TideItem, "onAction" | "window">, now = Date.now()): number {
  const w = t.window;
  if (!t.onAction || !w) return 0;
  return Math.max(0, "until" in w ? w.until - now : w.seenUntil - attentionMs(now));
}

/** The toast stack's timer ran out on toast `id`: it goes, and under Tide it collects in the tide line when the person
 *  was elsewhere. A toast that is also on a page never collects; approval requests never come here (never timed). */
export function toastTimedOut(id: number): void {
  followAttention();
  const t = toasts.peek().find((x) => x.id === id);
  const raised = raisedAttention.get(id) ?? 0;
  const win = actionWindows.get(id);
  dismissToast(id);
  if (!t || !labTide.peek() || !labTideLine.peek() || t.alsoOnPage) return;
  if (windowAttended() && attentionMs() - raised >= TIDE_SEEN_MS) return;
  const now = Date.now();
  const item: TideItem = { id: t.id, text: t.text, at: t.at ?? now, missedAt: now };
  if (t.icon) item.icon = t.icon;
  if (t.source) item.source = t.source;
  if (t.from) item.from = t.from;
  if (t.action) {
    item.action = t.action;
    // An app's notice keeps only its own Undo: any other app action is never run from the tray.
    if (t.source && !isUndoAction(t)) item.appAction = true;
    else {
      if (t.onAction && win) { item.onAction = t.onAction; item.window = win; }
      if (!tideActionLeft(item, now)) { delete item.onAction; delete item.window; item.actionEndedAt = now; }
    }
  }
  if (gateMissed(item)) return;
  tide.value = trimTide([...tide.peek(), item]);
}
/** At most TIDE_MAX, the oldest that are not kept going first. */
function trimTide(items: TideItem[]): TideItem[] {
  let over = items.length - TIDE_MAX;
  if (over <= 0) return items;
  return items.filter((t) => t.kept || over-- <= 0);
}
/** Drop the actions whose window has passed (the notice stays, saying its action ran out). Returns whether any went. */
export function endTideActions(now = Date.now()): boolean {
  let changed = false;
  const next = tide.peek().map((t) => {
    if (!t.onAction || tideActionLeft(t, now) > 0) return t;
    changed = true;
    const { onAction: _run, window: _w, ...rest } = t;
    return { ...rest, actionEndedAt: now };
  });
  if (changed) tide.value = next;
  return changed;
}
/** Run a missed toast's action once, only while its window lasts, then take the notice away. Returns whether it ran. */
export function runTideAction(id: number, now = Date.now()): boolean {
  const t = tide.peek().find((x) => x.id === id);
  if (!t?.onAction || t.appAction) return false;
  if (!tideActionLeft(t, now)) { endTideActions(now); return false; }
  const run = t.onAction;
  dropTideItem(id);
  run();
  return true;
}
export const dropTideItem = (id: number) => { tide.value = tide.value.filter((t) => t.id !== id); };
/** Drop several at once (a group of the same notice marked Done). */
export const dropTideItems = (ids: readonly number[]) => { const set = new Set(ids); tide.value = tide.value.filter((t) => !set.has(t.id)); };
/** Put notices marked Done back (the tray's "Bring back"), in the order they were missed; any already there stay once. */
export const restoreTideItems = (items: readonly TideItem[]) => {
  const have = new Set(tide.peek().map((t) => t.id));
  const back = items.filter((t) => {
    if (have.has(t.id)) return false;
    have.add(t.id);
    return true;
  });
  if (!back.length) return;
  tide.value = trimTide([...tide.peek(), ...back].sort((a, b) => a.missedAt - b.missedAt || a.id - b.id));
};
/** Keep (or stop keeping) notices: kept ones stay through Clear and are never pushed out. */
export const keepTideItems = (ids: readonly number[], kept: boolean) => {
  const set = new Set(ids);
  tide.value = tide.value.map((t) => (set.has(t.id) ? (kept ? { ...t, kept: true } : (({ kept: _k, ...rest }) => rest)(t)) : t));
};
/** Clear: everything not kept goes (`all`: the kept ones too). */
export const clearTide = (all = true) => { tide.value = all ? [] : tide.value.filter((t) => t.kept); };
// Turning the lab off clears the line; nothing waits for it to come back.
effect(() => { if ((!labTide.value || !labTideLine.value) && tide.peek().length) tide.value = []; });
// A browser pop-out that refused a warm handoff answers after the fact; the opener says so here.
setWebPopRefusalHandler((error) => { toast(error, { icon: "warn" }); });

// ------------------------------------------------------------------ layout actions
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saveWs = "";
let windowClosing = false;
/** The last save did not arrive (the host was away): it is written when the connection is back, not only at the next change. */
let layoutUnsaved = false;
function scheduleSave() {
  saveWs = activeWorkspaceId.value;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 600);
}
/** Write the layout that waits now. `going`: the page goes away, so the request has to outlive it. */
export function flushSave(going?: unknown) {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  // A runtime window keeps its layout on this device (state/runtimeStore.ts): the main window's is never overwritten.
  if (isRuntimeWindow) { if (!windowClosing) saveRuntimeLayout(runtime.peek().id, layout.value); return; }
  if (!saveWs || saveWs !== activeWorkspaceId.value) return;
  const rsid = layoutScope();
  if (rsid) {
    ls.set(relayLayoutKey(rsid, saveWs), toLayout(layout.value));
    return;
  }
  (going === undefined ? api.saveLayout(saveWs, toLayout(layout.value)) : api.saveLayout(saveWs, toLayout(layout.value), true)).then(() => { layoutUnsaved = false; }, (e) => { layoutUnsaved = true; console.warn("[mini] could not save layout", e); });
}

/** The pane in front, by workspace on this device: a start or a reload brings it back in front, and in a narrow window it is the one that shows. */
const frontPaneKey = (ws: string) => `mini.frontPane.${ws}`;
if (!isRuntimeWindow && !isAuxiliaryWindow) effect(() => {
  const id = focusedId.value, ws = activeWorkspaceId.value;
  if (ws && findItem(layout.value, id)) ls.set(frontPaneKey(ws), id);
});

const recentsKey = () => `mini.recents.${activeWorkspaceId.value}`;
function pushRecents(closed: ViewItem[]) {
  const fresh = closed.filter((c) => !(c.appId === CORE && c.viewId === "onboarding"));
  if (!fresh.length) return;
  const next = [...fresh.map((c) => ({ appId: c.appId, viewId: c.viewId, params: c.params })), ...recents.value]
    .filter((r, i, a) => a.findIndex((x) => x.appId === r.appId && x.viewId === r.viewId) === i)
    .slice(0, 8);
  recents.value = next;
  ls.set(recentsKey(), next);
}

function commit(next: ShellLayout, closed: ViewItem[] = [], focus?: string | null) {
  const after = besideGone(layout.peek(), next, focusedId.peek());
  batch(() => {
    layout.value = next;
    if (closed.length) {
      pushRecents(closed);
      const t = { ...titles.value };
      for (const c of closed) { delete t[c.id]; if (isOtherItem(c)) delete t[innerIdOf(c.id)]; }
      titles.value = t;
    }
    if (focus) focusedId.value = focus;
    else if (!findItem(next, focusedId.value)) focusedId.value = after;
  });
  scheduleSave();
}
/** What is in front once the view in front is gone: the pane that stood before it, else the one after it, else the first. */
function besideGone(before: ShellLayout, next: ShellLayout, gone: string | null): string | null {
  const slots = columnSlots(before), at = slots.findIndex((c) => c?.id === gone);
  const near = at < 0 ? [] : [...slots.slice(0, at).reverse(), ...slots.slice(at + 1)];
  return near.find((c) => c && findItem(next, c.id))?.id ?? columns(next)[0]?.id ?? null;
}

export function focusView(id: string) {
  // The frame of an app from another workspace asks for the pane that hosts it (D103).
  if (!findItem(layout.value, id)) id = paneIdOf(id);
  const it = focusedId.value !== id ? findItem(layout.value, id) : null;
  if (!it) return;
  if (it.appId !== CORE) noteFrameAsk(it.id);
  focusedId.value = id;
}

const SLOT_PREF: Slot[] = ["pane", "dock", "sidebar-panel", "full-page", "window"];

export interface OpenRequest {
  appId: string; viewId?: string; slot?: Slot; params?: unknown; placement?: "replace" | "beside"; newInstance?: boolean;
  /** Preferred column index (`0..2`) when opening into an empty slot of a split. */
  column?: number;
  /** Open in this workspace (CONTRACT § 5 `openView`): the shell switches to it first when it is not the active one. */
  context?: Context;
  /** With a `context` that is not this window's: show it in a pane beside and leave the window where it is (`hooks.openBeside`). */
  beside?: boolean;
  /** Target a mounted instance, or insert a new column at this index. */
  instance?: string;
  index?: number;
  /** An app asked that the pane, if this open adds one, arrives with the light (state/glowOpen.ts). */
  arrive?: "glow";
  /** Bring back this hidden view of the app rather than the one used last (state/frames.ts `isParked`). Ignored when it is gone. */
  back?: string;
}

let switchSeq = 0;
/**
 * A cross-context open: check the context is one of the person's (local workspace or portal account/org/workspace/
 * project from the contexts tree, refreshed once if unknown), switch to it, then open the view.
 * An app can never move the person into a context they do not have.
 */
async function openInContext(req: OpenRequest & { context: Context }): Promise<string | null> {
  const my = ++switchSeq;
  let target = resolveContext(contexts.value, req.context);
  if (!target) {
    await refreshContexts().catch(() => {});
    target = resolveContext(contexts.value, req.context);
  }
  if (my !== switchSeq) return null; // a later open won
  if (!target) { toast("That workspace is not one of yours.", { icon: "warn" }); return null; }
  const { context: _drop, ...rest } = req;
  if (!sameContext(target, activeContext.peek())) {
    await switchContext(target);
    if (my !== switchSeq || !sameContext(target, activeContext.peek())) return null;
  }
  return openView(rest);
}

// "Only if open" (`openView` with `ifOpen`, CONTRACT § 5): an app keeps a view it opened beside it current (the Browser's
// "Kept about this" panel follows the tab) without opening it again or moving the focus. The view is handed its new params
// only where it is still open; nothing opens when it is not. Another app's view still goes through the host (the
// `shell.views` grant): the frame notes the request here first, and the host's `view.open` that follows takes it.
const QUIET_FOR_MS = 10_000;
let quietOpens: { appId: string; viewId: string; until: number }[] = [];

/** The open item an "only if open" request for `appId`/`viewId` goes to: the side panel's first, else the first one. */
export function openItemOf(l: ShellLayout, appId: string, viewId: string): ViewItem | undefined {
  const all = l.items.filter((i) => i.appId === appId && i.viewId === viewId);
  return all.find((i) => i.slot === "sidebar-panel") ?? all[0];
}

/** Note an "only if open" request a frame is about to send through the host (AppFrame). False when nothing is open to take it. */
export function expectQuietOpen(appId: string, viewId: string, now = Date.now(), forMs = QUIET_FOR_MS): boolean {
  if (!openItemOf(layout.peek(), appId, viewId)) return false;
  quietOpens = [...quietOpens.filter((q) => q.until > now).slice(-15), { appId, viewId, until: now + forMs }];
  return true;
}

/** A person asks for the view themselves: nothing noted before may take that open for the late answer to an earlier one. */
const dropQuietOpens = (appId: string): void => { quietOpens = quietOpens.filter((q) => q.appId !== appId); };

/** Hand `params` to the open `appId`/`viewId`, without opening it or moving the focus. The item id, or null when none is open. */
export function retargetOpenView(appId: string, viewId: string, params: unknown): string | null {
  const it = openItemOf(layout.peek(), appId, viewId);
  if (!it) return null;
  commit({ ...layout.peek(), items: layout.peek().items.map((i) => (i === it ? { ...i, params } : i)) });
  deliverParams(it.id, params, it.params);
  return it.id;
}

/** Open a view of an installed app or a core page (appId "core"). Returns the item id, or null. */
export function openView(req: OpenRequest): string | null {
  if (windowClosing || isTeamFrameReader(req.appId, req.viewId)) return null;
  if (quietOpens.length && req.appId !== CORE && !req.context) {
    const now = Date.now();
    quietOpens = quietOpens.filter((q) => q.until > now);
    const at = quietOpens.findIndex((q) => q.appId === req.appId && (!req.viewId || q.viewId === req.viewId));
    const q = quietOpens[at];
    if (q) {
      quietOpens = quietOpens.filter((_, i) => i !== at);
      return req.params === undefined ? openItemOf(layout.peek(), q.appId, q.viewId)?.id ?? null : retargetOpenView(q.appId, q.viewId, req.params);
    }
  }
  // Asked for by a frame, through the host (state/glowOpen.ts): this is the open it asked for.
  if (req.appId !== CORE && takeGlowAsk(req.appId, req.viewId)) req = { ...req, arrive: "glow" };
  // An app shown from another workspace (D103) opens things in that workspace's own pane; the window stays where it is.
  if (req.context && req.instance && otherPaneOf(layout.peek(), req.instance)) return hooks.openFromOther(req.instance, req);
  if (req.context) {
    if (!sameContext(resolveContext(contexts.value, req.context), activeContext.peek())) {
      // An app asked to show it beside what is open: the window stays (state/otherWorkspace.ts). Mini's own pages have no such pane.
      if (req.beside && req.appId !== CORE) { void hooks.openBeside({ ...req, context: req.context }); return null; }
      // Another workspace is the main window's to open (it switches there); a runtime window asks the host.
      if (isRuntimeWindow) forwardOpen(req); else void openInContext({ ...req, context: req.context });
      return null;
    }
    req = { ...req, context: undefined };
  }
  let viewId = req.viewId;
  let slot = req.slot;
  /** A view opened with what an app sent it: with no room for one more pane it takes the place of a neighbour, never of the one sent from. */
  let sheet = false;
  if (req.appId !== CORE) {
    const app = appById.value.get(req.appId);
    if (!app || !app.enabled) { toast("That app is not available in this workspace.", { icon: "warn" }); return null; }
    const view = app.manifest.views.find((v) => v.id === viewId) ?? app.manifest.views.find(v => !isTeamFrameReader(app.id, v.id));
    if (!view) { toast(`${app.manifest.name} has nothing to show.`, { icon: "warn" }); return null; }
    viewId = view.id;
    // `window` (a pop-out) is always allowed when the view exists (CONTRACT § 2 slots).
    const effectiveSlots = withPane(view.slots ?? ["pane"]);
    if (slot !== "window" && (!slot || !effectiveSlots.includes(slot))) {
      const def = view.default && effectiveSlots.includes(view.default) ? view.default : (SLOT_PREF.find((s) => effectiveSlots.includes(s)) ?? "pane");
      // A view whose default is the full page must not collapse a split the person chose: with no slot asked for,
      // it fills a column when the window is split, when it opens beside (`arrive` does), or when a runtime window already holds panes.
      const inSplit = layout.value.mode > 1 || req.placement === "beside" || !!req.arrive || (isRuntimeWindow && columns(layout.value).length > 0);
      slot = !req.slot && def === "full-page" && inSplit ? "pane" : def;
    }
    // A view an app opens with what it was sent (`unlisted`: a save sheet, never a destination of its own) opens beside
    // what is in front instead of replacing it, so closing it gives the space back to the app the person was in.
    if (view.unlisted === true && slot === "pane" && !req.placement && !req.newInstance) { sheet = true; req = { ...req, placement: "beside" }; }
    // A pane that arrives with the light (state/glowOpen.ts) was opened by an app, not by the person: it comes beside what they
    // are looking at, never in its place (the Agent's own chat, when that is the one pane open).
    if (req.arrive && slot === "pane" && !req.placement && !req.newInstance && req.column === undefined && req.index === undefined) req = { ...req, placement: "beside" };
    // The Agent's panel is a companion (flow SHL-07): an app that opens it in a pane (the Browser's Ask, its Agent button)
    // gets it on the right of what is open, never in place of the page the person asked about.
    if (slot === "pane" && !req.placement && !req.newInstance && req.column === undefined && req.index === undefined &&
      app.id === agentApp.peek()?.id && agentPanelView({ id: app.id, views: app.manifest.views }) === viewId) req = { ...req, placement: "beside" };
  } else {
    viewId = viewId ?? "settings";
    slot = slot ?? "pane";
    // A core view id may carry a sub-route ("settings/models", HOST_API `views/open`): open the page, hand it the sub-route.
    const cut = viewId.indexOf("/");
    if (cut > 0) {
      const sub = viewId.slice(cut + 1);
      viewId = viewId.slice(0, cut);
      if (sub) req = { ...req, params: { sub, ...(req.params && typeof req.params === "object" ? (req.params as object) : {}) } };
    }
  }
  const withFallbackFlag = (p: unknown) =>
    p && typeof p === "object" && !Array.isArray(p) && "routedTo" in (p as Record<string, unknown>)
      ? { ...(p as Record<string, unknown>), routedFallback: true }
      : p;
  if (req.instance) {
    const pop = findPopInstance(req.instance, req.appId, viewId);
    if (pop) {
      if (pop.kind === "desktop") {
        popOut(
          { appId: req.appId, viewId: viewId, params: req.params, instance: pop.windowId },
          {
            keep: true,
            onMissing: () => {
              forgetDesktopPop(pop.windowId);
              requestWindows();
              openView({ ...req, instance: undefined, params: withFallbackFlag(req.params) });
            },
          },
        );
        return pop.frameId;
      }
      if (pop.direct) {
        pop.win.focus?.();
        if (req.params === undefined) return pop.frameId;
        const deliver = pop.win.__MINI_SHELL__?.popParams;
        // No hook yet: the popup's shell has not loaded, so fall back below. A hook that says false *refused* the params
        // (its queue is full): the window is alive, so falling back would hand the same request to a second view.
        if (deliver) {
          if (deliver(req.params) !== true) toast("That window could not take the request. Try again when it is ready.", { icon: "warn" });
          return pop.frameId;
        }
      }
    }
    if (canProbeWebPop(req.instance, req.appId, viewId)) {
      const { frameId } = probeWebPop(
        { instance: req.instance, appId: req.appId, viewId: viewId, params: req.params },
        {
          onMissing: () => {
            openView({ ...req, instance: undefined, params: withFallbackFlag(req.params) });
          },
        },
      );
      return frameId;
    }
    const target = layout.value.items.find((i) => i.id === req.instance && i.appId === req.appId && i.viewId === viewId);
    if (target) {
      commit({ ...layout.value, items: layout.value.items.map((i) => i === target && req.params !== undefined ? { ...i, params: req.params } : i) }, [], target.id);
      if (req.params !== undefined) deliverParams(target.id, req.params, target.params);
      return target.id;
    }
    if (slot !== "window") {
      req = { ...req, params: withFallbackFlag(req.params) };
    }
  }
  if (slot === "window") { popOut({ appId: req.appId, viewId: viewId, params: req.params, newInstance: req.newInstance, instance: req.instance }, { keep: true }); return null; }
  if (isRuntimeWindow && slot === "sidebar-panel") slot = "pane";
  // The empty-column picker and Open beside both create a new Browser instance. Without a target
  // it would select the tab already owned by the original pane.
  if (req.newInstance && slot === "pane" && req.appId === BROWSER_APP_ID && viewId === "main" && req.params === undefined) {
    req = { ...req, params: { fresh: true } };
  }
  // A parked (hidden, still running) frame of the same view takes the open instead of a new iframe (state/frames.ts).
  const reuse = req.appId !== CORE && !req.newInstance ? hooks.reuseFrame(req.appId, viewId, req.back) : undefined;
  // One view of several asked for by name comes back as itself, also while another view of the app is on screen.
  const named = !!reuse && reuse === req.back;
  const r = lOpen(
    layout.value,
    { appId: req.appId, viewId: viewId, slot, params: req.params, newInstance: req.newInstance || named, id: reuse ?? (isRuntimeWindow ? runtimeItemId() : undefined) },
    { focusedId: focusedId.value, placement: req.placement ?? (req.newInstance ? "beside" : undefined), column: req.column, index: req.index, ...(req.arrive || sheet ? { full: { panes: maxPanes.value, stays: focusedId.value } } : {}) },
  );
  if (!r.id) return null;
  // Opening a view that is already open re-focuses it; its running iframe read `init.view.params` once, so hand it the new ones.
  const held = layout.value.items.find((i) => i.id === r.id);
  const reopened = req.appId !== CORE && req.params !== undefined && !req.newInstance && (r.id === reuse || !!held);
  if (req.appId !== CORE) noteFrameAsk(r.id);
  if (req.arrive && slot === "pane" && !layout.value.items.some((i) => i.id === r.id)) noteGlowPane(r.id);
  // A pane made the full page: more panes again brings back the ones beside it (`setMode`).
  if (slot === "full-page" && r.closed.length && findItem(layout.peek(), r.id)) folded = { ws: activeWorkspaceId.peek(), before: layout.peek(), left: paneIds(r.layout) };
  commit(r.layout, r.closed, r.id);
  // Asked for in the side panel, where it already is, behind a closed column (frame/Frame.tsx opens it for a view that is new there).
  if (slot === "sidebar-panel" && !toolsOpen.peek()) setToolsOpen(true);
  if (req.appId !== CORE) recordOpen(req.appId); // AK10: a count on this device, nothing else
  sidebarSheet.value = false;
  if (reopened) deliverParams(r.id, req.params, held?.params);
  return r.id;
}

export function finishTabDrag(end?: { x: number; y: number; unhandled: boolean }) {
  const tab = tabDrag.value;
  setTabDrag(null);
  if (tab && end?.unhandled && outsideTabDrop(end.x, end.y, window.innerWidth, window.innerHeight)) {
    const request = tabDropRequest(layout.value, tab, { window: true });
    if (request) openView(request);
  }
}

/**
 * Post `view.params` to the running iframe of `itemId` (AF1). A frame that has not answered `hello` yet needs nothing:
 * its `init` carries the item's latest params. When something else was handed to it and no frame had that yet (`before`, what the
 * item held), both wait for the frame in the order they came (state/handoffQueue.ts).
 */
export function deliverParams(itemId: string, params: unknown, before?: unknown) {
  const ctx = frameById(itemId);
  if (!ctx?.ready) {
    const it = findItem(layout.peek(), itemId);
    if (it) waitFor(itemId, isHandoff(it.appId, before) ? before : undefined, params);
    return;
  }
  post(ctx, viewParamsCommand(params));
  handoffTaken(itemId, params);
}

/** The frame of `itemId` has `params`: a question handed to the Agent in them, or something sent to the phone, leaves the pane (state/agentHandoff.ts). */
export function handoffTaken(itemId: string, params: unknown) {
  hasHad(params);
  const l = layout.peek();
  const it = findItem(l, itemId);
  // Something newer was handed over since: that one stays until the frame has it.
  if (!it || it.params !== params) return;
  const rest = withoutHandoff(it.appId, params);
  if (rest === params) return;
  layout.value = { ...l, items: l.items.map((x) => (x === it ? { ...x, params: rest } : x)) };
  scheduleSave();
}

export const popParamsOverride = signal<{ seq: number; params: unknown } | null>(null);
let popParamsSeq = 0;

/** This pop-out window's view, parsed from `?pop=<app>/<view>` and `?window=` (null in the main window). */
function popTarget(): { appId: string; viewId: string; itemId: string } | null {
  const search = new URLSearchParams(location.search);
  const pop = search.get("pop");
  if (!pop) return null;
  const cut = pop.indexOf("/");
  const appId = cut > 0 ? decodeURIComponent(pop.slice(0, cut)) : decodeURIComponent(pop);
  const viewId = cut > 0 ? decodeURIComponent(pop.slice(cut + 1)) : "main";
  return { appId, viewId, itemId: popFrameId(appId, viewId, desktopWindowId() ?? search.get("window") ?? undefined) };
}

// One controller per pop-out view (state/popHandoff.ts). Its state lives in this window's sessionStorage, so a reloaded
// shell resumes from the latest handoff instead of replaying the cold open in its address as a fresh one.
// A shell that came from a reload (or cannot read what it saved) resumes rather than replay that cold open (fails closed).
let popHandoff: { itemId: string; search: string; h: PopHandoff } | undefined;
function popHandoffFor(itemId: string): PopHandoff {
  const search = location.search;
  if (popHandoff?.itemId !== itemId || popHandoff.search !== search) {
    const h = new PopHandoff(urlPopParams(search), sessionHandoffStore(itemId), {
      reloaded: reloadedNavigation(),
      onStoreError: (what) => console.warn(`[mini] pop-out handoff state could not be saved (${what}); this window takes no new requests until it is reloaded`),
    });
    popHandoff = { itemId, search, h };
  }
  return popHandoff.h;
}

/**
 * Post the queued handoff events to the ready document, in order, each with its handoff id (`handoffId`; `redelivered`
 * when an earlier document may already have had it). The answer settles an event: `output.applied: true` means the
 * app's handoff listener finished with it, `applied: false` that it failed (not completed: the next document gets it
 * again), any other answer is a best-effort receipt (or a legacy SDK). No answer
 * leaves it in flight for a capable document (the next document gets it again) and counts as handed out for a legacy
 * one (state/popHandoff.ts). A document closed first leaves it in flight as well.
 */
function flushPopHandoff(h: PopHandoff, ctx: FrameCtx) {
  const { doc, entries } = h.drain();
  const wait = h.capable ? POP_HANDOFF_APPLY_MS : POP_HANDOFF_ACK_MS;
  for (const e of entries) {
    const args = { ...viewParamsCommand(e.params).args, handoffId: e.id, ...(e.redelivered ? { redelivered: true } : {}) };
    void callFrame(ctx, "view.params", args, wait).then((r) => {
      if (r.error?.code === "internal") return; // the frame was closed (bridge.ts): nothing answered
      if (r.error?.code === "timeout") {
        console.warn(`[mini] pop-out handoff ${e.seq} to ${ctx.itemId} is unconfirmed (no SDK reply)`);
        h.settle(e.seq, doc, "unanswered");
        return;
      }
      const out = r.output as { applied?: unknown; error?: unknown } | null | undefined;
      const applied = out && typeof out === "object" ? out.applied : undefined;
      if (applied === false) console.warn(`[mini] pop-out handoff ${e.seq} to ${ctx.itemId} failed in the app; the next document gets it again`, out?.error);
      h.settle(e.seq, doc, applied === true ? "applied" : applied === false ? "failed" : "received");
    });
  }
}
/** A legacy document answers on receipt; past this its event counts as handed out (it is never posted to it again). */
const POP_HANDOFF_ACK_MS = 15_000;
/** A capable document answers once the app applied the handoff (a move can wait on a page load); a timeout settles nothing. */
const POP_HANDOFF_APPLY_MS = 10 * 60_000;

/** The handoff hooks of this pop-out's own app frame (`AppFrame` `handoff`), or undefined for any other frame. */
export function popFrameHandoff(itemId: string): FrameHandoff | undefined {
  const t = popTarget();
  if (!t || t.appId === CORE || t.itemId !== itemId) return undefined;
  const h = popHandoffFor(itemId);
  let ctx: FrameCtx | undefined;
  return {
    begin: (capable) => h.begin(capable),
    ready: (c) => { ctx = c; flushPopHandoff(h, c); },
    done: (id, ok) => h.done(id, ok),
    // A consumer that subscribed after the document's hello: what was held back from it (moves) can go out now.
    mode: (complete) => { h.mode(complete); if (ctx) flushPopHandoff(h, ctx); },
  };
}

/** Test seam: forget this window's controller (a reloaded shell makes a new one from its store). */
export function resetPopHandoffForTests() { popHandoff = undefined; }

/** Exposed as `window.__MINI_SHELL__.popParams` inside pop-out windows: deliver warm `params` to this pop-out's view. */
export function receivePopParams(params: unknown): boolean {
  const t = popTarget();
  if (!t) return false;
  if (t.appId !== CORE) {
    const h = popHandoffFor(t.itemId);
    const r = h.accept(params);
    if (!r.ok) { toast(r.error, { icon: "warn" }); return false; }
    // Not ready (loading, or a new document between its hello and its init): AppFrame drains the queue after init.
    const ctx = frameById(t.itemId);
    if (ctx?.ready) flushPopHandoff(h, ctx);
  }
  popParamsOverride.value = { seq: ++popParamsSeq, params };
  return true;
}

/** Open or update a core page, optionally with a sub-route ("settings", "accounts"). */
export function openCore(page: string, sub = "", params: Record<string, unknown> = {}) {
  route.value = sub ? `${page}/${sub}` : page;
  return openView({ appId: CORE, viewId: page, params: { sub, ...params } });
}
export function navigate(r: string) { const [p = "", ...rest] = r.split("/"); openCore(p, rest.join("/")); }

/** Set by the frame (Panes.tsx): glides the Agent side column out, then calls back to close it. False: nothing to glide. */
let closeGlide: ((id: string, close: () => void) => boolean) | null = null;
export function setCloseGlide(fn: typeof closeGlide) { closeGlide = fn; }
/** Set by the frame: the next Agent side column to mount was asked for just now, so it glides in. */
let openGlide: (() => void) | null = null;
export function setOpenGlide(fn: typeof openGlide) { openGlide = fn; }
/**
 * Close a view the person asked to close: the Agent side column glides out first (the close itself then lands a moment
 * later); anything else closes at once. Code that needs the layout changed when it returns calls `closeView`.
 */
export function closeViewGlided(id: string) {
  if (closeGlide?.(id, () => { if (findItem(layout.peek(), id)) closeView(id); })) return;
  closeView(id);
}
export function closeView(id: string) {
  const r = lClose(layout.value, id);
  // The last view of a runtime window takes the window with it.
  if (isRuntimeWindow && r.closed.length && !r.layout.items.length) { closeRuntimeWindow(); return; }
  noteClosed(layout.peek(), r.closed);
  viewsClosed(r.closed);
  commit(r.layout, r.closed);
}
/** The names of the apps whose page here holds changes that are not saved, of the views `of` picks. */
function unsavedNames(of: (viewId: string, appId: string) => boolean = () => true): string[] {
  return [...unsavedViews.peek()].filter(([id, appId]) => of(id, appId)).map(([, appId]) => appById.peek().get(appId)?.manifest.name ?? "this app");
}
/**
 * Before something that ends the pages of this window (state/unsaved.ts): with changes in them that are not saved, the person is asked,
 * and `go` runs on their press. False when there is nothing to ask: the caller goes on. `also` is what else the same press would end.
 */
export function askUnsaved(kind: EndKind, go: () => void, o: { of?: (viewId: string, appId: string) => boolean; also?: { body: string; list?: readonly string[] } | null } = {}): boolean {
  const names = unsavedNames(o.of);
  if (!names.length) return false;
  const q = unsavedQuestion(kind, names);
  confirmDlg.value = {
    ...q, ...(o.also ? { body: `${q.body} ${o.also.body}`, list: o.also.list } : {}), run: go,
    // The window's own close button and Quit asked for this: they ask again the next time.
    cancel: () => { if (unsavedViews.peek().size) postWindowOp("unsaved", true); },
  };
  return true;
}
/** Close and stop the app. Stopping ends its access too, so what is not saved could not be saved after it: that is asked first. */
export function closeApp(appId: string) {
  if (!askUnsaved("stop", () => stopApp(appId), { of: (_, id) => id === appId })) stopApp(appId);
}
/** Apps told to save, on their way out. */
const stopping = new Set<string>();
/** What an app's pages still send once it is stopped is refused, their last save too: they are told to save first, and get the time a hidden view gets. */
function stopApp(appId: string) {
  if (stopping.has(appId)) return;
  if (!hooks.saveNow(appId)) { endApp(appId); return; }
  stopping.add(appId);
  setTimeout(() => { stopping.delete(appId); endApp(appId); }, DISCARD_GRACE_MS);
}
function endApp(appId: string) {
  let l = layout.value;
  const closed: ViewItem[] = [];
  for (const i of layout.value.items.filter((x) => x.appId === appId)) { const r = lClose(l, i.id); l = r.layout; closed.push(...r.closed); }
  batch(() => {
    islands.value = applyIsland(islands.value, { appId, state: "rest" });
    hiddenFrames.value = hiddenFrames.value.filter((h) => h.appId !== appId);
    viewsClosed(closed, appId);
    commit(l, closed);
  });
  // The views are gone; now the host ends what the app is still doing (worker calls, terminals) and revokes its tokens.
  const name = appById.value.get(appId)?.manifest.name ?? "App";
  // Native pages (the Browser's) draw above the shell, so one left behind would cover the window with nothing to close it: once the app can
  // no longer make new ones (its tokens are revoked), the desktop closes every page it still has, whichever view owned it.
  const closePages = () => postDesktop({ type: "app.stopped", appId });
  api.stopApp(appId)
    .then(() => { closePages(); toast(`${name} stopped.`); void refreshSessions(); })
    .catch((e) => { closePages(); failToast(e, { lead: `${name} closed, but it could not be stopped: ` }); });
}
export async function refreshSessions() {
  try { sessions.value = await api.sessions(); } catch { /* older host or offline: no sessions */ }
}
/** A pane the person closed: what it showed, the workspace and column it was in, and whether another pane showed the same. */
interface ClosedPane { ws: string; item: ViewItem; index: number; twin: boolean; /** The columns as they stood, for its share of the width. */ cols?: readonly ViewItem[] }
/** The panes closed in this window, the newest last, for `reopenPane`. Not kept: the next start brings its own layout back. */
export const closedPanes = signal<readonly ClosedPane[]>([]);
const CLOSED_MAX = 10;
const showsSame = (l: ShellLayout, i: ViewItem) => l.items.some((x) => x.id !== i.id && x.appId === i.appId && x.viewId === i.viewId);
function noteClosed(before: ShellLayout, closed: readonly ViewItem[]) {
  const ws = activeWorkspaceId.peek(), slots = columnSlots(before);
  const fresh = closed.filter((i) => !isOtherItem(i) && !(i.appId === CORE && i.viewId === "onboarding"))
    .map((item) => ({ ws, item, index: Math.max(0, slots.findIndex((s) => s?.id === item.id)), twin: showsSame(before, item), cols: columns(before) }));
  if (fresh.length) closedPanes.value = [...closedPanes.peek(), ...fresh].slice(-CLOSED_MAX);
}
/** The closed pane `reopenPane` would bring back now: of this workspace, its app still here, and not back already some other way. */
export const closedPane = computed<ClosedPane | null>(() => {
  const l = layout.value, ws = activeWorkspaceId.value;
  return closedPanes.value.filter((c) => c.ws === ws && available(c.item) && (c.twin || !showsSame(l, c.item))).at(-1) ?? null;
});
/** Bring back the pane closed last, in the column it had when there is room for it. Its name, or null when there is none. */
export function reopenPane(): string | null {
  const c = closedPane.peek();
  if (!c) return null;
  closedPanes.value = closedPanes.peek().filter((x) => x !== c);
  const { item, index } = c, l = layout.peek();
  const params = restingParams(item.appId, item.params), what = { appId: item.appId, viewId: item.viewId, ...(params === undefined ? {} : { params }) };
  const newInstance = showsSame(l, item);
  if (item.slot !== "pane") return batch(() => {
    const id = openView({ ...what, slot: item.slot, newInstance });
    if (id && item.slot === "dock" && item.size) commit(setDockHeight(layout.peek(), item.size), [], id);
    return id && itemTitle(item).app;
  });
  const slots = columnSlots(l), n = columns(l).length;
  const at = slots.includes(null) ? { column: slots[index] === null ? index : slots.indexOf(null) } : n && n < maxPanes.peek() ? { index: Math.min(index, n) } : {};
  return batch(() => {
    const id = openView({ ...what, slot: "pane", newInstance, ...at });
    const now = layout.peek(), size = id && columns(now).length > n ? sizeAgain(c, columns(now).filter((x) => x.id !== id)) : undefined;
    if (size) commit({ ...now, items: now.items.map((i) => (i.id === id ? { ...i, size } : i)) }, [], id);
    return id && itemTitle(item).app;
  });
}
/** The width a pane comes back at beside `others`: its own while they kept theirs, else the share of the row it had. */
function sizeAgain({ item, cols = [] }: ClosedPane, others: readonly ViewItem[]): number | undefined {
  if (!cols.some((c) => c.size)) return undefined;
  if (item.size && others.every((o) => cols.find((c) => c.id === o.id)?.size === o.size)) return item.size;
  const was = weights([...cols]), sum = was.reduce((a, b) => a + b, 0), own = was[cols.findIndex((c) => c.id === item.id)];
  return own && sum > own ? (own / (sum - own)) * weights([...others]).reduce((a, b) => a + b, 0) : undefined;
}
/** The panes as they stood before there were fewer of them, and which ones were left: more panes again brings the others back, as they were. */
let folded: { ws: string; before: ShellLayout; left: string } | null = null;
const paneIds = (l: ShellLayout) => columns(l).map((i) => i.id).join("\n");
/** `now` with the panes that went out of sight at `before` back in their columns. One that was closed since, or shows elsewhere here, stays away. */
function unfold(before: ShellLayout, now: ShellLayout): ShellLayout {
  const waits = (i: ViewItem) => available(i) && !now.items.some((x) => x.appId === i.appId && x.viewId === i.viewId && !findItem(before, x.id))
    && (i.appId === CORE || hooks.reuseFrame(i.appId, i.viewId, i.id) === i.id);
  const panes = columns(before).flatMap((i) => {
    const here = findItem(now, i.id);
    return here ? [{ ...here, size: i.size, ...(i.col === undefined ? {} : { col: i.col }) }] : waits(i) ? [i] : [];
  });
  return { ...now, mode: before.mode, items: [...panes, ...now.items.filter((i) => i.slot !== "pane")] };
}
/**
 * Show this many columns. More of them again after fewer brings back the panes that went, while nothing else was opened or closed there
 * meanwhile. `empty`: the caller fills the new column itself.
 */
export function setMode(mode: Mode, empty = false) {
  const now = layout.peek(), ws = activeWorkspaceId.peek();
  const was = folded?.ws === ws && folded.left === paneIds(now) ? folded : null;
  const r = lSetMode(was && !empty && mode > now.mode ? unfold(was.before, now) : now, mode, focusedId.peek());
  const closed = r.closed.filter((i) => findItem(now, i.id)), before = was && !empty ? was.before : now;
  folded = columns(r.layout).length < columns(before).length ? { ws, before, left: paneIds(r.layout) } : null;
  noteClosed(now, closed);
  commit(r.layout, closed);
}
/** The empty column `index` goes, and the panes beside it take its room. */
export function closeEmptyPane(index: number) { commit(closeSlot(layout.value, index)); }
/** A swap must not put the displaced view in a slot it does not declare. */
const canHold = (i: ViewItem, s: ViewItem["slot"]) => slotsOf(i).includes(s);
export function moveItem(id: string, to: MoveTarget) { rearrange(moveView(layout.value, id, to, canHold)); }
export function setLayout(next: ShellLayout) { commit(next); }

// ---- Layout undo (state/layoutHistory.ts). Only arrangement changes record; resizes, opens and closes do not.
export const layoutHistory = signal<LayoutHistory>(emptyHistory);
/** Remember the arrangement on screen before an arrangement change, so `undoLayout` can return to it. */
export function recordLayout() { layoutHistory.value = pushLayout(layoutHistory.peek(), layout.peek()); }
/** Show the views in another order or place, as one step to undo. A move that changed nothing leaves none: Undo would seem to do nothing. */
function rearrange(next: ShellLayout, focus?: string) {
  if (!sameLayout(next, layout.peek())) recordLayout();
  commit(next, [], focus);
}
export const canUndoLayoutChange = computed(() => canUndoLayout(layoutHistory.value));
/** Put back the arrangement from before the last change. Views closed since are dropped from it. False when there is nothing to undo. */
/**
 * Called with the history about to be undone, before `undoLayout` puts the arrangement back: a change that also touched
 * something besides the panes (Zoom out to the desk moving a pane between rooms) undoes that part in the same step.
 */
export const layoutUndoTaps = new Set<(h: LayoutHistory) => void>();
export function undoLayout(): boolean {
  const before = layoutHistory.peek();
  const r = popLayout(before);
  if (!r) return false;
  for (const tap of layoutUndoTaps) { try { tap(before); } catch { /* a tap never blocks the undo */ } }
  layoutHistory.value = r.history;
  const prev = prune(r.layout, available);
  const focus = findItem(prev, focusedId.peek())?.id ?? columns(prev)[0]?.id ?? null;
  commit(prev, [], focus);
  return true;
}
/**
 * Undo one layout change the way every Undo a person presses should (Kin round one hundred and twenty-three): a step that
 * registered in `layoutUndoFirst` and knows the change about to be undone is its own (a Browser tab a Kin press moved to a new
 * view, while that press's toast is up) goes first and puts the panes back itself, so the result is its promise (true once it
 * put them back); otherwise `undoLayout` as before. "Undo layout change", the desk's own Undo and the toasts that step back
 * whatever change is last all call this, so each brings the tab back once and none sends anything twice.
 */
export function undoLayoutStep(): Promise<boolean> | boolean {
  return takeLayoutUndo() ?? undoLayout();
}
/** Longest name the "Opened … in a pane" toast shows before it is cut with an ellipsis. */
const OPENED_NAME_MAX = 80;
/** How long the "Opened … in a pane" toast keeps its Undo (ms). */
export const OPENED_UNDO_MS = 10_000;

/**
 * An app opens one of its views (or a Mini page) and names what opens (`openView` with `undoName`, AGT-11): open it as
 * `openView` does, then say "Opened “name” in a pane". When the open put a new pane on screen the toast offers Undo,
 * which puts the panes back as they were, only while that pane is still there and no other layout change was made
 * since (an Undo never steps back a change made after it). Re-focusing a pane already open has no Undo.
 */
export function openViewUndoable(req: OpenRequest, name: string, from?: string): string | null {
  const before = layout.peek();
  const id = openView(req);
  const after = layout.peek();
  if (!id || sameLayout(before, after)) return id;
  const shown = name.length > OPENED_NAME_MAX ? `${name.slice(0, OPENED_NAME_MAX - 1)}…` : name;
  const text = `Opened “${shown}” in a pane`;
  const added = !before.items.some((i) => i.id === id) && after.items.some((i) => i.id === id && i.slot === "pane");
  if (!added) {
    toast(text, { icon: "check", ...(from ? { from } : {}) });
    return id;
  }
  layoutHistory.value = pushLayout(layoutHistory.peek(), before);
  const mark = layoutHistory.peek();
  toast(text, {
    icon: "check", action: "Undo", undo: true, ttl: OPENED_UNDO_MS, ...(from ? { from } : {}),
    onAction: () => {
      const still = layout.peek().items.some((i) => i.id === id && i.slot === "pane");
      if (!still || layoutHistory.peek() !== mark) { toast("The panes changed since, so nothing was put back.", { icon: "warn" }); return; }
      undoLayout();
    },
  });
  return id;
}

/**
 * "Restore default layout": the arrangement a fresh profile gets (one pane, no dock), with every open view kept as a
 * hidden column rather than closed (see `restoreDefaultLayout`). Undoable. Returns how many views stayed open out of sight.
 */
export function restoreDefaultArrangement(): { changed: boolean; kept: number } {
  const next = restoreDefaultLayout(layout.value, focusedId.value);
  if (sameLayout(next, layout.value)) return { changed: false, kept: hiddenAfterRestore(next) };
  recordLayout();
  commit(next, [], columns(next)[0]?.id);
  return { changed: true, kept: hiddenAfterRestore(next) };
}
/**
 * Show the home page (docs/design/home.md): the panes and the dock go out of sight, as when another app opens over them, so every
 * app stays open and its row brings it back as it was left. Undoable. False when the page is already all there is.
 */
export function goHome(): boolean {
  const l = layout.value;
  const stays = (i: ViewItem) => i.slot === "sidebar-panel";
  const away = l.items.filter((i) => !stays(i));
  if (isRuntimeWindow || !away.length) return false;
  recordLayout();
  commit({ ...l, mode: 1, items: l.items.filter(stays) }, away, null);
  return true;
}
/** True when "Restore default layout" would change nothing: the arrangement is already the default. */
export const layoutIsDefault = (): boolean => sameLayout(restoreDefaultLayout(layout.value, focusedId.value), layout.value);
/**
 * Replace the whole arrangement in one step (a saved layout, an arrangement preset): the views it drops are closed like
 * any closed view (recents, frame keep-alive), and `focus` takes the focus.
 */
export function replaceLayout(next: ShellLayout, closed: readonly ViewItem[] = [], focus?: string | null) {
  const clean = prune(next, i => !isTeamFrameReader(i.appId, i.viewId));
  const dropped = closed.filter(i => !isTeamFrameReader(i.appId, i.viewId));
  recordLayout();
  if (dropped.length) viewsClosed(dropped);
  commit(clean, dropped, clean !== next && focus && !findItem(clean, focus) ? undefined : focus);
}
/** A new view id for this window (a runtime window's ids name the window). */
export function newItemId(): string { return isRuntimeWindow ? runtimeItemId() : newId(); }
/** Reorder: put a view at column `index`, shifting the others (magnetic-layout-and-runtimes.md § 3.2). */
export function insertItem(id: string, index: number) { rearrange(insertView(layout.value, id, index, maxPanes.value, canHold), id); }
export function swapItems(i: number, j: number) { rearrange(swapColumns(layout.value, i, j)); }
/** A layout preset (§ 3.3). `focus` closes the other columns; they reach recents like any closed view. */
export function presetLayout(p: Preset) {
  const r = applyPreset(layout.value, p, focusedId.value);
  if (r.layout === layout.value) return;
  recordLayout();
  if (r.closed.length) viewsClosed(r.closed);
  commit(r.layout, r.closed, r.id);
}
export function dockSpan(span: "first" | "all") { commit(setDockSpan(layout.value, span)); }
/** How many times a grip came to rest on a detent (the layout lab's step 3 watches this). */
export const detentCaught = signal(0);
/** How many merges this window took, and the views of the last one (they animate in from that edge). */
export const absorbCount = signal(0);
export const lastAbsorbed = signal<{ ids: string[]; from: "left" | "right" | "dock" | "side" } | null>(null);
/** The other windows that hold views (filled once this window joined the bus; empty before). */
export const peerWindows = signal<RuntimePeer[]>([]);
/**
 * This window's own title as it tells the other windows (the window switcher shows it), set with each publish; empty before
 * this window joined the bus. Kin round one hundred and fifty: a window that shares it is not named.
 */
export const selfWindowTitle = signal("");
export function openBeside(id: string) {
  const it = findItem(layout.value, id);
  if (!it) return;
  // A Browser pane's launch params can transfer ownership of a live tab. Never replay that transfer.
  const params = it.appId === BROWSER_APP_ID && it.viewId === "main" ? undefined : it.params;
  openView({ appId: it.appId, viewId: it.viewId, placement: "beside", newInstance: true, params });
}
/**
 * The Agent button (flow SHL-07): open the Agent's panel view as a pane on the right of what is open. In front of a Browser
 * page the Browser then hands the open panel that page (`browser.askAgent`): the panel does not wait for it, so it moves with
 * the press. Pressed again, close it wherever it is (state/agentPanel.ts).
 */
export function toggleAgentPanel() {
  const ag = agentApp.value;
  if (!ag) { toast("Install an agent app to use the side panel.", { icon: "agent" }); return; }
  const step = agentPanelStep(layout.value, { id: ag.id, views: ag.manifest.views }, focused.peek(), BROWSER_APP_ID);
  if (step.kind === "close") { closeViewGlided(step.id); return; }
  dropQuietOpens(ag.id);
  openGlide?.();
  if (step.kind === "page") {
    const { itemId, viewId } = step;
    if (viewId) {
      openView({ appId: ag.id, viewId, slot: "pane", placement: "beside" });
      // The Browser asks for the panel with the page: that goes to the one that is open, and opens nothing once it was closed again.
      expectQuietOpen(ag.id, viewId, Date.now(), PAGE_FOR_AGENT_MS);
    }
    void import("../frame/appCommand").then((m) => m.notifyView(itemId, "browser.askAgent")).catch(() => {});
  } else openView({ appId: ag.id, ...(step.viewId ? { viewId: step.viewId } : {}), slot: "pane", placement: "beside" });
}
/** How long the Browser has to hand its page to a panel that is open already. */
const PAGE_FOR_AGENT_MS = 3000;
/** The Agent is on screen, in the sidebar panel or a column: the band's button reads it (pressed, "Close agent panel"). */
export const agentPanelOpen = computed(() => { const ag = agentApp.value; return !!ag && agentShown(layout.value, ag.id); });
export function setSidePanel(id: string) {
  const it = findItem(layout.value, id);
  if (!it) return;
  moveItem(id, { slot: "sidebar-panel" });
}
export const sidePanelItem = computed(() => sidePanelOf(layout.value) ?? null);
export const dockItem = computed(() => dockOf(layout.value) ?? null);

/** What a pop-out is titled: the app's name (a core page's own title). */
function popTitle(appId: string, viewId: string): string {
  return appId === CORE ? pageTitle(viewId) : appById.value.get(appId)?.manifest.name ?? appId;
}

/** The open view that `popOut` moves: the focused one if it matches, else the first with the same view and params. */
function itemToMove(v: { appId: string; viewId: string; params?: unknown }): ViewItem | undefined {
  const same = (i: ViewItem) => i.appId === v.appId && i.viewId === v.viewId && JSON.stringify(i.params ?? null) === JSON.stringify(v.params ?? null);
  const f = focused.value;
  return f && same(f) ? f : layout.value.items.find(same);
}

/** The id of a new item in a runtime window: `pop_<windowId>.<itemId>` on the desktop, so native pages find the window. */
function runtimeItemId(): string { return popFrameId("", "", desktopWindowId(), newId()); }

/** Close this runtime window and forget its stored layout. */
export function closeRuntimeWindow() {
  if (isRuntimeWindow && !askUnsaved("window", endRuntimeWindow)) endRuntimeWindow();
}
function endRuntimeWindow() {
  windowClosing = true;
  clearTimeout(saveTimer); saveTimer = undefined;
  dropRuntimeLayout(runtime.peek().id);
  closeThisWindow();
}

/** Views left for another window: not closed (no recents), their frames end here, their handoff goes with them. */
/**
 * Views moving between this window and another, for whoever follows a pane across windows (state/seamTether.ts, Living
 * seams' tether): `left` with the items that went (`letGo`), `came` with the items they arrived as (`absorbViews`, a
 * pop-out's Move back in main.tsx). Called after the move; a listener must not change the layout.
 */
export const paneMoves: { left: ((items: readonly ViewItem[]) => void)[]; came: ((items: readonly ViewItem[]) => void)[] } = { left: [], came: [] };
/** Tell `paneMoves.came` that the views now at `ids` came from another window. */
export function viewsCameBack(ids: readonly string[]): void {
  const items = ids.map((id) => findItem(layout.peek(), id)).filter((i): i is ViewItem => !!i);
  if (items.length) for (const f of paneMoves.came) f(items);
}

/** Views that moved out of Mini (Fledge, state/fledge.ts): they leave this window as in a tear-off, not as a close (no recents). */
export function letGoViews(ids: readonly string[]): void {
  letGo(ids.map((id) => findItem(layout.value, id)).filter((i): i is ViewItem => !!i));
}

function letGo(items: readonly ViewItem[]) {
  const still = items.filter((i) => findItem(layout.value, i.id));
  if (!still.length) return;
  for (const f of paneMoves.left) f(still);
  viewsClosed(still);
  batch(() => {
    const t = { ...titles.value };
    for (const i of still) delete t[i.id];
    titles.value = t;
    runtime.value = releaseHandoff(runtime.value, still);
    commit(release(layout.value, still.map((i) => i.id)));
  });
}

/**
 * Take views another window sent (magnetic-layout-and-runtimes.md § 2.5). Returns the indexes accepted: free columns
 * are filled, then an empty dock; the rest is refused and stays where it was. Nothing here is ever closed for them.
 * `edge: "side"` places one view in the sidebar panel instead, when that is free and the view declares the slot.
 * `edge: "top"` places one view in the strip under the top bar (state/bandDock.ts), when that is empty.
 */
export function absorbViews(m: AbsorbMsg): number[] {
  if (windowClosing || boot.value.state !== "ready") return [];
  if (m.edge === "top") {
    // The strip under the top bar: the main window only, one app view, and only while it is empty.
    if (windowMode.kind !== "main") return [];
    const k = m.views.findIndex((v) => v.appId !== CORE && (appById.value.get(v.appId)?.enabled ?? false));
    const v = m.views[k];
    return v && setBandDock({ appId: v.appId, viewId: v.viewId, params: v.params, title: v.handoff?.title }) ? [k] : [];
  }
  const ok = m.views.map((v, k) => ({ v, k })).filter(({ v }) => v.appId === CORE || (appById.value.get(v.appId)?.enabled ?? false))
    // The sidebar panel takes only a view that declares it, and only in a window that has one (`slotsOf`).
    .filter(({ v }) => m.edge !== "side" || slotsOf({ id: "", appId: v.appId, viewId: v.viewId, slot: "pane" }).includes("sidebar-panel"));
  if (!ok.length) return [];
  const r = absorb(layout.value, ok.map((x) => x.v), m.edge, maxPanes.value, isRuntimeWindow ? runtimeItemId : newId);
  if (!r.accepted.length) return [];
  batch(() => {
    // The title a view had over there shows until its frame says its own.
    const t = { ...titles.value };
    r.accepted.forEach((a, n) => { const h = ok[a].v.handoff, id = r.ids[n]; if (h?.title && !t[id]) t[id] = { title: h.title, ...(h.subtitle ? { subtitle: h.subtitle } : {}) }; });
    titles.value = t;
    runtime.value = absorbHandoff(runtime.value, r.accepted.map((a) => ok[a].v));
    commit(r.layout, [], r.ids[r.ids.length - 1]);
    const first = findItem(r.layout, r.ids[0] ?? "");
    lastAbsorbed.value = { ids: r.ids, from: first?.slot === "dock" ? "dock" : first?.slot === "sidebar-panel" ? "side" : m.edge === "left" ? "left" : "right" };
    absorbCount.value++;
  });
  viewsCameBack(r.ids);
  return r.accepted.map((a) => ok[a].k);
}

/** The views another window was asked to take and has not answered for: asked again, it would show them twice. */
const underway = new Set<string>();
const UNDERWAY = "This view is on its way to the other window.";
/**
 * Send views to another window and remove the ones it took. A view is never in zero windows: it leaves here only
 * after the other window said it has it. `closeSource` (a merge) closes this runtime window once nothing is left.
 */
export async function sendViews(ids: readonly string[], to: string, edge: AbsorbEdge = "auto", o: { closeSource?: boolean; quiet?: boolean } = {}): Promise<SendResult> {
  const open = ids.map((id) => findItem(layout.value, id)).filter((i): i is ViewItem => !!i);
  const items = open.filter((i) => !underway.has(i.id)).slice(0, MAX_TRANSFER_VIEWS);
  if (!items.length) return { accepted: [], ...(open.length ? { reason: UNDERWAY } : {}) };
  const stays = staysForUnsaved(items, o.quiet);
  if (stays) return { accepted: [], reason: stays };
  const views = items.map((i) => toTransfer(hooks.shownAs(i), titles.value[i.id]));
  if (views.some((v) => !transferFits(v))) {
    const reason = "This view has too much open in it to move to another window.";
    if (!o.quiet) toast(reason, { icon: "warn" });
    return { accepted: [], reason };
  }
  const whole = isRuntimeWindow && o.closeSource === true && items.length === layout.value.items.length;
  const bus = runtimeBus();
  for (const i of items) underway.add(i.id);
  let r: SendResult;
  try { r = await bus.send({ to, edge, views }); } finally { for (const i of items) underway.delete(i.id); }
  const moved = r.accepted.map((k) => items[k]).filter((i): i is ViewItem => !!i);
  letGo(moved);
  if (!o.quiet) {
    if (!moved.length) toast(r.reason ?? "The other window has no room. Nothing was moved.", { icon: "warn" });
    else if (moved.length < items.length) toast("The other window is full. The rest stayed here.", { icon: "warn" });
  }
  if (whole && moved.length === items.length && !layout.peek().items.length && !windowClosing) {
    closeRuntimeWindow();
    // The native close path can return focus to main even when the merge landed in another pop-out.
    if (isDesktop() && to !== "main") bus.focus(to);
  }
  return r;
}

/** A view that holds changes that are not saved stays where it is: in another window it starts again, from what was saved. Says so. */
export function staysForUnsaved(items: readonly ViewItem[], quiet = false): string | null {
  const ids = new Set(items.map((i) => (isOtherItem(i) ? innerIdOf(i.id) : i.id)));
  const names = unsavedNames((id) => ids.has(id));
  if (!names.length) return null;
  const why = unsavedStays(names);
  if (!quiet) toast(why, { icon: "warn" });
  return why;
}

/** Merge everything this window shows into another window. */
export function mergeAllInto(to: string, edge: AbsorbEdge = "auto") {
  return sendViews(layout.value.items.filter((i) => i.slot !== "sidebar-panel").map((i) => i.id), to, edge, { closeSource: true });
}
/**
 * "Dock in main window's sidebar": hand one view to the main window's sidebar panel. Says why in plain words when
 * the panel is taken or the view cannot sit there; the view then stays here.
 */
export async function dockInMainSidebar(id: string): Promise<boolean> {
  const r = await sendViews([id], "main", "side", { closeSource: true, quiet: true });
  if (r.accepted.length) return true;
  toast(r.reason ?? SIDE_TAKEN, { icon: "warn" });
  return false;
}
/** "Dock under main window's top bar": hand one view to the strip under the main window's top bar. */
export async function dockInMainTopBar(id: string): Promise<boolean> {
  const r = await sendViews([id], "main", "top", { closeSource: true, quiet: true });
  if (r.accepted.length) return true;
  toast(r.reason ?? TOP_TAKEN, { icon: "warn" });
  return false;
}
const SIDE_TAKEN = "The main window's sidebar panel is in use. Close what is there, then try again.";
const TOP_TAKEN = "The main window's top bar already holds a view. Remove it there, then try again.";
/** A one-view window whose app holds changes that are not saved keeps it. Says so. */
export function popStays(): boolean {
  const names = unsavedNames();
  if (names.length) toast(unsavedStays(names), { icon: "warn" });
  return names.length > 0;
}
/**
 * From a one-view window (frame/PopWindow.tsx): hand its view to the main window's sidebar panel or top bar, and close
 * this window once the main window has it. Refused, the view stays here and a toast says why.
 */
export async function dockPopInMain(v: ViewTransfer, edge: "side" | "top"): Promise<boolean> {
  if (popStays()) return false;
  if (!transferFits(v)) { toast("This view has too much open in it to move to another window.", { icon: "warn" }); return false; }
  const r = await runtimeBus().send({ to: "main", edge, views: [v] });
  if (r.accepted.length) { closeThisWindow(); return true; }
  toast(r.reason ?? (edge === "side" ? SIDE_TAKEN : TOP_TAKEN), { icon: "warn" });
  return false;
}
/** Whether this view declares the sidebar panel slot (in any window; `slotsOf` hides it in a runtime window). */
export function declaresSidebarPanel(item: Pick<ViewItem, "appId" | "viewId">): boolean {
  return item.appId !== CORE && !!appById.value.get(item.appId)?.manifest.views.find((v) => v.id === item.viewId)?.slots?.includes("sidebar-panel");
}
/** Ask another window to send everything it shows here. */
export function attachHere(windowId: string, edge: AbsorbEdge = "auto") { runtimeBus().pull(windowId, edge); }

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** The rest of a torn-off group follows once the new window's shell is up. */
async function sendWhenReady(items: readonly ViewItem[], to: string) {
  for (let k = 0; k < 3; k++) {
    const left = items.filter((i) => findItem(layout.value, i.id));
    if (!left.length) return;
    await sleep(700);
    await sendViews(left.map((i) => i.id), to, "right", { quiet: true });
  }
  if (items.some((i) => findItem(layout.value, i.id))) toast("Some views stayed here: the new window did not take them.", { icon: "warn" });
}

/** Browsers let a page open a window only right after a press in it. An app's press does not count here, so the note offers one that does. */
const windowBlocked = (again: () => void) => toast("Your browser blocked the new window.", { icon: "warn", action: "Open it", onAction: again });

/**
 * Tear views off into a new window with a new runtime (desktop: a native window; `mini serve`: a browser popup).
 * A move: the views leave this window once the new one is up, and start again there (what an app saved in the host
 * is still there). False when it could not start; failures are said in plain words.
 */
export function tearOff(ids: readonly string[]): boolean {
  const items = ids.map((id) => findItem(layout.value, id)).filter((i): i is ViewItem => !!i).slice(0, MAX_TRANSFER_VIEWS).map((i) => hooks.shownAs(i));
  const first = items[0];
  if (!first) return false;
  if (isRuntimeWindow && items.length >= layout.value.items.length) { toast("This view is already in its own window."); return false; }
  if (staysForUnsaved(items)) return false;
  if (items.some((i) => !paramsFit(i.params))) { toast("This view has too much open in it to move into a new window.", { icon: "warn" }); return false; }
  const rest = items.slice(1);
  if (isDesktop()) {
    if (!windowsSupported()) { toast("This version of the Mini window cannot open extra windows. Update Mini and try again.", { icon: "warn" }); return false; }
    void openNativeWindow({ appId: first.appId, viewId: first.viewId, params: first.params, title: popTitle(first.appId, first.viewId) }).then((r) => {
      if (!r.ok) { toast(r.error, { icon: "warn" }); return; }
      letGo([first]);
      if (rest.length) void sendWhenReady(rest, r.windowId);
    });
    return true;
  }
  let url = popUrl(location.origin, first), name = "_blank";
  if (rest.length) {
    // A group: the new window reads its layout from this device's storage (`/?runtime=<id>`).
    const id = newRuntimeId();
    const cols = items.filter((i) => i.slot !== "dock").map((i) => ({ ...i, slot: "pane" as const, size: undefined }));
    saveRuntimeLayout(id, { mode: Math.max(1, Math.min(3, cols.length)) as Mode, items: [...cols.slice(0, 3), ...items.filter((i) => i.slot === "dock").slice(0, 1)] });
    url = runtimeUrl(location.origin, id); name = `mini-${id}`;
  }
  const w = window.open(url, name, "popup,width=980,height=700");
  if (!w) { windowBlocked(() => { tearOff(ids); }); return false; }
  if (!rest.length) {
    try { const wk = new URL(url).searchParams.get("window"); if (wk) registerWebPop(wk, first.appId, first.viewId, w as never); } catch { /* ignore */ }
  }
  letGo(items);
  return true;
}

/**
 * Open a view in its own window. Unless `keep`, this is a *move* (`tearOff`): the pane that showed the view leaves
 * once the window is up, so the view lives in one place. With `keep` (an app asked for slot `window`) nothing moves.
 */
export function popOut(v: { appId: string; viewId: string; params?: unknown; newInstance?: boolean; instance?: string }, o: { keep?: boolean; onMissing?: () => void } = {}) {
  if (isTeamFrameReader(v.appId, v.viewId)) return;
  const from = o.keep ? undefined : itemToMove(v);
  if (from) { tearOff([from.id]); return; }
  if (!paramsFit(v.params)) { toast("This view has too much open in it to move into a new window.", { icon: "warn" }); return; }
  if (isDesktop()) {
    if (!windowsSupported()) { toast("This version of the Mini window cannot open extra windows. Update Mini and try again.", { icon: "warn" }); return; }
    void openNativeWindow({ appId: v.appId, viewId: v.viewId, params: v.params, newInstance: v.newInstance, instance: v.instance, title: popTitle(v.appId, v.viewId) }).then((r) => {
      if (!r.ok) {
        if (r.error === "pop_not_found" && o.onMissing) o.onMissing();
        else toast(r.error, { icon: "warn" });
      }
    });
    return;
  }
  const u = popUrl(location.origin, v);
  const w = window.open(u, "_blank", "popup,width=980,height=700");
  if (!w) { windowBlocked(() => popOut(v, o)); return; }
  try { const wk = new URL(u).searchParams.get("window"); if (wk) registerWebPop(wk, v.appId, v.viewId, w as never); } catch { /* ignore */ }
}

/** A runtime window opens another workspace's view through the host (the main window handles `view.open`). */
export function forwardOpen(req: OpenRequest) {
  const viewId = req.viewId ?? (req.appId === CORE ? "settings" : appById.value.get(req.appId)?.manifest.views.find(v => !isTeamFrameReader(req.appId, v.id))?.id);
  if (!viewId) return;
  api.openViewAs(shellToken(), { appId: req.appId, viewId, slot: req.slot, instance: req.instance, newInstance: req.newInstance, params: req.params, ...(req.context ? { context: req.context } : {}) }).catch((e) => failToast(e));
}

/** Store `l` as another workspace's layout (it shows when that workspace is switched to). The open one is not touched. */
export const writeWorkspaceLayout = (workspace: string, l: ShellLayout): Promise<void> => writeWorkspaceStoredLayout(workspace, toLayout(l));

/** A workspace's saved layout as stored (the one on screen for the open workspace), or null when it has none or it cannot be read. */
export async function readWorkspaceLayout(workspace: string): Promise<Layout | null> {
  if (contexts.peek()?.active?.workspace === workspace) return toLayout(layout.peek());
  const rsid = layoutScope();
  const local = rsid ? ls.get<Layout | null>(relayLayoutKey(rsid, workspace), null) : null;
  return local ?? (await api.layout(workspace).catch(() => null));
}

/** Store a layout as read by `readWorkspaceLayout` for another workspace (Settings › Workspaces › Add back, flow ACC-08). */
export async function writeWorkspaceStoredLayout(workspace: string, l: Layout) {
  const rsid = layoutScope();
  if (rsid) ls.set(relayLayoutKey(rsid, workspace), l);
  else await api.saveLayout(workspace, l);
  forgetWorkspace(workspace);
}

function layoutWithMovedView(raw: Layout | null, item: ViewItem): Layout {
  const next = lOpen(fromLayout(raw), { appId: item.appId, viewId: item.viewId, slot: item.slot, params: item.params, newInstance: true }, { placement: "beside" });
  if (!next.id || next.closed.length) throw new Error("The destination layout has no room for that view.");
  return toLayout(next.layout);
}

async function insertInHostLayout(workspace: string, item: ViewItem) {
  const path = `/api/v1/layout/versioned?workspace=${encodeURIComponent(workspace)}`;
  for (let attempt = 0; ; attempt++) {
    const snapshot = await req<{ layout: Layout | null; revision: string }>("GET", path);
    if (typeof snapshot?.revision !== "string" || snapshot.layout === undefined) throw new Error("Could not read the destination layout.");
    const next = layoutWithMovedView(snapshot.layout, item);
    try {
      const saved = await req<{ revision: string }>("PUT", path, { revision: snapshot.revision, layout: next });
      if (typeof saved?.revision !== "string") throw new Error("Mini could not confirm the destination layout was saved.");
      return;
    } catch (e) {
      if (!(e instanceof HostError && e.code === "conflict") || attempt >= 3) throw e;
    }
  }
}

async function insertInRelayLayout(session: string, workspace: string, item: ViewItem) {
  const key = relayLayoutKey(session, workspace);
  if (!navigator.locks) throw new Error("This browser cannot safely move views between Relay workspaces.");
  await navigator.locks.request(key, async () => {
    const previous = localStorage.getItem(key);
    const fallback = previous === null ? await api.layout(workspace) : null;
    const stored = previous ?? localStorage.getItem(key);
    const current: Layout | null = stored === null ? fallback : JSON.parse(stored);
    if (!current || typeof current !== "object" || Array.isArray(current)) throw new Error("Could not read the destination layout.");
    localStorage.setItem(key, JSON.stringify(layoutWithMovedView(current, item)));
  });
}

const pendingWorkspaceMoves = new Set<string>();

export async function moveToWorkspace(id: string, targetWorkspace: string, name: string) {
  const source = activeContext.peek();
  const item = findItem(layout.peek(), id);
  if (!source || source.workspace === targetWorkspace || !item || pendingWorkspaceMoves.has(id)) return;
  pendingWorkspaceMoves.add(id);
  try {
    const session = relaySessionId.peek();
    // The stored layout is keyed by the device-local scope (the environment id in a remote window), as everywhere else.
    if (session) await insertInRelayLayout(deviceScope(session), targetWorkspace, item);
    else await insertInHostLayout(targetWorkspace, item);
    forgetWorkspace(targetWorkspace);
    const current = findItem(layout.peek(), id);
    if (sameContext(source, activeContext.peek()) && relaySessionId.peek() === session
        && current?.appId === item.appId && current.viewId === item.viewId && current.slot === item.slot && current.params === item.params) {
      closeView(id);
      toast(`Moved to ${name}.`, { icon: "move" });
    } else {
      toast(`Added to ${name}.`, { icon: "move" });
    }
  } catch (e) { failToast(e); }
  finally { pendingWorkspaceMoves.delete(id); }
}

// ------------------------------------------------------------------ context loading
let loadSeq = 0;
let appsSeq = 0;
let contextLoad: ReturnType<typeof loadActiveContext> | undefined;
const available = (i: ViewItem) => {
  if (isTeamFrameReader(i.appId, i.viewId)) return false;
  if (i.appId === CORE) return true;
  const app = appById.value.get(i.appId);
  return !!app && (app.enabled || !!blockedHostNotice(app));
};

function appsIn(context: Context | undefined): Promise<ShellApp[]> {
  if (!context?.workspace) return api.shellApps();
  const q = new URLSearchParams({ workspace: context.workspace });
  for (const key of ["account", "org", "project"] as const) {
    if (context[key]) q.set(key, context[key]);
  }
  return api.shellApps(q);
}

function applyApps(list: ShellApp[]) {
  appInventoryRefresh.value = undefined;
  noteAppIcons(list);
  apps.value = list;
  setInstalledPacks(list);
  islands.value = pruneIsland(islands.value, (id) => id.startsWith("core") || list.some((a) => a.id === id && a.enabled));
}

async function waitForContextLoad() {
  while (contextLoad) await contextLoad.catch(() => {});
}

export async function refreshApps() {
  // A context load owns its apps and layout together. Refresh the committed context once that load settles.
  await waitForContextLoad();
  const request = ++appsSeq;
  const context = activeContext.peek();
  const current = () => {
    const active = activeContext.peek();
    return request === appsSeq && (context === active || sameContext(context, active));
  };
  appInventoryRefresh.value = { context, kind: "checking" };
  let list: ShellApp[];
  try { list = await appsIn(context); }
  catch (error) {
    if (current()) appInventoryRefresh.value = { context, kind: "unavailable" };
    throw error;
  }
  await waitForContextLoad();
  if (!current()) return;
  batch(() => {
    applyApps(list);
    const pruned = prune(layout.value, available);
    if (pruned !== layout.value) commit(pruned);
  });
}
export async function refreshContexts() { await loadContext(true); }
function applyRequests(list: ApprovalRequest[]) {
  pendingRequests.value = list;
  const ids = new Set(list.map((r) => r.id));
  const kept = [...dismissedRequests.value].filter((i) => ids.has(i));
  if (kept.length !== dismissedRequests.value.size) dismissedRequests.value = new Set(kept);
}
let requestsAsked = 0, requestsShown = 0;
/** Show a list that was asked for in `turn`. Two reads can answer out of turn: an older list never takes away a request that a newer one brought. */
function showRequests(turn: number, list: ApprovalRequest[]) {
  if (turn < requestsShown) return;
  requestsShown = turn;
  batch(() => applyRequests(list));
}
export async function refreshRequests() {
  const turn = ++requestsAsked;
  showRequests(turn, await api.requests("pending"));
}
let requestsFailed = 0;
/** Read the requests that wait, and again until it works: one that nobody is shown waits until it lapses. Offline, the reconnect reads them. */
function refreshRequestsSoon(ms = 60) {
  later("requests", async () => {
    try { await refreshRequests(); requestsFailed = 0; }
    catch (e) {
      if (connection.peek() === "online") refreshRequestsSoon(Math.min(30_000, 1_000 * 2 ** requestsFailed++));
      throw e;
    }
  }, ms);
}
/** The host took the answer to this request. Never fails: when the list can't be read now, the request leaves it all the same, and it is read again. */
export async function requestAnswered(id: string): Promise<void> {
  const turn = ++requestsAsked;
  try { showRequests(turn, await api.requests("pending")); } catch {
    batch(() => applyRequests(pendingRequests.peek().filter((r) => r.id !== id)));
    refreshRequestsSoon(1_000);
  }
}

/** What a runtime window shows first: the layout stored for its runtime (a reload, a torn-off group), else its one seed view. */
function seedRuntimeLayout(reopen: boolean): ShellLayout {
  const search = new URLSearchParams(location.search);
  const own = desktopWindowId() ?? search.get("window") ?? undefined;
  const stored = reopen ? loadRuntimeLayout(runtime.peek().id) : null;
  if (stored) {
    // Items are named after the window they are in (native pages are routed by it).
    const mine = (id: string) => !own || id === `pop_${own}` || id.startsWith(`pop_${own}.`);
    const items = stored.items.filter((i) => i.slot !== "sidebar-panel").map((i) => (mine(i.id) ? i : { ...i, id: runtimeItemId() }));
    if (items.length) return { ...stored, items };
  }
  const seed = windowMode.kind === "runtime" ? windowMode.seed : undefined;
  if (!seed) return emptyLayout();
  const params = urlPopParams(location.search);
  return { mode: 1, items: [{ id: popFrameId(seed.appId, seed.viewId, own), appId: seed.appId, viewId: seed.viewId, slot: "pane", ...(params !== undefined ? { params } : {}) }] };
}

/** Load everything that depends on the active context. */
/** The first context load of this window is the launch: only it can be a restore or a first run. */
let firstRunHandled = false;

/**
 * "Skip for now" was pressed and nothing of the person's own is open yet: the goals come back at every launch until something is.
 * Only that press sets it, so somebody who already uses Mini never has it.
 */
const FIRST_GOALS_WAIT = "mini.firstGoalsWait";
const goalsStillWait = (): boolean => !isRuntimeWindow && !isAuxiliaryWindow && ls.get<boolean>(FIRST_GOALS_WAIT, false);
/** A view of an app, not one of Mini's own pages: the Library or Settings is on the way to something, not the thing itself. */
export const ownViewOpen = (l: ShellLayout): boolean => l.items.some((i) => i.appId !== CORE);

/** The first-run choice was made: never show it again on this profile. */
export function finishFirstRunChoice(): void {
  firstRunChoice.value = false;
  if (ls.get(FIRST_GOALS_WAIT, false)) ls.set(FIRST_GOALS_WAIT, false);
  ls.set("mini.firstRunSeen", true);
}

interface PrefetchedBoot {
  reqs?: Promise<ApprovalRequest[] | undefined>;
  sess?: Promise<SessionInfo[]>;
  /** From `GET /api/v1/bootstrap`: the host's active context's apps and that workspace's layout. Used only for that context. */
  apps?: ShellApp[];
  layout?: { raw: Layout | null };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * `GET /api/v1/bootstrap`, or null when the first load has to read each endpoint: a host without the route (404), a failed
 * request, or an answer without a status and an active context (a dev host or a test double that answers every path alike).
 */
async function readBootstrap(): Promise<(BootstrapPayload & { status: HostStatus; contexts: ContextsTree }) | null> {
  const b = await api.bootstrap().catch(() => null);
  const st = b?.status, tree = b?.contexts;
  if (!b || !st || !tree || typeof st !== "object" || typeof tree !== "object" || !tree.active || typeof tree.active !== "object") return null;
  return { ...b, status: st, contexts: tree };
}

interface WorkspaceSnapshot {
  apps: ShellApp[];
  layout: ShellLayout;
  titles: Record<string, { title: string; subtitle?: string }>;
  focusedId: string | null;
  at: number;
}
const MAX_WORKSPACE_CACHE = 16;
const workspaceCache = new Map<string, WorkspaceSnapshot>();
const contextCacheKey = (c: Context | undefined): string =>
  c ? `${c.account ?? ""}|${c.org ?? ""}|${c.workspace}|${c.project ?? ""}` : "";

function rememberWorkspaceSnapshot(c: Context | undefined): void {
  if (isRuntimeWindow) return;
  const key = contextCacheKey(c);
  if (!key) return;
  if (workspaceCache.size >= MAX_WORKSPACE_CACHE && !workspaceCache.has(key)) {
    const oldest = workspaceCache.keys().next().value;
    if (oldest !== undefined) workspaceCache.delete(oldest);
  }
  workspaceCache.set(key, {
    apps: apps.peek(),
    layout: layout.peek(),
    titles: { ...titles.peek() },
    focusedId: focusedId.peek(),
    at: Date.now(),
  });
}

/** Clear cached workspace snapshots (called on apps/contexts changes or tests). */
export function clearWorkspaceCache(c?: Context): void {
  if (c) workspaceCache.delete(contextCacheKey(c));
  else workspaceCache.clear();
}
/** Its stored layout changed: the switch there reads it, and does not show (and then save over it) the one it had before. */
function forgetWorkspace(workspace: string): void {
  for (const key of [...workspaceCache.keys()]) if (key.split("|")[2] === workspace) workspaceCache.delete(key);
}

export function loadContext(onlyIfChanged = false, reopen = true, prefetchedTree?: ContextsTree, prefetched?: PrefetchedBoot) {
  const pending = loadActiveContext(++loadSeq, onlyIfChanged, reopen, prefetchedTree, prefetched);
  contextLoad = pending;
  const clear = () => { if (contextLoad === pending) contextLoad = undefined; };
  void pending.then(clear, clear);
  return pending;
}

async function loadActiveContext(my: number, onlyIfChanged: boolean, reopen: boolean, prefetchedTree?: ContextsTree, prefetched?: PrefetchedBoot) {
  const rawTree = prefetchedTree ?? await api.contexts();
  if (my !== loadSeq) return;
  const tree = { ...rawTree, active: canonicalActive(rawTree) };
  if (onlyIfChanged && sameContext(tree.active, activeContext.peek())) {
    contexts.value = tree;
    return "unchanged";
  }
  const ws = tree.active?.workspace ?? "";
  const prevActiveBeforeLoad = activeContext.peek();
  const isSwitch = !!prevActiveBeforeLoad && !sameContext(prevActiveBeforeLoad, tree.active) && !prefetched;
  // Taken out of the team they are in: what they had typed there is asked for while its apps are still open.
  const gone = isSwitch ? placeGone(contexts.peek(), prevActiveBeforeLoad, tree) : null, unsent = gone && prevActiveBeforeLoad ? await wordsThere(prevActiveBeforeLoad) : "";
  if (my !== loadSeq) return;
  // The bootstrap's apps and layout are the host's active context's: they stand only when that is the context loaded here.
  const pre = prefetched && sameContext(rawTree.active, tree.active) ? prefetched : undefined;
  // Undefined when they could not be read: the ones shown stay, and they are read again.
  const reqsTurn = ++requestsAsked;
  const reqsPromise = prefetched?.reqs ?? api.requests("pending").catch(() => undefined);
  const sessPromise = prefetched?.sess ?? api.sessions().catch(() => [] as SessionInfo[]);
  const [appList, rawLayout, reqs, sess] = isSwitch
    ? [
      ...(await Promise.all([
        pre?.apps ?? appsIn(tree.active),
        ws && !isRuntimeWindow && reopen ? (pre?.layout ? pre.layout.raw : api.layout(ws).catch(() => null)) : Promise.resolve(null),
      ])),
      null as ApprovalRequest[] | null | undefined,
      null as SessionInfo[] | null,
    ]
    : await Promise.all([
      pre?.apps ?? appsIn(tree.active),
      ws && !isRuntimeWindow && reopen ? (pre?.layout ? pre.layout.raw : api.layout(ws).catch(() => null)) : Promise.resolve(null),
      reqsPromise,
      sessPromise,
    ]);
  if (my !== loadSeq) return;
  ++appsSeq;
  flushSave();
  const prevActive = activeContext.peek();
  if (prevActive && !sameContext(prevActive, tree.active)) rememberWorkspaceSnapshot(prevActive);
  const cachedTarget = workspaceCache.get(contextCacheKey(tree.active));
  batch(() => {
    contexts.value = tree;
    if (sess !== null) sessions.value = sess;
    applyApps(appList);
    if (reqs) showRequests(reqsTurn, reqs);
    else if (reqs === undefined) refreshRequestsSoon(1_000);
    hiddenFrames.value = [];
    const rsid = layoutScope();
    const localRelayLayout = rsid && ws ? ls.get<any>(relayLayoutKey(rsid, ws), null) : null;
    const chosenRawLayout = rsid ? (localRelayLayout ?? rawLayout) : rawLayout;
    // A runtime window keeps what it shows (first load: its stored layout, else the view it was opened with).
    const initialLayout = isRuntimeWindow
      ? (layout.peek().items.length ? layout.peek() : seedRuntimeLayout(reopen))
      : fromLayout(reopen ? chosenRawLayout : null);
    const restored = prune(initialLayout, available);
    // What its panes were opened with was done before Mini was closed, or the workspace left.
    if (!isRuntimeWindow) for (const i of restored.items) hasHad(i.params);
    let l = restored;
    if (isRuntimeWindow) { if (!runtime.peek().workspace) runtime.value = { ...runtime.peek(), workspace: ws }; }
    else if (!rsid && (firstRunChoice.peek() || (!firstRunHandled && goalsStillWait()))) {
      // The goals wait for the person's own first thing, so nothing opens by itself before it.
      if (ownViewOpen(l)) finishFirstRunChoice();
      else { firstRunChoice.value = true; void loadBundledApps(); }
    }
    else if (reopen && !columns(l).length && !l.items.length) {
      // Only a true first run (nothing saved, nothing opened, choice never shown) offers the choice; an empty layout later keeps opening the first app.
      const trueFirst = !firstRunHandled && !rsid && firstRunOffer.value.length > 0 && (firstRunForced(location.search) || isTrueFirstRun({ savedPanes: 0, seen: ls.get("mini.firstRunSeen", false), hasRecents: ls.get<unknown[]>(recentsKey(), []).length > 0 }));
      const agent = trueFirst && !firstRunForced(location.search) ? launchable.value.find((a) => a.id === firstRunAgent(firstRunOffer.value)?.appId) : undefined;
      // The first thing a new person sees is the Agent with its message box focused (it says itself when no model is set up yet);
      // the numbered choice stays for a host without the Agent, and for `?firstrun=1`.
      const first = agent ?? launchable.value[0];
      const v = first?.manifest.views.find(v => !isTeamFrameReader(first.id, v.id));
      // The panes block below records the first run as seen once this pane is in the layout.
      if (agent) {
        firstRunFocusAgent.value = true;
      } else if (trueFirst) {
        firstRunChoice.value = true;
      }
      if (!trueFirst || agent) {
        if (first && v) l = lOpen(l, { appId: first.id, viewId: v.id, slot: v.slots.includes("pane") ? "pane" : v.default ?? "pane" }).layout;
      }
    }
    if (!isRuntimeWindow && !isAuxiliaryWindow && !firstRunHandled) {
      firstRunHandled = true;
      if (columns(l).length) ls.set("mini.firstRunSeen", true);
      const panes = columns(restored);
      if (panes.length) {
        const names = panes.map((i) => (i.appId === CORE ? pageTitle(i.viewId) : appById.peek().get(i.appId)?.manifest.name ?? i.appId));
        const info: ResumeInfo = { paneNames: names, pendingRequests: (reqs ?? []).length, appIds: [...new Set(panes.map((i) => i.appId).filter((id) => id !== CORE))] };
        resumeInfo.value = info;
        const sum = resumeSummary(info);
        if (sum) noteRestore(sum.announcement);
      }
    }
    // Preserve known pane titles for items in the target workspace instead of wiping titles to {} (prevents header flash).
    const nextTitles: Record<string, { title: string; subtitle?: string }> = {};
    if (cachedTarget) {
      for (const it of l.items) {
        const t = cachedTarget.titles[it.id];
        if (t) nextTitles[it.id] = t;
      }
    }
    titles.value = nextTitles;
    layout.value = l;
    layoutHistory.value = emptyHistory;
    focusedId.value = findItem(l, isRuntimeWindow ? focusedId.peek() : ls.get<string | null>(frontPaneKey(ws), null))?.id ?? columns(l)[0]?.id ?? null;
    recents.value = ls.get(recentsKey(), []);
  });
  if (isSwitch) {
    // Hydrate pending requests & sessions asynchronously after panes swap so workspace switching never stalls on them.
    void Promise.all([reqsPromise, sessPromise]).then(([bgReqs, bgSess]) => {
      if (my !== loadSeq) return;
      batch(() => {
        sessions.value = bgSess;
        if (bgReqs) showRequests(reqsTurn, bgReqs);
        else refreshRequestsSoon(1_000);
      });
    });
  }
  if (gone && unsent) askConfirm(goneQuestion(gone, unsent, (ok) => toast(ok ? "Copied." : "Mini could not copy that.")));
  else if (gone) toast(goneLine(gone), { icon: "info", ttl: 15_000 });
  rememberWorkspaceSnapshot(tree.active);
  broadcast({ type: "context", context: tree.active }, (frame) => sameContext(frame.context, tree.active));
  return "loaded";
}

/**
 * The "New tab" start page (flow ACC-22): show the Browser, then ask it for a blank tab, as ⌘T does (the frame's
 * `browser.newTab` command, which also puts the cursor in the address field). Loaded late: frame/appCommand reaches the store.
 */
function openNewTabStart(appId: string): void {
  const id = openView({ appId });
  if (id) void import("../frame/appCommand").then((m) => m.notifyView(id, "browser.newTab")).catch(() => {});
}

let contextSwitch = Promise.resolve();
let switchingContext = false;
let lastSwitchedTo: { ctx: Context; at: number } | null = null;

/** Resolve relative switches against the host after earlier local switches finish. */
export function switchContext(target: Context | ((tree: ContextsTree) => Context | undefined)): Promise<void> {
  contextSwitch = contextSwitch.then(async () => {
    switchingContext = true;
    const timer = startSwitchTimer();
    let ok = false;
    let reached = false; // only a switch that asked the host to change is worth a measure; a no-op must not erase a slow one
    try {
      // Use the live in-memory contexts tree when already loaded (eliminates an extra GET /contexts RTT on every swipe/step).
      const liveTree = contexts.peek();
      const c = typeof target === "function" ? target(liveTree ?? await api.contexts()) : target;
      timer.phase("resolve");
      if (!c) return;
      flushSave();
      const prevTree = contexts.peek();
      const prevActive = prevTree?.active;
      if (prevActive && sameContext(prevActive, c)) return;
      reached = true;
      const prevSnap: WorkspaceSnapshot | null = prevActive ? {
        apps: apps.peek(),
        layout: layout.peek(),
        titles: { ...titles.peek() },
        focusedId: focusedId.peek(),
        at: Date.now(),
      } : null;
      if (prevActive && prevSnap) rememberWorkspaceSnapshot(prevActive);
      const cached = !isRuntimeWindow && prevTree ? workspaceCache.get(contextCacheKey(c)) : undefined;
      if (cached && prevTree) {
        // Optimistic zero-flicker swap: switch UI atomically on frame 0 while confirming with host; roll back cleanly if rejected.
        const nextTree: ContextsTree = { ...prevTree, active: canonicalActive({ ...prevTree, active: c }) };
        lastSwitchedTo = { ctx: nextTree.active, at: Date.now() };
        ++loadSeq;
        ++appsSeq;
        batch(() => {
          contexts.value = nextTree;
          applyApps(cached.apps);
          hiddenFrames.value = [];
          titles.value = { ...cached.titles };
          layout.value = cached.layout;
          layoutHistory.value = emptyHistory;
          focusedId.value = cached.focusedId ?? columns(cached.layout)[0]?.id ?? null;
          recents.value = ls.get(recentsKey(), []);
        });
        try {
          await api.setActive(c);
          lastSwitchedTo = { ctx: nextTree.active, at: Date.now() };
        } catch (e) {
          lastSwitchedTo = null;
          if (prevSnap) {
            batch(() => {
              contexts.value = prevTree;
              applyApps(prevSnap.apps);
              titles.value = prevSnap.titles;
              layout.value = prevSnap.layout;
              focusedId.value = prevSnap.focusedId;
              recents.value = ls.get(recentsKey(), []);
            });
          }
          throw e;
        }
        void refreshSessions().catch(() => {}); // the snapshot holds none, and what ran in the other workspace is not this one's
        timer.phase("activate");
        broadcast({ type: "context", context: nextTree.active }, (frame) => sameContext(frame.context, nextTree.active));
        timer.phase("refresh");
        ok = true;
        return;
      }
      lastSwitchedTo = { ctx: c, at: Date.now() };
      await api.setActive(c);
      lastSwitchedTo = { ctx: c, at: Date.now() };
      timer.phase("activate");
      // Reuse the in-memory contexts tree with the newly activated context to skip a second GET /contexts RTT.
      const nextTree = prevTree ? { ...prevTree, active: c } : undefined;
      await loadContext(true, true, nextTree);
      timer.phase("refresh");
      ok = true;
    } catch (e) {
      lastSwitchedTo = null;
      failToast(e);
    } finally {
      switchingContext = false;
      if (reached) timer.finish(ok);
    }
  });
  return contextSwitch;
}

export function contextFor(ws: { workspace: string; account?: string; org?: string; project?: string }): Context {
  return ws.account ? { account: ws.account, org: ws.org, workspace: ws.workspace, project: ws.project } : { workspace: ws.workspace };
}

export async function createWorkspace(name: string, folder?: string) {
  const w = await api.createLocalWorkspace(name, folder || undefined);
  await refreshContexts();
  await switchContext({ workspace: w.id });
  toast(`Workspace "${w.name}" created.`);
}

export function askConfirm(d: NonNullable<typeof confirmDlg.value>) { confirmDlg.value = d; }

export async function signOut(accountId: string) {
  try {
    await api.removeAccount(accountId);
    await loadContext();
    toast("Signed out.");
  } catch (e) { failToast(e); }
}

// ------------------------------------------------------------------ motion
/** Settings › General › Motion: the core setting `general.motion` is read back so a new profile or device follows it (PL-20). */
const motionSync = createMotionSync({ get: getMotion, set: setMotion, onChange: onMotion });
// Apps follow the shell's choice (the kit in each app frame listens for this message); the Settings page follows it too.
motionSync.listen((p) => { motionPref.value = p; broadcast({ type: "motion", motion: appMotion(p), ...(p === "off" ? { off: true } : {}) }); });

// ------------------------------------------------------------------ install reviews from elsewhere
const reviews = new ReviewTracker();
/** This window's own install flow got its review from the host: do not offer it a second time as a foreign one. */
export function claimInstallReview(id: string) { reviews.claim(id); incomingReviews.value = reviews.list(); }
/** Wrap `api.install` so every review this window starts is claimed (Library, onboarding, anything later). Idempotent. */
export function trackOwnInstalls(a: { install: (...args: any[]) => Promise<any>; updateApp?: (...args: any[]) => Promise<any> }) {
  for (const name of ["install", "updateApp"] as const) {
    const f = a[name] as (((...args: any[]) => Promise<any>) & { claims?: true }) | undefined;
    if (!f || f.claims) continue;
    const wrapped = (async (...args: any[]) => {
      const r = await f.apply(a, args);
      const id = r?.status === "review" ? r.review?.reviewId ?? r.review?.id : undefined;
      if (typeof id === "string") claimInstallReview(id);
      return r;
    }) as typeof f;
    wrapped.claims = true;
    (a as any)[name] = wrapped;
  }
}
function offerReviews() {
  const fresh = reviews.due(Date.now());
  if (!fresh.length) return;
  incomingReviews.value = reviews.list();
  for (const p of fresh) {
    toast(`${p.name}${p.version ? ` ${p.version}` : ""} is waiting to be installed. Check what it asks for first.`, { icon: "shield", action: "Review", onAction: () => { incomingReviewId.value = p.id; }, ttl: 20_000 });
  }
}
function settleReviews(appId: string) {
  const gone = reviews.settled(appId);
  if (!gone.length) return;
  incomingReviews.value = reviews.list();
  if (incomingReviewId.value && gone.includes(incomingReviewId.value)) incomingReviewId.value = null;
}
/** The person answered (or closed) an incoming review. */
export function closeIncomingReview(id: string, forget = false) {
  if (forget) reviews.forget(id);
  incomingReviews.value = reviews.list();
  if (incomingReviewId.value === id) incomingReviewId.value = null;
}

// ------------------------------------------------------------------ events
export const hooks: { uiInvoke: (ev: MiniEvent) => void; afterApps: (appIds?: readonly string[]) => void; pushSettings: (appId: string | undefined, settings: unknown) => void; appChanged: (appId: string, change: string) => void;
  /** Frame lifecycle (state/frames.ts): the person closed these views; a parked frame that can take an open. */
  framesClosed: (items: ViewItem[], appId?: string) => void; /** Tells the app's running pages to save now; false when it has none. */ saveNow: (appId: string) => boolean; reuseFrame: (appId: string, viewId: string, want?: string) => string | undefined;
  /** A pane from another workspace (state/otherWorkspace.ts): an open asked by the app it shows, and what the pane is called. */
  openFromOther: (frameId: string, req: { appId: string; viewId?: string; params?: unknown }) => string | null;
  /** Another workspace's or project's view in a pane beside, asked by an app (`beside`), or words that say why not. */
  openBeside: (req: OpenRequest & { context: Context }) => Promise<string | null>;
  /** The view as it is to start again in another window: with what it shows now, not what it was opened with (state/viewRows.ts). */
  shownAs: (item: ViewItem) => ViewItem; otherTitle: (item: ViewItem) => { app: string; title: string; icon: string } } = {
  openFromOther: () => null, openBeside: async () => null, shownAs: (item) => item, otherTitle: (item) => ({ app: pageTitle(item.viewId), title: "", icon: pageIcon(item.viewId) }), uiInvoke: () => {}, afterApps: () => {}, pushSettings: () => {}, appChanged: () => {}, framesClosed: () => {}, saveNow: () => false, reuseFrame: () => undefined };
/** Told the views the person closed or moved to another window (never one that another app only replaced), and the app when it was stopped. */
export const closedTaps = new Set<(items: readonly ViewItem[], appId?: string) => void>();
function viewsClosed(items: ViewItem[], appId?: string): void {
  hooks.framesClosed(items, appId);
  for (const t of closedTaps) t(items, appId);
}
const debounced: Record<string, ReturnType<typeof setTimeout>> = {};
let changedAppSettings: Set<string> | null = new Set();
function later(key: string, fn: () => Promise<unknown>, ms = 120) {
  clearTimeout(debounced[key]);
  debounced[key] = setTimeout(() => { fn().catch((e) => console.warn(`[mini] ${key} failed`, e)); }, ms);
}
const s = (v: unknown) => (typeof v === "string" ? v : undefined);

/** Is a "show this" event for the shell of this computer or this Relay session? */
function shownHere(ev: MiniEvent): boolean {
  const theirs = s(ev.relaySession) ?? null, mine = relaySessionId.value;
  if (mine === null) return theirs === null;
  return theirs !== null ? theirs === mine : relayFollowHostApps.value;
}

/** Extra listeners for host events (the core sidebar listens for `sidebar.changed`, state/sidebar.ts). */
export { eventTaps };

export function handleEvent(ev: MiniEvent) {
  if (ev.type === "settings.changed") {
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : undefined;
    if (!isSelfCoreSettingsEcho(keys)) invalidateCoreSettingsCache();
  } else if (ev.type === "data.restored" || ev.type === "events.lagged") {
    invalidateCoreSettingsCache();
    invalidateAppSettingsCache();
  } else if (ev.type === "app.settings") {
    const appId = s(ev.appId);
    if (!isSelfAppSettingsEcho(appId)) invalidateAppSettingsCache(appId);
  } else if (ev.type === "apps.changed" || ev.type === "contexts.changed") {
    invalidateAppSettingsCache();
  }
  if (ev.type.startsWith("portal.") || ev.type === "events.lagged") readAnew(); // before the taps: they read again
  for (const tap of eventTaps) { try { tap(ev); } catch (e) { console.warn("[mini] event tap failed", e); } }
  if (ev.type !== "view.open.here") forwardHostEvent(ev);
  switch (ev.type) {
    case "apps.changed": {
      clearWorkspaceCache(); // an app can be in any of them
      // Act on stop/disable/remove at once (the microphone is let go), not after the debounce below.
      const appId = s(ev.appId), change = s(ev.change);
      if (appId && change) hooks.appChanged(appId, change);
      if (appId && change === "installed") settleReviews(appId); // somebody confirmed the install: the review is answered
      if (appId) changedAppSettings?.add(appId);
      else changedAppSettings = null;
      later("apps", async () => {
        const ids = changedAppSettings ? [...changedAppSettings] : undefined;
        changedAppSettings = new Set();
        await refreshApps();
        hooks.afterApps(ids);
      });
      break;
    }
    case "context.changed": {
      const evCtx = ev.context && typeof ev.context === "object" ? (ev.context as Context) : undefined;
      const isSelfEcho = !!evCtx
        && !!lastSwitchedTo
        && Date.now() - lastSwitchedTo.at < 2_000
        && sameContext(evCtx, lastSwitchedTo.ctx)
        && sameContext(evCtx, activeContext.peek());
      if (switchingContext || isSelfEcho) {
        clearTimeout(debounced["context"]);
      } else {
        ++loadSeq;
        later("context", refreshContexts);
      }
      break;
    }
    case "request.created": case "request.updated": case "request.decided": refreshRequestsSoon(); break;
    case "island": {
      const appId = s(ev.appId);
      if (appId) islands.value = applyIsland(islands.value, { appId, state: ev.state, text: ev.text, progress: ev.progress });
      break;
    }
    case "toast": {
      const text = s(ev.text);
      if (!text) break;
      const undo = ev.undo as { action?: string; input?: unknown } | undefined;
      const view = ev.view as OpenRequest | undefined;
      const label = s(ev.action);
      const from = s(ev.appId);
      const reminded = remindedOf(from, text);
      if (reminded) {
        const about = readAbout((view?.params as { about?: unknown } | undefined)?.about), kept = (view?.params as { keep?: unknown } | undefined)?.keep === true;
        // Put off where it waits, so it stays what it was (kept until done, about something) and is not written down as done. One the
        // app's list has not named yet, or an app from before it could, is set anew, still kept until done.
        const again = (wait?: number) => {
          const id = appById.peek().get(from ?? "")?.manifest.actions?.some((a) => a.id === REMINDER_MOVE && JSON.stringify(a.input ?? "").includes('"soon"')) && !/ timer is up$/.test(reminded) ? putOffHere(reminded) : undefined;
          (id ? api.invoke({ action: REMINDER_MOVE, input: { id, to: wait === HOUR_MS ? "hour" : "soon" } }) : api.invoke({ action: REMINDER_SET, input: againInput(reminded, Date.now(), about, wait, kept) })).catch((e) => failToast(e));
        };
        // Mini's own words, so no "From Platform tools" under them. Two buttons at most: one about something opens it, any other can wait an hour as well as ten minutes.
        const second = about ? { label: "Open", run: () => { void import("./reminderOpen").then((m) => m.openAbout(about), failToast); } } : { label: "In 1 hour", run: () => again(HOUR_MS) };
        // One that is kept until done is said again by itself, so its first button is the answer: Done. Put away unanswered, it still waits.
        const went = { text: reminded, ...(about ? { about } : {}) };
        const shown = toast(text, { icon: "bell", second, private: true, ttl: NOTICE_MS, source: { app: "core" }, ...(kept ? { action: "Done", onAction: () => { void import("./reminderWent").then((m) => m.dealtWith(m.wentOff.peek().find((w) => w.text === reminded) ?? { ...went, at: Date.now() }), failToast); } } : { action: "Again in 10 min", onAction: () => again() }) });
        noteWentOff(went, shown, toasts, Date.now(), dismissToast, kept);
        break;
      }
      // The one notice for the reminders that came while Mini was closed: it opens the list, where each of them waits.
      if (missedOf(from, text)) {
        toast(text, { icon: "bell", private: true, ttl: NOTICE_MS, source: { app: "core" }, action: "See them", onAction: () => navigate("reminders") });
        break;
      }
      toast(text, {
        action: label,
        // An app that tells of its own accord ("1 bill is due today") may do so while the person looks elsewhere: it waits as long as a reminder.
        ...(ev.deliver === true && !undo ? { icon: "bell", ttl: NOTICE_MS } : {}),
        ...(ev.tone === "error" ? { icon: "warn" as const } : {}),
        // The host says which app raised it (no pane); its action is that app's own Undo only when it names one.
        ...(from ? { source: { app: from } } : {}),
        ...(undo?.action ? { undo: true } : {}),
        onAction: label ? () => {
          if (undo?.action) api.invoke({ action: undo.action, input: undo.input }).catch((e) => failToast(e));
          else if (view?.appId) openView(view);
        } : undefined,
      });
      break;
    }
    case "view.open.here":
    case "view.open": {
      const appId = s(ev.appId);
      if (!appId || isTeamFrameReader(appId, s(ev.viewId) ?? (ev.type === "view.open" ? s(ev.view) : undefined))) break;
      if (!shownHere(ev)) break;
      if (ev.type === "view.open.here") {
        const expected = parseOpenContext(ev.context);
        const app = appById.value.get(appId), viewId = s(ev.viewId);
        if (!sameContext(expected, activeContext.peek()) || !isPrimary(isRuntimeWindow ? selfWindowId() : "main")
          || !app?.enabled || !s(ev.sha256) || app.sha256 !== ev.sha256
          || typeof ev.installedAt !== "number" || app.installedAt !== ev.installedAt
          || !viewId || !app.manifest.views.some(v => v.id === viewId && v.slots?.includes("pane"))) break;
        // No resolution, async refresh or implicit switch: those may substitute another app or context.
        if (!isRuntimeWindow && windowsMeta().mainVisible === false) showMainWindow();
        openView({ appId, viewId, slot: "pane" });
        break;
      }
      const context = parseOpenContext(ev.context ?? undefined) ?? undefined;
      // Every shell hears this; exactly one opens the view (§ 2.6): the app window that had the keyboard last, else
      // the main window. A view in another workspace is always the main window's.
      if (context ? isRuntimeWindow : !isPrimary(isRuntimeWindow ? selfWindowId() : "main")) break;
      if (!isRuntimeWindow && windowsMeta().mainVisible === false) showMainWindow(); // a hidden main shows itself first
      const wanted = s(ev.viewId) ?? s(ev.view), views = appById.value.get(appId)?.manifest.views;
      // The host names the view's own default where nobody asked for a place, so a full page here is no wish to give up a split.
      const own = s(ev.slot) === "full-page" && (wanted ? views?.find((v) => v.id === wanted) : views?.[0])?.default === "full-page";
      const req: OpenRequest = {
        appId,
        viewId: wanted,
        slot: own ? undefined : s(ev.slot) as Slot | undefined,
        ...(s(ev.instance) ? { instance: s(ev.instance) } : {}),
        ...(ev.newInstance === true ? { newInstance: true } : {}),
        params: ev.params ?? undefined,
        ...(context ? { context } : {}),
      };
      // A view in another workspace: openView switches there (and reloads its apps) first, or shows it beside when a frame here asked so.
      if (context) {
        const place = (c: Context) => resolveContext(contexts.peek(), c);
        openView(takeBesideAsk(appId, wanted, context, (a, b) => sameContext(place(a), place(b))) ? { ...req, beside: true } : req);
      }
      // An app installed a moment ago may not be in the list yet (its apps.changed can arrive after
      // this event): refresh once before deciding it is unavailable.
      else if (appId !== CORE && !appById.value.get(appId)) void refreshApps().then(() => openView(req));
      else openView(req);
      break;
    }
    // An app or an agent shows the launcher (CONTRACT § 3.17): in the window that would open a view, and nothing runs.
    case "launcher.open": {
      if (!shownHere(ev) || !isPrimary(isRuntimeWindow ? selfWindowId() : "main")) break;
      if (!isRuntimeWindow && windowsMeta().mainVisible === false) showMainWindow();
      batch(() => { openWorkspaceSearch(s(ev.query) ?? ""); paletteRow.value = s(ev.row) ?? null; });
      break;
    }
    // A list to pick from, in the same window. What the launcher shows already stays under it. Nothing comes up while Mini is locked.
    case "launcher.show": {
      if (!shownHere(ev) || !isPrimary(isRuntimeWindow ? selfWindowId() : "main") || showsLock(protection.peek())) break;
      if (!isRuntimeWindow && windowsMeta().mainVisible === false) showMainWindow();
      batch(() => { if (!paletteOpen.peek()) openWorkspaceSearch(); paletteList.value = ev; });
      break;
    }
    case "badge": {
      const appId = s(ev.appId);
      if (appId) { const n = Number(ev.count) || 0; const b = { ...badges.value }; if (n > 0) b[appId] = n; else delete b[appId]; badges.value = b; }
      break;
    }
    case "app.settings": hooks.pushSettings(s(ev.appId), ev.settings); break;
    case "settings.changed": later("settings", syncCoreSettings); break;
    case "models.changed": case "models.usage": modelsTick.value++; break;
    case "rules.changed": rulesTick.value++; break;
    // Trust lines appear, end, are struck or restored (TRUST-SPEC 6.3): the ledger reloads on the same tick as the rules.
    case "trust.changed": rulesTick.value++; break;
    case "mcp.changed": mcpTick.value++; break;
    case "vault.status": if (typeof ev.locked === "boolean") vaultLocked.value = ev.locked; vaultTick.value++; break;
    case "install.review": if (reviews.add(ev, Date.now())) setTimeout(offerReviews, CLAIM_GRACE_MS + 60); break;
    case "schedule.fired": case "schedule.paused": scheduleTick.value++; break;
    case "running.changed": case "service.exited": runningTick.value++; break;
    case "contexts.changed": clearWorkspaceCache(); later("contexts", refreshContexts); break;
    // Events were dropped, or a backup replaced the data: refresh what the window shows, and tell live pages to reload.
    case "events.lagged": case "data.restored": clearWorkspaceCache(); later("resync", resyncAll, 0); break;
    case "action.ui_invoke":
      // Every window's shell hears this; the action must run once (in the pop-out that shows the app, else the main window).
      if (shouldAnswerUi(s(ev.appId) ?? s(ev.app), desktopWindowId(), isRuntimeWindow)) hooks.uiInvoke(ev);
      break;
    case "catalog.changed": catalogVersion.value++; break;
    case "activity.appended": activityTick.value++; break;
    case "sessions.changed": later("sessions", refreshSessions, 150); break;
    case "portal.status": clearWorkspaceCache(); later("portal", async () => { await refreshContexts(); status.value = await api.status(); }); break;
  }
}

/** Read the core settings back (theme, look, sidebar tint and transparency, motion, accent and density) after they changed elsewhere. */
export async function syncCoreSettings() {
  const generation = tintGeneration, read = ++tintRead, transparency = transparencySnapshot(), glass = glassSnapshot();
  const cs = await api.coreSettings();
  const t = themeFromSettings(cs);
  if (t && t !== themePref.value) { themePref.value = t; ls.set("mini.theme", t); }
  syncSidebarTint(cs, generation, read);
  syncSidebarTransparency(cs, transparency);
  syncGlassPrefs(cs, glass);
  motionSync.sync(cs);
  syncAppearance(cs);
  magneticAttach.value = readSetting<boolean>(cs, "layout.magneticAttach", true) !== false;
  hydrateSidebarPrefs(cs as Record<string, unknown>);
}

/** Every tick a live page reloads on (Settings pages, Activity, the Library): bumped when events may have been missed. */
export function bumpLiveTicks() {
  batch(() => {
    for (const t of [modelsTick, rulesTick, mcpTick, vaultTick, activityTick, catalogVersion, scheduleTick, runningTick]) t.value++;
  });
}

/** After missed events (a lagging socket, a reconnect) or a restored backup: refresh the window's data and the live pages. */
async function resyncAll() {
  clearWorkspaceCache();
  async function refreshWorkspace() {
    if (await loadContext(true) === "unchanged") {
      await Promise.all([refreshApps(), refreshRequests().catch((e) => { refreshRequestsSoon(1_000); throw e; }), refreshSessions()]);
    }
  }
  try {
    await Promise.all([refreshWorkspace(), syncCoreSettings().catch(() => {})]);
  } finally {
    bumpLiveTicks();
  }
}

// ------------------------------------------------------------------ runtimes (windows that hold views)
let runtimesWired = false;
/** Join the window bus: take views other windows send, answer "send me everything", say what this window shows. */
function wireRuntimes() {
  if (runtimesWired) return;
  runtimesWired = true;
  const bus = runtimeBus();
  bus.onAbsorb(absorbViews);
  bus.onSendAll((m) => { void mergeAllInto(m.to, m.edge); });
  setPeerTitles((id) => bus.peers.value.find((p) => p.windowId === id)?.title ?? (id === "main" ? "Main" : undefined));
  effect(() => { peerWindows.value = bus.peers.value.filter((p) => p.windowId !== bus.self); });
  if (!isRuntimeWindow) sweepRuntimes();
  effect(() => {
    const items = layout.value.items.filter((i) => i.slot !== "sidebar-panel");
    const f = focused.value;
    const title = isRuntimeWindow ? (f ? titles.value[f.id]?.title || itemTitle(f).app : "Window") : "Main";
    selfWindowTitle.value = title;
    bus.publish({ runtimeId: runtime.value.id, title, views: items.slice(0, MAX_TRANSFER_VIEWS).map((i) => ({ appId: i.appId, viewId: i.viewId, id: i.id })), ...(isRuntimeWindow ? {} : { main: true }) });
  });
}

// ------------------------------------------------------------------ startup
let auxStarted = false;
export async function initAuxiliary() {
  if (auxStarted) return;
  auxStarted = true;
  if (isMenubarWindow || isIslandWindow || isLiveCardWindow) {
    boot.value = { state: "ready" };
    return;
  }
  try {
    await bootstrap();
    const [appList, settings] = await Promise.all([
      api.shellApps().catch(() => [] as ShellApp[]),
      api.coreSettings().catch(() => null),
    ]);
    const t = themeFromSettings(settings);
    if (t) { themePref.value = t; ls.set("mini.theme", t); }
    motionSync.sync(settings);
    syncAppearance(settings);
    noteAppIcons(appList);
    apps.value = appList;
    boot.value = { state: "ready" };
  } catch (e) {
    auxStarted = false;
    boot.value = { state: "error", error: explain(e) };
  }
}

let sizeWatched = false;
/**
 * Follow the window's size from the first moment of the load, and read it again now. The desktop window is built hidden
 * and small and takes its saved size while the shell loads: a change that came before anyone listened would leave a wide
 * window treated as a narrow one, with no sidebar and one pane, until the next resize.
 */
function watchWindowSize() {
  const applySize = () => batch(() => {
    winW.value = window.innerWidth;
    winH.value = window.innerHeight;
  });
  applySize();
  if (sizeWatched) return;
  sizeWatched = true;
  let resizeRaf = 0;
  let resizeEndTimer: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener("resize", () => {
    const shellEl = document.querySelector(".shell");
    if (shellEl && !shellEl.classList.contains("win-resizing")) shellEl.classList.add("win-resizing");
    clearTimeout(resizeEndTimer);
    resizeEndTimer = setTimeout(() => { document.querySelector(".shell.win-resizing")?.classList.remove("win-resizing"); }, 120);
    if (resizeRaf) return;
    const applyResize = () => { resizeRaf = 0; applySize(); };
    if (typeof requestAnimationFrame === "function") resizeRaf = requestAnimationFrame(applyResize);
    else applyResize();
  });
}

let started = false;
export async function init() {
  if (isAuxiliaryWindow) { await initAuxiliary(); return; }
  if (started) return;
  started = true;
  watchWindowSize();
  try {
    if (!isRuntimeWindow) discoverPopWindows();
    await bootstrap();
    const generation = tintGeneration, read = ++tintRead, transparency = transparencySnapshot(), glass = glassSnapshot();
    // One round trip when the host has `GET /api/v1/bootstrap`; a part it leaves out, and every part on a host without the
    // route, is read from its own endpoint as before.
    const b = await readBootstrap();
    // Pending requests & sessions start alongside Wave 1 so they overlap with contexts/status/settings.
    // The bootstrap brings at most 200: a full one is not all that waits.
    const reqsP = b && Array.isArray(b.requests) && b.requests.length < 200 ? Promise.resolve(b.requests) : api.requests("pending").catch(() => undefined);
    const sessP = b && Array.isArray(b.sessions) ? Promise.resolve(b.sessions) : api.sessions().catch(() => [] as SessionInfo[]);
    const [st, settings, tree] = b
      ? [b.status, isObj(b.settings) ? b.settings : await api.coreSettings().catch(() => null), b.contexts] as const
      : await Promise.all([
        api.status(),
        api.coreSettings().catch(() => null),
        api.contexts(),
      ]);
    const prefetched: PrefetchedBoot = { reqs: reqsP, sess: sessP };
    if (b) {
      if (Array.isArray(b.apps)) prefetched.apps = b.apps;
      if (b.layout === null || isObj(b.layout)) prefetched.layout = { raw: b.layout };
      if (isObj(b.sidebar) && typeof b.contexts.active.workspace === "string") seedSidebar(b.sidebar, b.contexts.active.workspace);
    }
    status.value = st;
    if (typeof st.relaySession === "string" && st.relaySession.length > 0) {
      relayFollowHostApps.value = ls.get<boolean>(`mini.relay.follow.${deviceScope(st.relaySession)}`, false);
    } else {
      relayFollowHostApps.value = false;
    }
    const t = themeFromSettings(settings);
    if (t) { themePref.value = t; ls.set("mini.theme", t); }
    syncSidebarTint(settings, generation, read);
    syncSidebarTransparency(settings, transparency);
    syncGlassPrefs(settings, glass);
    motionSync.sync(settings);
    syncAppearance(settings);
    magneticAttach.value = readSetting<boolean>(settings, "layout.magneticAttach", true) !== false;
    hydrateSidebarPrefs(settings as Record<string, unknown> | null);
    trackOwnInstalls(api as never);
    await loadContext(false, readSetting<boolean>(settings, "general.reopenWindowsAndTabs", true), tree, prefetched);
    boot.value = { state: "ready" };
    settleRegion(readSetting<unknown>(settings, REGION_KEY, null), firstRun.peek(), (r) => void api.saveCoreSettings({ [REGION_KEY]: r }).catch(() => {}));
    wireRuntimes();
    // Start page (Settings › General): "restore" keeps the saved layout, otherwise open the chosen page once.
    const start = readSetting<string>(settings, "general.startPage", "restore");
    // Apps left side by side come back as they were: a start page would take the place of one of them. One the organisation set still opens.
    const split = columns(layout.peek()).length > 1 && layout.peek().mode > 1 && readSetting<boolean>(settings, "general.startPageLocked", false) !== true;
    if (!isRuntimeWindow && !split) {
      const target = startTarget(start, (id) => appById.value.has(id));
      // Someone new to this team: their welcome is on Home, and the page Mini starts with for everybody would hide it until they find it again.
      const welcome = start === DASHBOARD_START && !readSetting<boolean>(settings, "general.startPageLocked", false) && welcomeWaits(parseBook(ls.get<unknown>(BOOK_KEY, null)), contexts.peek(), Date.now());
      if (welcome) goHome();
      else if (target?.kind === "library") openCore("library");
      else if (target?.kind === "app") openView({ appId: target.appId });
      else if (target?.kind === "newtab") openNewTabStart(target.appId);
    }
  } catch (e) {
    started = false;
    boot.value = { state: "error", error: explain(e) };
    return;
  }

  /** The host came back as a new process: the open apps need new tokens before they hear they are connected again. */
  let newSession = false;
  // Only for the Mini on this computer: over a network a slow answer is the network's.
  const quiet = /^http:\/\/(127\.|localhost\b|\[::1\])/.test(hostUrl()) ? watchHostQuiet({ ask: () => api.status(), sure: () => opens(eventsUrl(hostUrl(), shellToken()), 1_500) }) : undefined;
  const events = createEventClient({
    url: () => eventsUrl(hostUrl(), shellToken()),
    onEvent: (ev) => { quiet?.heard(); handleEvent(ev); },
    onBinary: forwardHostBinary,
    topics: shellTopics,
    onStatus: (online, again) => {
      connection.value = online ? "online" : "reconnecting";
      if (!online) void renewSession().then((renewed) => { if (renewed) { newSession = true; events.retryNow(); } });
      if (online && newSession) {
        newSession = false;
        void renewFrameTokens().then(() => broadcastEventsStatus(connection.peek() === "online"));
      } else broadcastEventsStatus(online);
      // The first connection opens after the first reads: an app installed or a request made in between came in neither.
      if (online && !again) { void refreshApps().catch(() => {}); refreshRequestsSoon(0); }
      // Reconcile the workspace too: a switch may have happened while this client was offline.
      if (online && again) {
        // What happened meanwhile came to nobody: whoever listens reads again, as after events that were dropped.
        invalidateCoreSettingsCache(); invalidateAppSettingsCache();
        readAnew();
        if (layoutUnsaved) scheduleSave();
        const lagged: MiniEvent = { type: "events.lagged", at: Date.now() };
        for (const tap of eventTaps) { try { tap(lagged); } catch (e) { console.warn("[mini] event tap failed", e); } }
        void resyncAll().catch(() => {});
      }
    },
  });

  // Someone is here, or the network is back: ask at once rather than when the wait between two tries is over (up to 15 seconds).
  const retryNow = () => events.retryNow();
  window.addEventListener("online", retryNow);
  window.addEventListener("focus", retryNow);
  window.addEventListener("pagehide", flushSave);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushSave(); else retryNow(); });
  // Not paused while the window is hidden: remote devices (remoteSync.ts) and the notch island (glanceBoot.ts) show these
  // islands from this window, so a finished one must still go on time.
  setInterval(() => sweepIslands(), 4000);
}

/** Drop finished islands past their time (island.ts `sweepIsland`); nothing to do, and no write, while there are none. */
export function sweepIslands(now = Date.now()): void {
  const cur = islands.peek();
  const vals = Object.values(cur);
  if (!vals.length) return;
  const next = sweepIsland(cur, now);
  if (next !== cur) {
    batch(() => {
      tick.value = now;
      islands.value = next;
    });
  } else if (vals.some((e) => e.kind === "done")) {
    tick.value = now;
  }
}

// ------------------------------------------------------------------ effects
effect(() => {
  if (PREVIEW) return; // a preview takes its mode from its URL and its parent (applyPreview)
  document.documentElement.classList.toggle("dark", resolvedTheme.value === "dark");
  document.documentElement.style.colorScheme = resolvedTheme.value;
  // Liquid Glass marks the shell and every app with `data-material="liquid"`; under Classic nothing changes.
  const material = materialField();
  if (material.material) document.documentElement.dataset.material = material.material; else delete document.documentElement.dataset.material;
  broadcast({ type: "theme", theme: resolvedTheme.value, ...material });
});
// A theme pack (state/themePack.ts) recolours the shell's own tokens.
effect(() => { if (!PREVIEW) applyThemePack(drawnPack(themePackPref.value)); }); // a preview draws its own pack
// The accent and Increase contrast reach app frames too (CONTRACT § 5 `accent`, `contrast`): each frame hears its app's
// effective value (a per-app look, else the global choice) for the resolved theme, on every change, and right after `init` when
// it is not the default. Only registered app frames get them; native pages (host.webview, any website) never do.
startAppLookBridge(resolvedTheme);
// Apps hear when the sidebar is shown or hidden (the Browser draws its own tab strip only while it is hidden).
// Coalesce in a microtask so rapid Cmd+S bursts send 1 postMessage instead of N.
let sbBroadcastQueued = false;
let sbBroadcastLast: boolean | null = null;
effect(() => {
  const vis = sidebarShown.value;
  if (sbBroadcastLast === null) { sbBroadcastLast = vis; broadcast({ type: "sidebar", visible: vis }); return; }
  if (sbBroadcastQueued) return;
  sbBroadcastQueued = true;
  queueMicrotask(() => {
    sbBroadcastQueued = false;
    const latest = sidebarShown.peek();
    if (latest !== sbBroadcastLast) {
      sbBroadcastLast = latest;
      broadcast({ type: "sidebar", visible: latest });
    }
  });
});
let sbPersistTimer: ReturnType<typeof setTimeout> | null = null;
const scheduleSbPersist = () => {
  if (sbPersistTimer) return;
  sbPersistTimer = setTimeout(() => {
    sbPersistTimer = null;
    ls.set("mini.sidebarCollapsed", sidebarCollapsed.peek());
    ls.set("mini.sidebarHidden", sidebarHidden.peek());
  }, 0);
};
effect(() => { sidebarCollapsed.value; sidebarHidden.value; scheduleSbPersist(); });
effect(() => { ls.set("mini.hideSidebarOnCollapse", hideSidebarOnCollapse.value); });
effect(() => { ls.set("mini.sidebarToggleStyle", sidebarToggleStyle.value); });
effect(() => { ls.set("mini.sidebarHoverReveal", sidebarHoverReveal.value); });
effect(() => { ls.set(resumePreference, resumeStripEnabled.value); });
effect(() => { ls.set("mini.topbar.search", topbarSearchEntry.value); });
effect(() => { ls.set("mini.topbar.relay", topbarRelayChip.value); });
effect(() => { ls.set("mini.topbar.voice", topbarVoiceButton.value); });
let persistedSidebarWidth = sidebarWidth.value;
ls.set("mini.sidebarWidth", persistedSidebarWidth);
effect(() => {
  const width = sidebarWidth.value;
  if (sidebarResizing.value || width === persistedSidebarWidth) return;
  ls.set("mini.sidebarWidthExplicit", true);
  ls.set("mini.sidebarWidth", width);
  persistedSidebarWidth = width;
});

/** First run: no apps in the active context and no connected account (and the person has not skipped it). */
const firstRunNow = computed(() => boot.value.state === "ready" && !onboarded.value && apps.value.length === 0 && (contexts.value?.accounts.length ?? 0) === 0);
/** Once this session started as a first run it stays one until onboarding is finished or skipped:
 *  onboarding itself installs apps (the engine pack, picked apps), which must not end it half-way. */
const firstRunLatched = signal(false);
effect(() => { if (firstRunNow.value) firstRunLatched.value = true; });
/** Onboarding left half-way (quit during first run) resumes, whatever got installed or joined meanwhile. */
const ONBOARDING_PROGRESS_KEY = "mini.onboarding.progress"; // pages/onboarding/logic.ts PROGRESS_KEY
const hasOnboardingProgress = (() => { try { return localStorage.getItem(ONBOARDING_PROGRESS_KEY) !== null; } catch { return false; } })();
export const firstRun = computed(() => !onboarded.value && (firstRunNow.value || ((firstRunLatched.value || hasOnboardingProgress) && boot.value.state === "ready")));
/** "Skip for now": into Mini with nothing set up. What there is to do stands in for the blank first page until something opens. */
export function skipOnboarding(): void {
  finishOnboarding();
  if (layout.peek().items.length) return;
  firstRunChoice.value = true;
  ls.set(FIRST_GOALS_WAIT, true);
  void loadBundledApps();
}
export function finishOnboarding() {
  onboarded.value = true;
  ls.set("mini.onboarded", true);
  try { localStorage.removeItem(ONBOARDING_PROGRESS_KEY); } catch { /* private mode */ }
}

// The frame: sidebar + top band + panes + overlays, global shortcuts and focus tracking.
import { memo } from "preact/compat";
import * as MINI from "@mini/types/appIds";
import { browserKeyOnce, browserShortcutCommand } from "./browserKeys";
import { wireCables } from "../state/cablesStore";
import { wireCircleIt } from "../state/circleitStore";
import { CircleIt } from "./CircleIt";
import { PointerTail } from "./PointerTail";
import { wirePointerTail } from "../state/pointerTailStore";
import { wireIslandControls } from "../state/islandControlsStore";
import { wireSurface } from "../state/oneSurfaceStore";
import { wireTabletRooms } from "../state/tabletRoomsStore";
import { wirePhoneShell } from "../state/phoneShellStore";
import { labZoomOut, wireLabs, labCommons, labCueSheet } from "../state/labs";
import { isCommonsKey } from "./commonsCommands";
import { CUE_GO } from "./cueSheetCommands";
import { runLabKey, wireLabKeys } from "./labKeys";
import { wireAppKeys } from "./appKeys";
import { wireRunKeys } from "./runKeys";
import { wireTrailItems } from "./trailItem";
import { recentsBlur, recentsKeyDown, recentsKeyUp, recentsOpen } from "./recentTabsKeys";
import { wireFrameSwipes } from "./frameSwipes";
import { wireLayoutRecall } from "../state/layoutRecallStore";
import { wireCairn } from "../state/cairnStore";
import { wireReceiptNote } from "../state/receiptNote";
import { wireMise } from "../state/miseStore";
import { wireClipKeep } from "../state/clipKeepStore";
import { wireUnsent } from "../state/unsent";
import { wireWaitingComments } from "../state/waitingComments";
import { wireSayItRun } from "./sayItRun";
import { wireRecdo } from "../state/recdoStore";
import { wireDeskTab } from "../state/deskTabStore";
import { wireCueSheet } from "../state/cueSheetStore";
import { wireCallAgent } from "./callAgent";
import { wirePremendedPortal } from "./premendedPortal";
import { wireClosedTabsBrowser } from "./closedTabsBrowser";
import { wireOpenLinksApps } from "./openLinksApps";
import { wireSitesWait } from "./sitesWait";
import { wireSiteCardsBrowser } from "./siteCardsBrowser";
import { wireFileCarry } from "../state/fileCarry";
import { wirePiecesBrowser } from "./piecesBrowser";
import { wireCarryBuilder } from "./carryBuilder";
import { wirePlayerLab } from "../state/playerLab";
import { wireProjectDeskFrames } from "./projectDeskFrames";
import { wirePlaceCopy } from "./placeCopyFrames";
import { wireMoveWork } from "./moveWorkFrames";
import { wireProjectFrames } from "./projectFrames";
import { wireWorkspaceNamesFrames } from "./workspaceNamesFrames";
import { wireProjectEnvFrames } from "./projectEnvFrames";
import { wireProjectKeepFrames } from "./projectKeepFrames";
import { wireProjectNamesFrames } from "./projectNamesFrames";
import { wireProjectPickFrames } from "./projectPickFrames";
import { wireProjectSessionFrames } from "./projectSessionFrames";
import { wireContactPickFrames } from "./contactPickFrames";
import { wireOtherScheduleFrames } from "./otherScheduleFrames";
import { wireTouchPortal } from "./touchPortal";
import { wireKinNotes } from "./kinNotes";
import { wireMakeApp } from "./makeApp";
import { wireKinMoves } from "./kinMoves";
import { wireStainRenames } from "./stainRenames";
import { wireStainNotes } from "./stainNotes";
import { wireStainForgotAgent } from "./stainForgotAgent";
import { wireKinBrowser } from "./kinBrowser";
import { wireGravityBrowser } from "./gravityBrowser";
import { wireNextThing } from "../state/nextThingStore";
import { wireDeskHour } from "../state/deskHourStore";
import { wireDashWrite } from "../state/dashWriteStore";
import { wireGrow } from "../state/growStore";
import { wireQuiet } from "../state/quietHour";
import { wireFocusDim } from "../state/focusDim";
import { wireSeasons } from "../state/seasonsStore";
import { wireMaterials } from "../state/materialsStore";
import { followGlanceLab, glanceAudience } from "../state/glanceSafeStore";
import { glanceWindowTitle } from "../state/glanceSafe";
import { wireDeskTape } from "../state/deskTapeStore";
import { wireChromeOnDemand } from "../state/chromeOnDemand";
import { barAway, barLeaving, barPeek, calm, topBar, wireBars } from "../state/bars";
import { wireBaton } from "../state/baton";
import { ChromeSeam } from "./ChromeSeam";
import { currentPeekEdge, edgeRevealOn, sidebarPeeking } from "../state/sidebarPeek";
import { PEEK_DELAY_MS } from "../state/sidebarPeekModel";
import { setupIsIn } from "../state/setupDraft";
import { effect } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { Button, markActed, useExit } from "@mini/kit";
import { focusNewFields } from "@mini/kit/src/fieldFocus";
import { keepFocusInView } from "@mini/kit/src/focusInView";
import { columns, sidePanelOf } from "../state/layout";
import {
  apps, dragging, finishOnboarding, skipOnboarding, focusView, focused, appById, itemTitle, layout, paletteOpen,
  setMode, shortcutsOpen, sidebarHidden, sidebarSheet, sidebarTint, sidebarToggleStyle, sidebarWidth, sidebarTransparency, titles, activeLabel, islandOpen, resolvedTheme, soloPane, firstRunChoice, firstRunFocusAgent,
} from "../state/store";
import { pushFocusedAppMenu, runNativeAppMenuCommand, shellAppActions } from "../state/nativeAppMenu";
import { usableAppActions } from "../state/teamWrites";
import { setAppMenuHandler } from "../state/desktopBridge";
import { installOcclusion, occlude, postDesktop } from "../state/occlusion";
import { onLinuxDesktop, setNativeTitle } from "../state/popWindows";
import { installGlassBridge } from "../state/glassBridge";
import { installWindowBackdrop } from "../state/windowBackdrop";
import { effectiveLook } from "../state/glass";
import { closeMainWindow } from "./closeMain";
import { installMenus } from "../state/menus";
import { notifyView } from "./appCommand";
import { lassoPrefs } from "../state/lasso";
import { runCommandSoon } from "./commandsLoader"; // the list itself is not on the first frame
import { stepWorkspace } from "../state/workspaceStep";
import "./native.css";
import "./liquid.css";
import { resolvePage } from "../state/pages";
import { Overlays } from "./FrameOverlays";
import { CorePage } from "./CorePage";
import { launcherOpen, toggleLauncher } from "../state/launcher";
import { isLabKey, isShellKey, shellKeyOf, type ShellKey } from "@mini/types/shellKeys";

import { Panes, isInteracting, arrange } from "./Panes";
import { FrameLayer } from "./layer/FrameLayer";
import { CALM_VIEW } from "../state/shortcutsModel";
import { sidebarWidthPx, useSidebarWidthVar } from "./sidebar/widthVar";
import { currentSlideW, isReducedMotion, sidebarGlidingOut, sidebarSliding, useSidebarSlide } from "./sidebarSlide";
import { Sidebar } from "./Sidebar";
import { frameDef } from "./frames/registry";
import { trafficLights, trafficRoom } from "./frames/actions";
import { packFrame } from "../state/themePack";
import { SIDEBAR_DRAG } from "./sidebar/dnd";
import { TopBand, toggleSidebar } from "./TopBand";
import { ToolsPanel, toolsWidthNow } from "./ToolsPanel";
import { registerToolsEnv, setToolsOpen, toolsOpen, toolsPlace, toolsResizing } from "../state/toolsPanel";
import { isRuntimeWindow as toolsRuntimeWindow, phoneMode as toolsPhone, winW as toolsWinW } from "../state/store";
import { wireNarrowSheet } from "./narrowSheet";
import { frontPane, giveFocus, installFocusKeeper } from "./focusKeeper";
import { installPageBack } from "./pageBack";
import { focusFrontView, holdFocus } from "./focusReturn";
import { FrameInbox } from "./Inbox";
import { NowLone } from "./NowBar";
import { BandDock, bandDockHeight } from "./BandDock";
import { bandDockResizing } from "../state/bandDock";
import { WindowCaption } from "./WindowCaption";
import { windowDrag } from "./windowDrag";
import { RoomAbove } from "./RoomAbove";
import { ResumeStrip, resumeShown } from "./ResumeStrip";
import { WhatsNewMount } from "./WhatsNew";
import { FirstRunChoice } from "./FirstRunChoice";
import { layoutMode, wireLayoutMode } from "../state/layoutMode";
import { fullScreen, fullScreenAvailable, isFullScreenKey } from "../state/fullScreen";
import { exitSkin, shellSkin, shellStageMode, stageHostResize, stagedSidebarMode, toggleSkin, wireStageMode } from "../state/stageMode";
import { desktopAppearance, sidebarResizing, layout as layoutState, wireKindFixes } from "../state/store";
import { wireLedgerLinks } from "./PaneTouch";
import { SkinExit } from "./SkinExit";
import { MagnetOverlay } from "./MagnetOverlay";
import { RuntimeSwitcher, openRuntimeSwitcher, toggleRuntimeSwitcher } from "./RuntimeSwitcher";
import type { ArrangeAction } from "../state/arrange";
import { editableSaveTarget, topbarShortcut } from "../state/topbarActions";
import { comboOf, handleLayoutEditKey, phase as layoutEditPhase, wireLayoutEdit } from "../state/layoutEdit";
import { wireSharedLayouts } from "../state/sharedLayouts";
import { whenIdle } from "../state/idle";
import { wireFrameLink } from "./layoutEdit/frameLink";
import { handleCentrally } from "./bridge";
import { glideFromFrame } from "../state/glideStore";
import { isQuickStyleKey, toggleQuickStyle } from "../state/quickStyle";
import { LayoutEditHost } from "./layoutEdit/LayoutEditHost";
import { settingsKey, settingsKeyFromFrame } from "./layoutEdit/pointGesture";
import { keyShown, runForwardedHyper, shellKeyStillBound, shortcutKey, wireShortcuts } from "../state/shortcuts";
import { wireGestures } from "../state/gestures";
import { wireThemeWipe } from "../state/themeWipeShell";
import { HyperMap } from "./HyperMap";
import { Glide } from "./Glide";
import { pastedHandFromFrame } from "./PastedHand";
import { RemoteHandMount } from "./RemoteHand";
import { windowBarKey } from "./palette/barPanes";
import { FirstHintMount } from "./FirstHint";
import { fastUse, wireFirstHints } from "../state/firstHints";
import { wireFirstWeek } from "../state/firstWeek";
import { wireMoments } from "../state/moments";
import { wireNextSteps } from "./nextSteps";
import { runMoment } from "./momentActions";
import { USEFUL_STEPS } from "./firstWeekSteps";
import { labMoving } from "../state/labSignals";
import { currentReaders } from "../state/movingStore";
import "../state/elsewhereStore"; // answers `places.count`, `places.read` and `places.look`
import "../state/besideViews"; // answers `beside.list` and keeps what each view has open (`beside.note`, `beside.item`)

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** The shell's reserved global shortcuts (@mini/types/shellKeys): pressed in the shell, or in an app frame and forwarded as `shell.key`. */
function runShellKey(k: ShellKey) {
  markActed(); // Pressed in a frame or a page, it is a press here all the same: what it changes is followed by the eye.
  // The keys first-run hints teach (state/firstHints.ts): a person who presses one knows it, so its hint never shows.
  if (k === "Mod+K" || k === "Mod+Shift+K") fastUse("palette");
  else if (k === "Mod+\\") fastUse("sidebar");
  if (k === "Mod+K") paletteOpen.value = !paletteOpen.value;
  else if (k === "Mod+Shift+K") windowBarKey(); // with labs.bar the bar for the whole window; otherwise ⌘K (frame/palette/barPanes.ts)
  else if (k === "Mod+Shift+A") toggleLauncher();
  else if (k === "Mod+,") settingsKey(); // Settings, or with labs.point the part under the pointer (layoutEdit/pointGesture.ts)
  else if (k === "Mod+/") shortcutsOpen.value = !shortcutsOpen.value;
  else if (k === "Mod+\\") toggleSidebar();
  else if (k === "Mod+;") runCommandSoon("toggleToolsPanel");
  else if (k === "Mod+Shift+;") runCommandSoon("toggleSidePanels");
}
/** First-week steps: the import page leads somewhere only with Moving day on and a Browser app that can import. */
const importIsReady = (): boolean => labMoving.peek() && currentReaders().bookmarksFile;
/** A reserved combo pressed outside the shell's own document is the shell's to run: not while the layout editor is on (its keys
 *  come first in the shell too), and not when the person moved its action to another key (Settings › Shortcuts). */
const forwardedShellKeyTaken = (combo: ShellKey): boolean => layoutEditPhase.peek() === "off" && shellKeyStillBound(combo);

/**
 * A shell shortcut pressed while a native page had the keyboard (Windows and Linux, which have no native menu to catch it;
 * `window.__MINI_SHELL__.shellKey`, main.tsx). Under the same rules as the same combo forwarded from an app frame: a reserved
 * key as `shell.key`, a lab key as `shell.labkey` (frame/labKeys.ts). False when the shell does not take it now.
 */
export function runNativePageShellKey(combo: unknown): boolean {
  if (isLabKey(combo)) return runLabKey(combo);
  if (!isShellKey(combo) || !forwardedShellKeyTaken(combo)) return false;
  runShellKey(combo);
  return true;
}

// Keyboard focus in an app frame keeps keydown from the shell's window; the frame's SDK runtime forwards the reserved
// combos instead.
function wireShellKeys() {
  handleCentrally("shell.key", (ctx, msg) => {
    if (!forwardedShellKeyTaken(msg.combo)) return;
    // ⌘, from an app that says where its pointer is: that app's part, with labs.point (layoutEdit/pointGesture.ts).
    if (msg.combo === "Mod+,") settingsKeyFromFrame(ctx, msg.point);
    else runShellKey(msg.combo);
  });
  handleCentrally("shell.hyper", (_ctx, msg) => { if (layoutEditPhase.peek() !== "off") return; markActed(); runForwardedHyper(msg.code); });
  // The Glide chord from a frame (lab `labs.glide`; the frame listens for it only while the shell says the lab is on).
  handleCentrally("shell.glide", (_ctx, msg) => { if (layoutEditPhase.peek() === "off") glideFromFrame(msg.act); });
  // Escape or a press in a frame while Copy as call's ring is up (the frame says so only while asked): the ring goes.
  handleCentrally("shell.dismiss", () => pastedHandFromFrame());
}
const desktop = !!(window as any).__MINI__?.token;
/** macOS draws its traffic lights over the top-left corner of the window; Windows and Linux keep a native title bar. The room
 * kept for them (`.traffic`) is trafficRoom(), read at render: it is released in full screen, where they are hidden. */
const traffic = trafficLights();
/** Windows draws no native frame: the shell draws the caption buttons (WindowCaption.tsx). */
const frameless = desktop && (window as any).__MINI__?.platform === "windows";

// Pop-ups over native pages: kit overlays hold occlusion; the island card (its own element) too.
installOcclusion();
installMenus(); // menus end on navigation and on the desktop's native-click report (state/menus.ts)
effect(() => (islandOpen.value ? occlude("island") : undefined));
// The sidebar as a floating sheet (rail / hidden modes) sits over the panes too.
effect(() => (sidebarSheet.value && stagedSidebarMode.value !== "full" ? occlude("sidebar-sheet") : undefined));
// The sidebar transparency washes Classic's vibrant plane (native.css); Liquid Glass paints no plane (liquid.css).
effect(() => {
  const value = effectiveLook.value === "liquid" ? null : sidebarTransparency.value;
  const root = document.documentElement;
  root.toggleAttribute("data-sidebar-transparency", value !== null);
  if (value === null) root.style.removeProperty("--sidebar-transparency");
  else root.style.setProperty("--sidebar-transparency", `${value}%`);
});
// The kit places menus, dialogs and sheets outside the shell's tree: it learns from <html> that the window buttons are shown.
effect(() => { document.documentElement.toggleAttribute("data-traffic-room", trafficRoom()); });
// The window's glass and traffic lights follow the shell's theme (macOS appearance).
effect(() => postDesktop({ type: "window", op: "appearance", value: desktopAppearance.value }));
// Liquid Glass: settings and `data-glass` rects to the native layer; its `supported` answer enables the Look switch.
installGlassBridge({ dark: () => resolvedTheme.value === "dark" });
installWindowBackdrop();

/** Ctrl+Alt+key on the focused pane. True when the key is one of ours (it is then consumed even if the action is refused, and the refusal is spoken). */
function arrangeKey(e: KeyboardEvent): boolean {
  const f = focused.value;
  const c = e.code;
  const arrow = c === "ArrowLeft" ? "left" : c === "ArrowRight" ? "right" : c === "ArrowUp" ? "up" : c === "ArrowDown" ? "down" : null;
  if (c === "KeyM" && !e.shiftKey) { openRuntimeSwitcher(); return true; }
  if (!f) return false;
  let a: ArrangeAction | null = null;
  if (arrow && e.shiftKey) a = { kind: "movePane", dir: arrow };
  else if (arrow === "left" || arrow === "right") {
    const cols = columns(layout.value);
    const i = cols.findIndex((x) => x.id === f.id);
    const next = cols[(i + (arrow === "left" ? -1 : 1) + cols.length) % (cols.length || 1)];
    if (next && next.id !== f.id) focusView(next.id);
    return true;
  }
  else if (e.shiftKey) return false;
  else if (c === "BracketLeft") a = { kind: "attachBeside", side: "left" };
  else if (c === "BracketRight") a = { kind: "attachBeside", side: "right" };
  else if (c === "Backslash") { a = { kind: "split", axis: "row" }; fastUse("split"); }
  else if (c === "KeyD") a = { kind: "detach" };
  else if (c === "KeyA") {
    // A lone view's controls are in the band (zero redundancy), not in its pane.
    const sel = soloPane.value?.id === f.id ? '.topband .tb-view button[aria-label="View options"]' : `.pane[data-pane="${CSS.escape(f.id)}"] button[aria-label="View options"]`;
    document.querySelector<HTMLElement>(sel)?.click();
    return true;
  }
  if (!a) return false;
  arrange(a, f.id);
  return true;
}


const recentsBlurNow = (): void => { recentsBlur(); };
function useGlobalKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The person's own keys and the Hyper layer (Settings › Shortcuts, state/shortcuts.ts): a moved key or a Hyper chord
      // runs here; a default key whose action moved away is left to the page. Not while the layout editor has the keyboard.
      if (layoutEditPhase.peek() === "off") {
        const own = shortcutKey(e, undefined, focused.peek()?.appId === MINI.browser);
        if (own !== "default") return;
      }
      // The layout editor (⌘⇧E always; Esc, Enter, ⌘Z, ⇧⌘Z and Delete only while editing). First, so nothing else takes its keys.
      const combo = !e.repeat && !e.isComposing && !e.defaultPrevented ? comboOf(e, isMac) : null;
      if (combo && (combo === "Mod+Shift+E" || layoutEditPhase.peek() !== "off")) {
        const t = e.target instanceof Element ? e.target : null;
        const field = editableSaveTarget(e);
        const control = !!t?.closest("button:not([role=radio]), a, [role=checkbox], select");
        const overlay = paletteOpen.value || launcherOpen.value || shortcutsOpen.value;
        const skip = combo !== "Mod+Shift+E" && (overlay || (combo !== "Escape" && (field || ((combo === "Enter" || combo === "Delete") && control))));
        if (!skip && handleLayoutEditKey(combo)) { e.preventDefault(); e.stopPropagation(); return; }
      }
      // F11 toggles full screen on Windows and Linux (a Mac keeps F11 for the system; frame/fullScreenCommands.ts). It is also the way
      // out, so it is never refused for the launcher strip while the window is full screen.
      if (isFullScreenKey(e) && (fullScreen.peek() || fullScreenAvailable(shellStageMode.peek() === "launcher-strip"))) { e.preventDefault(); e.stopPropagation(); runCommandSoon("toggleFullScreen"); return; }
      // The Look panel (⌘⇧L / Ctrl+Shift+L), before the Browser's ⌘L: it does nothing while the layout editor is on or Mini is locked.
      if (!e.repeat && !e.isComposing && !e.defaultPrevented && isQuickStyleKey(e, isMac)) { e.preventDefault(); e.stopPropagation(); toggleQuickStyle(); return; }
      // Fallback for Mac hosts without the native Cmd+S menu item. Keep their existing Save precedence.
      const mini = (window as Window & { __MINI__?: { desktop?: boolean; platform?: string } }).__MINI__;
      if (mini?.desktop && mini.platform === "macos" && e.key === "s" && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.repeat && !e.isComposing && !e.defaultPrevented && document.hasFocus()) {
        if (!editableSaveTarget(e) && !topbarShortcut(e, isMac)) { e.preventDefault(); e.stopPropagation(); toggleSidebar(); fastUse("sidebar"); return; }
      }
      // Focus mode (⌘⇧\\) and peeking at the hidden sidebar (⌘⌥\\): by code, as Shift and Alt change what `\\` types.
      // Not AltGr (Ctrl+Alt on Windows): a German keyboard types a backslash with it.
      if (e.code === "Backslash" && (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && (e.shiftKey !== e.altKey) && !e.repeat && !e.isComposing && !e.defaultPrevented && !e.getModifierState?.("AltGraph")) {
        e.preventDefault(); e.stopPropagation();
        if (e.shiftKey) runCommandSoon("focusMode"); else { runCommandSoon("peekSidebar"); fastUse("sidebar"); }
        return;
      }
      // Pane arrangement by keyboard (collaborative-sdk-and-accessibility.md § 6.2): Ctrl+Alt on every platform. AltGr
      // reports as Ctrl+Alt on Windows and types characters there, so it is left alone. A Ctrl+Alt chord that is not an arrangement key
      // goes on to the Browser's keys below (Ctrl+Alt+K is Agent storage); the Alt guard after them still keeps the rest for the page.
      if (e.ctrlKey && e.altKey && !e.metaKey && !e.repeat && !e.isComposing && !e.getModifierState?.("AltGraph") && arrangeKey(e)) { e.preventDefault(); e.stopPropagation(); return; }
      // Workspace switching (Ctrl+Shift+[ / ] on all OSes, or Alt+Shift+ArrowLeft/Right outside editable fields).
      if (e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey && (e.code === "BracketLeft" || e.code === "BracketRight")) {
        e.preventDefault(); e.stopPropagation();
        stepWorkspace(e.code === "BracketLeft" ? -1 : 1);
        return;
      }
      if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowLeft" || e.key === "ArrowRight") && !editableSaveTarget(e)) {
        e.preventDefault(); e.stopPropagation();
        stepWorkspace(e.key === "ArrowLeft" ? -1 : 1);
        return;
      }
      const mod = isMac ? e.metaKey : e.ctrlKey;
      const stop = () => { e.preventDefault(); e.stopPropagation(); };
      // Lasso area capture (⌘⇧2 / Ctrl+Shift+2): by code, as Shift changes what `2` types (and ⌘1/2/3 below set the layout).
      if (e.code === "Digit2" && mod && e.shiftKey && !e.altKey && !e.repeat && !e.isComposing && !e.defaultPrevented && lassoPrefs.peek().enabled && !paletteOpen.value && !launcherOpen.value) { stop(); runCommandSoon("lasso.capture"); return; }
      // Zoom out to the desk (⌘⇧D / Ctrl+Shift+D; labs.zoomout): by code, before the Browser's keys. With the lab off the key is left alone.
      if (e.code === "KeyD" && mod && e.shiftKey && !e.altKey && !e.repeat && !e.isComposing && !e.defaultPrevented && labZoomOut.peek() && !paletteOpen.value && !launcherOpen.value && layoutEditPhase.peek() === "off") { stop(); runCommandSoon("zoomout.toggle"); return; }
      // Standing in the Commons (⌘⇧H / Ctrl+Shift+H; labs.commons): in and out of the view, by code. With the lab off the key is left alone.
      if (isCommonsKey(e, isMac) && labCommons.peek() && !paletteOpen.value && !launcherOpen.value && layoutEditPhase.peek() === "off") { stop(); runCommandSoon("commons.toggle"); return; }
      // The cue sheet's key (⌘⇧G / Ctrl+Shift+G; labs.cuesheet): open the sheet, then the next cue. By code, before the Browser's keys. With the lab off the key is left alone.
      if (e.code === "KeyG" && mod && e.shiftKey && !e.altKey && !e.repeat && !e.isComposing && !e.defaultPrevented && labCueSheet.peek() && !paletteOpen.value && !launcherOpen.value && layoutEditPhase.peek() === "off") { stop(); runCommandSoon(CUE_GO); return; }
      const focusedItem = focused.value ?? layout.value.items.find((i) => i.slot !== "sidebar-panel");
      if (focusedItem?.appId === MINI.browser && !paletteOpen.value && !launcherOpen.value && !e.defaultPrevented) {
        // Ctrl+Tab: the Browser's recent-tabs list, driven from here while the keyboard is not in the Browser's own window.
        if (recentsKeyDown(e)) { stop(); return; }
        const cmd = browserShortcutCommand(e, mod);
        if (cmd) {
          stop();
          // Keep held one-shot chords consumed without running the action again.
          if (!e.repeat || !browserKeyOnce(cmd)) void notifyView(focusedItem.id, cmd);
          return;
        }
      }
      if (!mod || e.altKey) return;
      const k = e.key;
      const shellKey = shellKeyOf(e, isMac);
      if (shellKey) { stop(); runShellKey(shellKey); }
      else if ((k === "f" || k === "F") && e.shiftKey) { if (layoutMode.value === "shell") { stop(); toggleSkin(); } }
      // Not Backquote: ⌘` and ⌘~ cycle the app's windows on macOS and must stay the system's.
      else if ((k === "m" || k === "M") && e.shiftKey) { stop(); toggleRuntimeSwitcher(); }
      else if (k === "1" || k === "2" || k === "3") { stop(); setMode(Number(k) as 1 | 2 | 3); if (k !== "1") fastUse("split"); }
      else if ((k === "w" || k === "W") && e.shiftKey) { stop(); closeMainWindow(); }
      else if (k === "w" || k === "W") { stop(); runCommandSoon("closeView"); }
    };
    window.addEventListener("keydown", onKey);
    // The recent-tabs list lands when Control comes up and closes when the window loses the keyboard.
    const onKeyUp = (e: KeyboardEvent) => { if (recentsOpen()) recentsKeyUp(e); };
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", recentsBlurNow);
    // Clicking into an app iframe moves focus there: the window blurs and the iframe becomes the active element.
    const onBlur = () => setTimeout(() => {
      const a = document.activeElement;
      if (a instanceof HTMLIFrameElement && a.dataset.item) focusView(a.dataset.item);
    }, 0);
    window.addEventListener("blur", onBlur);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onKeyUp); window.removeEventListener("blur", recentsBlurNow); window.removeEventListener("blur", onBlur); };
  }, []);
}

export { Overlays };
/** The dimmed layer behind the sidebar sheet. Its own component so it fades out when the sheet closes (kit exit.ts). */
function SidebarScrim({ clear }: { clear?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useExit(ref);
  return <div ref={ref} class={clear ? "sb-scrim sb-scrim-clear" : "sb-scrim"} aria-hidden="true" onClick={() => { sidebarSheet.value = false; }} />;
}
/** The shell's children a covering page leaves alone (see the effect in Frame). */
const COVER_KEEPS = ".main, .frame-layer, .toasts, .sr-only, .vi-host, .vi-session";

/** How long the first run waits for the Agent's frame to be drawn before it leaves focus alone. */
const FIRST_RUN_FOCUS_MS = 5000;

export function Frame() {
  useGlobalKeys();
  useEffect(() => installFocusKeeper(), []);
  useEffect(() => installPageBack(), []);
  useEffect(() => focusNewFields(), []);
  useEffect(() => keepFocusInView(), []);
  // The first run opened the Agent: its frame takes keyboard focus once (the Agent then moves it into its message box), so a new
  // person can type straight away. A cold first load can take longer than a switch, so the wait is longer than the default.
  const focusAgent = firstRunFocusAgent.value;
  useEffect(() => { if (focusAgent) { firstRunFocusAgent.value = false; focusFrontView(FIRST_RUN_FOCUS_MS); } }, [focusAgent]);
  // Narrow window (flow SHL-30): a sheet opened under 800 px is put away when the sidebar comes back to the side.
  useEffect(() => wireNarrowSheet(), []);
  useEffect(() => wireSitesWait(), []);
  useEffect(() => { wireLayoutMode(); wireStageMode(); wireLabs(); wireLayoutEdit(); wireFrameLink(); wireShellKeys(); wireRunKeys(); wireAppKeys(); wireTrailItems(); wireLayoutRecall(); wireShortcuts(); wireGestures(); wireCairn(); wireReceiptNote(); wireMise(); wireDeskTape(); wireThemeWipe(); wireSeasons(); wireQuiet(); wireKindFixes(); wireLedgerLinks(); wireCables(); wireNextThing(); wireDashWrite(); wireGrow(); wireMaterials(); wireFocusDim(); wireSayItRun(); wireRecdo(); wireCallAgent(); wireSurface(); wireTabletRooms(); wirePhoneShell(); wireChromeOnDemand(); wireBars(); wireCircleIt(); wireBaton(); wireDeskTab(); wirePointerTail(); wireCueSheet(); wireLabKeys(); wirePremendedPortal(); wireClosedTabsBrowser(); wireOpenLinksApps(); wireSiteCardsBrowser(); wireFileCarry(); wirePiecesBrowser(); wirePlayerLab(); wireProjectFrames(); wireWorkspaceNamesFrames(); wireProjectEnvFrames(); wireOtherScheduleFrames(); wireTouchPortal(); wireKinNotes(); wireMakeApp(); wireKinMoves(); wireStainRenames(); wireStainNotes(); wireStainForgotAgent(); wireKinBrowser(); wireGravityBrowser(); wireIslandControls(); wireDeskHour(); wireFrameSwipes(); wireFirstHints(); wireFirstWeek(importIsReady, USEFUL_STEPS); wireMoments(runMoment); wireProjectNamesFrames(); wireProjectDeskFrames(); wireProjectSessionFrames(); wireProjectPickFrames(); wireProjectKeepFrames(); wireCarryBuilder(); wireContactPickFrames(); wirePlaceCopy(); wireMoveWork(); wireClipKeep(); wireUnsent(); wireWaitingComments(); }, []);
  // The team's layout is read from the host and lands after the first screen either way: its wiring waits for a quiet
  // moment, so the app on screen has the main thread and the connections first.
  useEffect(() => whenIdle(wireSharedLayouts), []);
  useEffect(() => whenIdle(wireNextSteps), []);
  // The history of settings changes (Settings › General › Changes) follows from the start, so a change made anywhere is on it.
  useEffect(() => whenIdle(() => { void import("../pages/settings/settingsHistory").then((m) => { m.wireSettingsHistory(); }, () => {}); }), []);
  const lm = layoutMode.value;
  // A full-window core page (Themes) stands over the shell; drawn into the class so a re-render never drops it.
  const themesCover = layoutState.value.items.some((i) => i.appId === "core" && i.viewId === "themes");
  // A frame draws its own chrome and owns the stage inset, so the sidebar's mode does not apply.
  const def = frameDef(packFrame.value);
  const mode = def ? "hidden" : stagedSidebarMode.value;
  const stage = shellStageMode.value;
  const cols = columns(layout.value);
  const shell = useRef<HTMLDivElement>(null);
  useSidebarWidthVar(shell, mode === "full");
  // A grip drag (Panes `resizing`) or a pane drag: read here, in render, so the class follows both signals.
  const interacting = isInteracting();
  const focusCol = !layout.value.items.length || !focused.value ? "none" : cols[0]?.id === focused.value.id ? "first" : "other";
  // Edge reveal (flow TAB-27): the pointer resting at the edge (or on the rail) slides the sidebar over the panes; it never
  // takes focus, and goes when the pointer leaves, on Escape or when a row is picked (state/sidebarPeek.ts).
  const peek = sidebarPeeking.value;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const peekHovered = useRef(false);
  const cancelPeek = () => clearTimeout(timer.current);
  const showPeek = () => { if (!edgeRevealOn.peek() || sidebarSheet.peek()) return; peekHovered.current = true; sidebarPeeking.value = true; sidebarSheet.value = true; };
  const startPeek = () => {
    if (sidebarSheet.value || !edgeRevealOn.value) return;
    cancelPeek();
    timer.current = setTimeout(showPeek, PEEK_DELAY_MS);
  };
  // A press on the edge reveals at once; preventing the press keeps focus where it was.
  const pressEdge = (event: MouseEvent) => { if (event.button !== 0) return; event.preventDefault(); cancelPeek(); showPeek(); };
  const onOverlayPeekEnter = useRef(() => { peekHovered.current = true; }).current;
  const leavePeekRef = useRef((event: MouseEvent, menuFocused = false) => {
    cancelPeek();
    if (event.relatedTarget instanceof Node && document.querySelector(".sidebar.sheet")?.contains(event.relatedTarget)) return;
    peekHovered.current = false;
    if (sidebarPeeking.peek() && !menuFocused && !document.querySelector(".sidebar.sheet")?.contains(document.activeElement)) sidebarSheet.value = false;
  }).current;
  const blurPeekRef = useRef((event: FocusEvent) => {
    const next = event.relatedTarget;
    if (!peekHovered.current && !(next instanceof Node && document.querySelector(".sidebar.sheet")?.contains(next))) sidebarSheet.value = false;
  }).current;
  const leavePeek = leavePeekRef;
  const blurPeek = blurPeekRef;
  // Turning the setting off, a lock, Presenting or Glance-safe puts a pointer peek away (and stops one on its way).
  useEffect(() => { if (edgeRevealOn.value) return; cancelPeek(); if (peek) sidebarSheet.value = false; }, [edgeRevealOn.value, peek]);
  useEffect(() => { cancelPeek(); }, [mode]);
  useEffect(() => cancelPeek, []);
  const f = focused.value;
  // The native menu's actions come from the app rows the shell already holds (`shellAppActions`), never from
  // `GET /actions`: the menu reads an action's id, title and required inputs, not its schemas.
  useEffect(() => {
    if (!desktop) return;
    setAppMenuHandler((cmd) => { void runNativeAppMenuCommand(cmd, shellAppActions.value); });
  }, []);
  useEffect(() => {
    if (!desktop || !traffic) return;
    pushFocusedAppMenu(f, f ? appById.value.get(f.appId) : undefined, usableAppActions.value);
  }, [f?.id, f?.appId, apps.value, usableAppActions.value]);
  // A full-window core page (Themes) stands over the whole shell: what it hides must not stay reachable by Tab or a screen reader.
  // That is every child of the shell but the stage, the frame layer (its pages are hidden by the layer itself), the toasts, the live
  // regions and the voice host (a live voice session stays): the sidebar and band, and whatever a theme frame draws around the stage
  // (rail, strip, ruler, dock, dial, bar), which is found by what it is not so a new frame needs no entry here.
  const covering = useRef(false);
  // What the cover made inert, so uncovering gives back only that: a frame's closed drawer keeps the inert it set itself.
  const coveredByPage = useRef(new Set<Element>());
  useEffect(() => effect(() => {
    const over = layoutState.value.items.some((i) => i.appId === "core" && i.viewId === "themes");
    const root = shell.current;
    if (!root) return;
    const mine = coveredByPage.current;
    const cover = (el: Element, on: boolean) => {
      if (on) { if (!el.hasAttribute("inert")) { el.setAttribute("inert", ""); mine.add(el); } }
      else if (mine.delete(el)) el.removeAttribute("inert");
    };
    const apply = () => {
      for (const el of root.children) if (!el.matches(COVER_KEEPS)) cover(el, over);
      // Inside the stage everything but the page's own chain of boxes: the other panes, the resume strip and dock, and the strip
      // or header a frame draws on the covering page's own pane (its split and menu buttons).
      const stage = [...root.children].find((c) => c.matches(".main")) ?? null;
      const desk = over ? stage?.querySelector(".th-desk") : null;
      const keep = new Set<Element>();
      for (let el: Element | null = desk ?? null; el && el !== stage; el = el.parentElement) keep.add(el);
      const inside = stage ? [...[...stage.children].filter((c) => c.matches(".resume-strip, .banddock")), ...stage.querySelectorAll(".phead, .pane, .pane > *")] : [];
      for (const el of inside) cover(el, over && !keep.has(el));
    };
    // Making the shell inert takes focus off it, so where it was is kept first: the page gives it back when it closes.
    if (over && !covering.current) holdFocus();
    covering.current = over;
    if (!over) { for (const el of mine) el.removeAttribute("inert"); mine.clear(); return; }
    apply();
    // A frame can mount its chrome late (a drawer, a strip that waits for the layout): it is covered the moment it appears.
    const watch = new MutationObserver(apply);
    watch.observe(root, { childList: true, subtree: true });
    return () => watch.disconnect();
  }), []);
  // Glance-safe (Labs): listen and tick only while the lab is on; turning it off lets go of everything it set.
  useEffect(() => followGlanceLab(), []);
  // Keep document.title reactive in a signal effect so tab title / terminal cwd updates never re-render <Frame>.
  useEffect(() => effect(() => {
    const cur = focused.value;
    const live = cur ? titles.value[cur.id]?.title : "";
    const t = cur ? live || itemTitle(cur).title || itemTitle(cur).app : "";
    // Glance-safe (Labs): the window title shows outside the window (Mission Control, the Window menu, a shared window), so it
    // gets the short line the sidebar gives a row whenever the sidebar would.
    const shown = cur ? glanceWindowTitle(t, itemTitle(cur).app, glanceAudience.value) : t;
    document.title = [shown, activeLabel.value.project, activeLabel.value.workspace, "Mini"].filter(Boolean).join(" · ");
    // Linux shows the title in the title bar, the taskbar and the window switcher: the desktop makes it "Notes - Mini".
    if (onLinuxDesktop()) setNativeTitle(shown);
  }), []);

  const sliding = sidebarSliding.value;
  // The right column takes its room from the stage only while it is drawn there and holds a view.
  const tools = !def && toolsPlace.value === "right" && !!sidePanelOf(layoutState.value);
  // Retarget an in-flight expansion when the preference changes. Outside a
  // slide, grip drags still update the CSS variable without rendering Frame.
  useSidebarSlide(shell, mode, sliding ? sidebarWidth.value : sidebarWidth.peek(), sidebarResizing.peek(), !def && lm === "shell");
  const slideW = sliding ? currentSlideW() : null;
  return (
    <div ref={shell} class={`shell ${mode === "rail" ? "rail" : mode === "hidden" ? "nosb" : ""}${desktop ? " desktop" : ""}${trafficRoom() ? " traffic" : ""}${frameless ? " frameless" : ""}${dragging.value ? " is-dragging" : ""}${dragging.value?.startsWith(SIDEBAR_DRAG) ? " sb-dragging" : ""}${(interacting && !dragging.value) || bandDockResizing.value ? " is-resizing" : ""}${lm !== "shell" ? " focus-mode" : ""}${sidebarResizing.value ? " sb-live" : ""}${sliding ? " sb-anim sb-live sb-sliding" : ""}${stageHostResize.value ? " host-stage" : ""}${soloPane.value ? " solo-pane" : ""}${themesCover ? " is-covered" : ""}${tools ? " has-tools" : ""}${toolsResizing.value ? " is-resizing" : ""}`} data-tint={sidebarTint.value} data-layout-mode={lm} data-stage={stage} data-skin={shellSkin.value} data-focus-col={focusCol}
      data-chrome={!def && barAway.value ? "seam" : undefined} data-bar-peek={def ? undefined : barPeek.value ? "" : barLeaving.value && barAway.value ? "out" : undefined} data-topbar={!def && topBar.value === "slim" && lm === "shell" ? "slim" : undefined}
      style={def ? undefined : { "--sbw": slideW !== null ? `${slideW}px` : mode === "full" ? sidebarWidthPx() : mode === "rail" ? "var(--rail-w)" : "0px", "--rpw": tools ? `${toolsWidthNow()}px` : "0px" }}>
      <a class="skip" href="#main" onClick={(e) => { e.preventDefault(); const id = focused.value?.id; giveFocus((id ? document.querySelector<HTMLElement>(`iframe[data-item="${CSS.escape(id)}"]`) : null) ?? frontPane()); }}>Skip to content</a>
      {def ? <><def.Chrome /><FrameInbox /><NowLone /></> : (
        <>
          {(mode !== "hidden" || sidebarGlidingOut.value) && <Sidebar onPeekEnter={startPeek} onPeekCancel={cancelPeek} onPeekLeave={leavePeek} />}
          {/* Out of the way, by the person or because the window is too narrow for it, it comes back at the window's edge. Not at phone widths. */}
          {mode === "hidden" && lm === "shell" && (sidebarHidden.value || (stage === "full-shell" && !toolsPhone.value)) && edgeRevealOn.value && <div class="sb-edge" data-edge={currentPeekEdge()} aria-hidden="true" onMouseEnter={startPeek} onMouseLeave={leavePeek} onMouseDown={pressEdge} />}
          <TopBand />
        </>
      )}
      {/* Chrome on demand (labs.chromeond): the seam the band settles into, and its ways back. */}
      <ChromeSeam band={!def} traffic={trafficRoom()} />
      <main id="main" class={`main${resumeShown.value ? " has-resume" : ""}${bandDockHeight() ? " has-banddock" : ""}`} style={bandDockHeight() ? { "--bdock-h": `${bandDockHeight()}px` } : undefined} data-glass="" data-glass-id="stage" data-glass-tint="content"><ResumeStrip /><BandDock /><RoomAbove /><Panes />{firstRunChoice.value && <FirstRunChoice />}</main>
      {/* The side panel as the right column (state/toolsPanel.ts): a view kept beside the work, or the tab that reopens it. */}
      {!def && <ToolsPanel />}
      {/* Every app iframe of the window: placed over the slots above, never re-parented (frame/layer/). */}
      <MemoFrameLayer />
      {!def && sidebarToggleStyle.value === "overlay" && mode === "hidden" && sidebarHidden.value && !peek ? (
        <OverlaySidebarHost onPeekEnter={onOverlayPeekEnter} onPeekLeave={leavePeek} onPeekBlur={blurPeek} />
      ) : (
        !def && sidebarSheet.value && (mode !== "full") && (
          <>
            {!peek && <SidebarScrim />}
            <Sidebar sheet peek={peek} onPeekEnter={onOverlayPeekEnter} onPeekLeave={leavePeek} onPeekBlur={blurPeek} />
          </>
        )
      )}
      {lm === "shell" && stage === "full-skin" && <SkinExit label={calm.value ? "Leave the calm view" : undefined} shortcut={calm.value ? keyShown(CALM_VIEW) : undefined} onExit={() => { exitSkin(); focusFrontView(); }} />}
      <StaticShellLayers />
    </div>
  );
}

// What decides where the side panel is drawn (state/toolsPanel.ts): a themed frame draws its own side surfaces, so the
// right column belongs to the Classic frame, the ordinary shell and the full stage, in a window with room for it.
registerToolsEnv(() => ({
  shell: layoutMode.value === "shell" && !frameDef(packFrame.value),
  fullStage: shellStageMode.value === "full-shell",
  phone: toolsPhone.value,
  runtimeWindow: toolsRuntimeWindow,
  winW: toolsWinW.value,
}));

// A view newly put in the side panel is shown: a closed column opens for it, so "Move to side panel" never looks like
// the view vanished. Closing the column by hand stays closed for the view already in it.
let toolsItemSeen: string | undefined = sidePanelOf(layoutState.peek())?.id;
effect(() => {
  const id = sidePanelOf(layoutState.value)?.id;
  if (id && id !== toolsItemSeen && !toolsOpen.peek()) setToolsOpen(true);
  toolsItemSeen = id;
});

const MemoFrameLayer = memo(FrameLayer);
const MemoSheetSidebar = memo(function MemoSheetSidebar({ onPeekEnter, onPeekLeave, onPeekBlur }: { onPeekEnter: () => void; onPeekLeave: (e: MouseEvent, menuFocused?: boolean) => void; onPeekBlur: (e: FocusEvent) => void }) {
  return <Sidebar sheet onPeekEnter={onPeekEnter} onPeekLeave={onPeekLeave} onPeekBlur={onPeekBlur} />;
});
const OverlaySidebarHost = memo(function OverlaySidebarHost({ onPeekEnter, onPeekLeave, onPeekBlur }: { onPeekEnter: () => void; onPeekLeave: (e: MouseEvent, menuFocused?: boolean) => void; onPeekBlur: (e: FocusEvent) => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  // Direct signal-effect DOM toggle: 0 Preact renders, 0 VDOM diffs, 0 DOM mounts/unmounts per Cmd+S.
  useEffect(() => {
    let wasOpen = false;
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    let releaseHold: (() => void) | null = null;
    const clearHold = () => {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      if (releaseHold) { releaseHold(); releaseHold = null; }
    };
    const stop = effect(() => {
      const open = sidebarSheet.value;
      const host = hostRef.current;
      const scrim = scrimRef.current;
      if (host) {
        host.classList.toggle("open", open);
        host.inert = !open;
        if (open) host.removeAttribute("aria-hidden");
        else host.setAttribute("aria-hidden", "true");
      }
      if (scrim) {
        scrim.classList.toggle("open", open);
      }
      if (open) {
        wasOpen = true;
        clearHold();
      } else if (wasOpen) {
        wasOpen = false;
        if (!isReducedMotion()) {
          clearHold();
          releaseHold = occlude("sidebar-sheet");
          holdTimer = setTimeout(() => { holdTimer = null; if (releaseHold) { releaseHold(); releaseHold = null; } }, 220);
        }
      }
    });
    return () => { stop(); clearHold(); };
  }, []);
  const initialOpen = sidebarSheet.peek();
  return (
    <>
      <div ref={scrimRef} class={initialOpen ? "sb-scrim sb-scrim-clear open" : "sb-scrim sb-scrim-clear"} aria-hidden="true" onClick={() => { sidebarSheet.value = false; }} />
      <div ref={hostRef} class={initialOpen ? "sb-overlay-host open" : "sb-overlay-host"} aria-hidden={!initialOpen ? "true" : undefined} {...({ inert: !initialOpen } as object)}>
        <MemoSheetSidebar onPeekEnter={onPeekEnter} onPeekLeave={onPeekLeave} onPeekBlur={onPeekBlur} />
      </div>
    </>
  );
});
const StaticShellLayers = memo(function StaticShellLayers() {
  return (
    <>
      <MagnetOverlay />
      <RuntimeSwitcher />
      {/* The layout editor (frame/layoutEdit/): outside every region, so overrides never reach it. */}
      <LayoutEditHost />
      <HyperMap />
      <Glide />
      {/* Phone as a remote hand (labs): the person's own second cursor from their paired phone, above everything here. */}
      <RemoteHandMount />
      {/* Circle it (labs): the pen's trace and the prompt that says what Mini read; nothing acts before Do it. */}
      <CircleIt />
      {/* Pointer tail (labs): what is running, beside the pointer; hold it for Stop and Steer. */}
      <PointerTail />
      {/* First-run hints (flow ONB-22): the faster key, once, beside the control just used the slow way. */}
      <FirstHintMount />
      {/* After an update (UPD-06): the "What's new" note the restored-session strip offers. */}
      <WhatsNewMount />
      <Overlays />
    </>
  );
});

/** First run: the real shell, with the onboarding core page (shell-pages) where the panes go. The sidebar is the real
 *  one, in full and locked: it shows what setup has chosen (state/setupDraft.ts) and takes no input until the last screen has
 *  its apps in. Something opened there then, or from the command bar, is what the person wants: it ends setup. A bare band keeps
 *  what the window itself needs: dragging, the caption buttons Windows does not draw, and the escape hatch.
 *  Under Liquid Glass the page and the escape hatch are glass like the stage and the band's capsule they stand in for,
 *  so their text gets the same legibility floor (glassBridge.ts) instead of sitting on the bare wallpaper. */
export function Gate() {
  // Setup reads lab switches too (the one-sentence setup, the look picker), and when it is what Mini starts on,
  // Frame has never been on screen to follow them.
  useEffect(() => { wireLabs(); }, []);
  // Counted from the moment the sidebar can be used: joining an organisation on the way here brings a layout of its own.
  const isIn = setupIsIn.value;
  const before = useMemo(() => (isIn ? new Set(layout.peek().items.map((i) => i.id)) : null), [isIn]);
  const opened = !!before && layout.value.items.some((i) => !before.has(i.id));
  useEffect(() => { if (opened) { finishOnboarding(); focusFrontView(); } }, [opened]);
  return (
    <div class={`shell setup${desktop ? " desktop" : ""}${trafficRoom() ? " traffic" : ""}${frameless ? " frameless" : ""}`} data-tint={sidebarTint.value}
      style={{ "--sbw": `${sidebarWidth.value}px` }}>
      <Sidebar locked />
      {/* The locked sidebar takes no pointer, so this strip over its header drags the window in its place. */}
      <div class="setup-drag" aria-hidden="true" onMouseDown={windowDrag} />
      <header class="topband setup-band" aria-label="Window" onMouseDown={windowDrag}>
        <span class="grow" />
        <div class="tb-right" data-glass="" data-glass-id="band-right" data-glass-depth="1">
          <Button kind="ghost" size="sm" onClick={skipOnboarding}>Skip for now</Button>
        </div>
        <WindowCaption />
      </header>
      <main id="main" class="main setup-main" aria-label="Welcome to Mini" data-glass="" data-glass-id="stage" data-glass-tint="content">
        <CorePage pageId="onboarding" />
      </main>
      <Overlays />
    </div>
  );
}
export const hasOnboardingPage = () => !!resolvePage("onboarding").def;

import "./state/regionStart"; // first: what is written with no locale named follows where the person is
import { receiveGlance, receiveGlanceResult, receiveIslandShape } from "./state/glancePresenter";
import { handleNativePageFocus } from "./state/menusCore";
import { receiveLiveCardClosed } from "./state/floatClosed";
import { receiveFullScreen } from "./state/fullScreen";
import { receiveDesktopAccent } from "./state/desktopAccent";
import { receiveWindowKey } from "./state/windowKey";
import { render } from "preact";
import { installAssetRecovery } from "./state/assetRecovery";
installAssetRecovery(); // before any lazy import can fail: a gone chunk or a missing main stylesheet reloads onto the current build
import { markActed } from "@mini/kit";
import "./styles.css";
import "./sidebar.css";
import "./frame/quiet.css";
import "./frame/materials.css";
import "./frame/frames/frames.css";
import "./frame/frames/lamp/lamp.css";
import "./frame/frames/ruler/ruler.css";
import "./frame/frames/leaf/leaf.css";
import "./frame/frames/wall/wall.css";
import "./frame/frames/poster/poster.css";
import "./frame/frames/island/island.css";
import "./frame/frames/dial/dial.css";
import "./frame/frames/sheet/sheet.css";
import "./frame/frames/tint/tint.css";
import "./motion.css";
import "./frame/unfold.css";
import "./frame/fledge.css";
import "./frame/linux.css";
import { isLabKey, isRecentAct, isBrowserKey, isRunName, isShellKey } from "@mini/types/shellKeys";
import { installNewWindowLinks } from "@mini/types/newWindowLinks";
import { App, preloadWindow } from "./App";
import { windowModule } from "./windowModule";
import { previewPackId } from "./state/packPreview";
import { focusView, init, isAuxiliaryWindow, isRuntimeWindow, openView, receivePopParams, toast, viewsCameBack } from "./state/store";
import { receiveScreenShared } from "./state/glanceSafeStore";
import { isDesktop, parsePopBack, receiveWindowResult, receiveWindows } from "./state/popWindows";
import { receiveMagnet } from "./state/magnet";
import { receiveShortcutResult } from "./state/menubarKey";
import { receiveRuntimeAbsorb, receiveRuntimeSendAll, receiveRuntimeShowTab, receiveRuntimeSent } from "./state/runtimeBus";
import { desktopLogPost, installConsoleLog } from "./state/consoleLog";
import { installViewport } from "./frame/viewport";
import { installTooltips } from "./state/tooltipSetup";
import { startAutoLookWhenReady } from "./state/autoLookBoot";
import { startHostLinks } from "./state/hostLinksBoot";
import { afterFirstScreen } from "./state/firstScreen";
import { bringVoiceFramesAfterFirstScreen } from "./frame/voice/afterPage";
import { startLauncherLink } from "./state/launcherLink";
import { loadCommands, runCommandSoon, withCommands } from "./frame/commandsLoader";
import { receiveMenubarFiles } from "./state/pickedFiles";
import { receiveMenubarPicture, receiveMenubarPictures } from "./state/screenPicture";
import {
  receiveAppMenuCommand, receiveClipboardHistory, receiveGlanceDispatch, receiveGlanceWatch, receiveMenubarShown,
  receivePaletteDispatch, receivePaletteShown, receiveSystemAppFailed, receiveSystemAppIcons, receiveSystemApps, setPaletteDispatchHandler,
} from "./state/desktopBridge";

// `?preview=<packId>`: the page a Themes gallery iframe loads. It draws that pack's chrome over fixture data and boots nothing else:
// no command list, no desktop bridge, no host bootstrap (`init`), no request.
const root = document.getElementById("root")!;
const previewId = previewPackId(location.search);

function bootShell() {
  installNewWindowLinks(document);
  // The command list (frame/commands.ts) reaches most of the frame, so it is not part of the entry or the first frame
  // (frame/commandsLoader.ts): a main or runtime window fetches it once idle, and an auxiliary window (palette, menu bar
  // popover, notch island) only if it is ever asked to run a command. A call that arrives before the list has loaded runs
  // as soon as it has, in the order it came.
  setPaletteDispatchHandler((payload) => { withCommands((m) => { m.handlePaletteDispatch(payload); }); });

  // Commands the native window (menu bar, shortcuts) can run in the shell: mini-desktop evaluates
  // `window.__MINI_SHELL__.command(name)`. The list is frame/commands.ts (the palette uses it too).
  (window as unknown as {
    __MINI_SHELL__: {
      command(name: string): boolean;
      nativePageFocus(instance: string): void;
      shellKey(combo: unknown): boolean;
      recentTabs(act: unknown): boolean;
      shellRun(key: unknown): boolean;
      browserKey(key: unknown): boolean;
      windowResult(r: unknown): boolean;
      windows(l: unknown, meta?: unknown): boolean;
      popBack(v: unknown): boolean;
      popParams(p: unknown): boolean;
      magnet(m: unknown): boolean;
      runtimeAbsorb(m: unknown): boolean;
      runtimeSent(m: unknown): boolean;
      runtimeSendAll(m: unknown): boolean;
      runtimeShowTab(m: unknown): boolean;
      paletteShown(m: unknown): boolean;
      paletteDispatch(m: unknown): boolean;
      clipboardHistory(m: unknown): boolean;
      systemApps(m: unknown): boolean;
      systemAppIcons(m: unknown): boolean;
      systemAppFailed(m: unknown): boolean;
      menubarShown(m: unknown): boolean;
      menubarPictures(m: unknown): boolean;
      menubarPicture(m: unknown): boolean;
      menubarFiles(m: unknown): boolean;
      appMenuCommand(id: unknown): boolean;
      shortcutResult(m: unknown): boolean;
      glanceDispatch(m: unknown): boolean;
      glanceWatch(m: unknown): boolean;
      glance(m: unknown): boolean;
      glanceResult(m: unknown): boolean;
      islandShape(m: unknown): boolean;
      liveCardClosed(): boolean;
      fullScreen(on: unknown): boolean;
      windowKey(on: unknown): boolean;
      desktopAccent(hex: unknown): boolean;
      screenShared(on: unknown): boolean;
    };
  }).__MINI_SHELL__ = {
    // Before the command list has loaded: taken (true), and run once it has. The menu bar and its keys are a press in this window.
    command: (name) => { markActed(); return runCommandSoon(name); },
    nativePageFocus: (instance) => handleNativePageFocus(focusView, instance),
    // Windows and Linux have no native menu: a shell shortcut pressed while a native page has the keyboard comes here by name
    // (mini-desktop's page script, the same table as @mini/types/shellKeys). Only the window's code shows native pages, so
    // it has loaded by then and the import resolves at once; an auxiliary window never fetches it for this.
    shellKey(combo: unknown) {
      if (!windowModule.peek() || (!isShellKey(combo) && !isLabKey(combo))) return false;
      void import("./frame/Frame").then((m) => { m.runNativePageShellKey(combo); }, () => {});
      return true;
    },
    // Ctrl+Tab, Control coming up and Escape pressed in a native page, on every platform: a step of the Browser's recent-tabs list.
    recentTabs(act: unknown) {
      if (!windowModule.peek() || !isRecentAct(act)) return false;
      void import("./frame/recentTabsKeys").then((m) => { m.recentsStep(act); }, () => {});
      return true;
    },
    // A run key (a workspace jump, Make a stack, F11) pressed in a native page, by name, as an app frame's would arrive: a default one,
    // or one the person moved (frame/runKeys.ts `pageKeysOn`). What the name runs, if anything, is decided there.
    shellRun(key: unknown) {
      if (!windowModule.peek() || !isRunName(key)) return false;
      void import("./frame/runKeys").then((m) => { m.runPageRunKey(key); }, () => {});
      return true;
    },
    // One of the Browser's own keys (Find in page, a new tab, zoom) pressed in one of its pages, by name (Windows and Linux).
    browserKey(key: unknown) {
      if (!windowModule.peek() || !isBrowserKey(key)) return false;
      void import("./frame/pageBrowserKeys").then((m) => { m.runPageBrowserKey(key); }, () => {});
      return true;
    },
    // Windows (CONTRACT § 5): the desktop's answer to a `window.open` request, and a pop-out asking to move back here.
    windowResult: receiveWindowResult,
    windows: receiveWindows,
    popParams: receivePopParams,
    popBack(raw: unknown) {
      const v = parsePopBack(raw);
      if (!v) return false;
      const id = openView({ appId: v.appId, viewId: v.viewId, params: v.params });
      if (id) viewsCameBack([id]);
      return true;
    },
    // Runtimes (docs/design/magnetic-layout-and-runtimes.md § 2.5, § 2.7): views crossing windows, and the magnetic offer.
    magnet: receiveMagnet,
    runtimeAbsorb: receiveRuntimeAbsorb,
    runtimeSent: receiveRuntimeSent,
    runtimeSendAll: receiveRuntimeSendAll,
    runtimeShowTab: receiveRuntimeShowTab,
    // Global floating palette, menu bar popover, and native App Menu sync.
    paletteShown: receivePaletteShown,
    paletteDispatch: receivePaletteDispatch,
    clipboardHistory: receiveClipboardHistory,
    systemApps: receiveSystemApps,
    systemAppIcons: receiveSystemAppIcons,
    systemAppFailed: (m) => receiveSystemAppFailed(m, (text) => toast(text)),
    menubarShown: receiveMenubarShown,
    // A picture of the screen for its box (state/screenPicture.ts): what this computer can take, and the one that was asked for.
    menubarPictures: receiveMenubarPictures,
    menubarPicture: receiveMenubarPicture,
    // Files the person picked for the same box (state/pickedFiles.ts).
    menubarFiles: receiveMenubarFiles,
    appMenuCommand: receiveAppMenuCommand,
    // The desktop's answer to a system-wide key asked for by name (state/menubarKey.ts; the voice island adds its own).
    shortcutResult: receiveShortcutResult,
    // The glance relay (state/glanceBoot.ts): a press in the menu bar popover or the notch island, and whether one is open.
    glanceDispatch: receiveGlanceDispatch,
    glanceWatch: receiveGlanceWatch,
    // The presenter's side (state/glancePresenter.ts): the model to draw, and the answer to a press.
    glance: receiveGlance,
    glanceResult: receiveGlanceResult,
    islandShape: receiveIslandShape,
    liveCardClosed: receiveLiveCardClosed,
    // The window entered or left full screen (state/fullScreen.ts): the room kept for macOS's window buttons follows.
    fullScreen: receiveFullScreen,
    // The window became or resigned key (state/windowKey.ts): the chrome and the sidebar selection dim while it is not.
    windowKey: receiveWindowKey,
    // Linux: the desktop's accent colour, which System stands for (state/desktopAccent.ts).
    desktopAccent: receiveDesktopAccent,
    // Glance-safe (Labs, state/glanceSafeStore.ts): the screen is being shared. A slot for the desktop; none sends it yet.
    screenShared: receiveScreenShared,
  };

  // The shell's own console warnings and errors reach the desktop's log file (docs/dev/LOGS.md).
  const logPost = desktopLogPost();
  if (logPost) installConsoleLog(logPost);

  // The on-screen keyboard's inset and the visible height (--kb, --vvh) for the kit's overlays, before the first paint.
  installViewport();
  // The kit's tooltip instead of the OS title for icon-only controls; over a native page in the desktop window, the OS title (state/tooltipSetup.ts).
  installTooltips(isDesktop());

  // The Look's Auto rules (docs/design/quick-style/DESIGN.md): main window only, once the core settings are read.
  startAutoLookWhenReady();

  // A `mini://` link clicked outside Mini (state/hostLinks.ts): desktop main window only, once loaded and unlocked.
  if (isDesktop()) startHostLinks();

  // Voice and the Island, first in the queue: each job waits for a quiet moment of its own, and a person can miss these two.
  if (!isAuxiliaryWindow) bringVoiceFramesAfterFirstScreen();
  // Look again (Labs): another window's word that browsing data was deleted reaches this window's Browser frames
  // (state/historyCleared.ts). Its own chunk, once the window is quiet; it acts only while Look again is on.
  afterFirstScreen(() => import("./state/historyCleared").then((m) => { m.startClearedRelay(); }, () => {}));
  // What it can touch (Labs): another window's word that an app's access changed reaches this window's views of that app
  // (frame/touchToldWindows.ts). Its own chunk, once the window is quiet; it tells only while the switch is on.
  afterFirstScreen(() => import("./frame/touchToldWindows").then((m) => { m.startToldRelay(); }, () => {}));

  // This window's own code (the frame for a main or runtime window, one small chunk for an auxiliary one) and the host
  // bootstrap both start now, before Preact mounts <App />: the downloads and the HTTP calls overlap the first render.
  preloadWindow();
  if (!isAuxiliaryWindow) {
    afterFirstScreen(() => loadCommands().catch(() => {})); // a failure is reported when a command is asked for
    // The palette (Mod+K, frame/FrameOverlays.tsx): the same module, so the same chunk, so the first press does not wait on
    // the network. A press before this has finished waits on the same request; a failure shows when the palette is opened.
    afterFirstScreen(() => import("./frame/Palette").catch(() => {}));
    // The floating launcher asks this window what waits on the person and what can be taken back.
    if (!isRuntimeWindow) afterFirstScreen(() => { startLauncherLink(() => import("./frame/palette/linkAnswers")); });
    if (isRuntimeWindow) void import("./frame/PopWindow").catch(() => {}); // the runtime window's panes, one hop sooner
    // A tab this window holds, pressed in another window's sidebar.
    afterFirstScreen(() => import("./frame/sidebar/tabFromWindow").then((m) => { m.startTabFromWindow(); }, () => {}));
    // Kin (Labs): another window's ask to bring one of this window's tabs to the front (frame/sidebar/kinShowTab.ts). Its own
    // chunk, once the window is quiet; it reads nothing until asked, and acts only while Kin is on here.
    afterFirstScreen(() => import("./frame/sidebar/kinShowTab").then((m) => { m.startShowTab(); }, () => {}));
    // Saved views of Activity the person asked to be told about: one listener, in one window, and only while there is one.
    if (!isRuntimeWindow) afterFirstScreen(() => import("./state/activityTell").then((m) => { m.startActivityTell(); }, () => {}));
    // Unfold (Labs): keeps index.html's opening player in step with the switch, and plays it once when the switch is turned
    // on (state/unfold.ts). Main windows only; a runtime window opens without it.
    if (!isRuntimeWindow) afterFirstScreen(() => import("./state/unfold").then((m) => { m.startUnfold(); }, () => {}));
    // The theme pack and the named layouts, for a backup: the main window leaves a copy with the host (state/deviceLook.ts).
    if (!isRuntimeWindow) afterFirstScreen(() => import("./state/deviceLook").then((m) => { m.startDeviceLook(); }, () => {}));
    // Screen pictures on Windows (Labs): the desktop offers them to the menu bar window only while the switch is on
    // (state/screenPictureLab.ts). The desktop's main window only.
    if (!isRuntimeWindow && isDesktop()) afterFirstScreen(() => import("./state/screenPictureLab").then((m) => { m.startScreenPictureLab(); }, () => {}));
    // Fledge (Labs): Back to Mini from an app that has its own window lands the view here (host event `fledge.back`,
    // state/fledge.ts). The desktop's main window only; the host sends it only while the lab is on.
    if (!isRuntimeWindow && isDesktop()) afterFirstScreen(() => import("./state/fledge").then((m) => { m.startFledge(); }, () => {}));
  }
  void init();

  render(<App />, root);
  keepBootShellUntilUp(root);
}

/**
 * index.html puts a stand-in for the shell's page (`#boot-shell`) on screen so the first frame has the pack's colours and stage.
 * The "Connecting to Mini…" panel would otherwise cover it for the moments the host takes to answer, in the pack's flat ground
 * and not in the shell's; so the stand-in stays, over that panel, until the real shell is mounted. It goes at once for the
 * panel that says the host cannot be reached (that one must be readable), and after 3 s at the latest.
 */
function keepBootShellUntilUp(host: HTMLElement) {
  const stand = document.getElementById("boot-shell");
  if (!stand) return;
  let timer = 0;
  const done = () => { clearTimeout(timer); observer.disconnect(); stand.remove(); };
  const check = () => { if (host.querySelector(".shell, .boot[role=\"alert\"]")) done(); };
  const observer = new MutationObserver(check);
  observer.observe(host, { childList: true, subtree: true });
  timer = window.setTimeout(done, 3000);
  check();
}

// The preview draws the frames' chrome, so its module reaches the frame: a chunk of its own, never part of a window's entry.
if (previewId) void import("./preview/PackPreview").then((m) => { m.mountPreview(previewId, root); document.getElementById("boot-shell")?.remove(); });
else bootShell();

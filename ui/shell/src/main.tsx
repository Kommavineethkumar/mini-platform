import { receiveGlance, receiveGlanceResult, receiveIslandShape } from "./state/glancePresenter";
import { render } from "preact";
import "@mini/kit";
import "./styles.css";
import "./sidebar.css";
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
import { App } from "./App";
import { mountPreview } from "./preview/PackPreview";
import { previewPackId } from "./state/packPreview";
import { handlePaletteDispatch, runCommand } from "./frame/commands";
import { focusView, openView, receivePopParams } from "./state/store";
import { parsePopBack, receiveWindowResult, receiveWindows } from "./state/popWindows";
import { receiveMagnet } from "./state/magnet";
import { receiveRuntimeAbsorb, receiveRuntimeSendAll, receiveRuntimeSent } from "./state/runtimeBus";
import { desktopLogPost, installConsoleLog } from "./state/consoleLog";
import { installViewport } from "./frame/viewport";
import { startAutoLookWhenReady } from "./state/autoLookBoot";
import {
  receiveAppMenuCommand, receiveClipboardHistory, receiveGlanceDispatch, receiveGlanceWatch, receiveMenubarShown,
  receivePaletteDispatch, receivePaletteShown, receiveSystemApps, setPaletteDispatchHandler,
} from "./state/desktopBridge";

// `?preview=<packId>`: the page a Themes gallery iframe loads. It draws that pack's chrome over fixture data and boots nothing else.
const root = document.getElementById("root")!;
const previewId = previewPackId(location.search);

function bootShell() {
  setPaletteDispatchHandler(handlePaletteDispatch);

  // Commands the native window (menu bar, shortcuts) can run in the shell: mini-desktop evaluates
  // `window.__MINI_SHELL__.command(name)`. The list is frame/commands.ts (the palette uses it too).
  (window as unknown as {
    __MINI_SHELL__: {
      command(name: string): boolean;
      nativePageFocus(instance: string): void;
      windowResult(r: unknown): boolean;
      windows(l: unknown, meta?: unknown): boolean;
      popBack(v: unknown): boolean;
      popParams(p: unknown): boolean;
      magnet(m: unknown): boolean;
      runtimeAbsorb(m: unknown): boolean;
      runtimeSent(m: unknown): boolean;
      runtimeSendAll(m: unknown): boolean;
      paletteShown(m: unknown): boolean;
      paletteDispatch(m: unknown): boolean;
      clipboardHistory(m: unknown): boolean;
      systemApps(m: unknown): boolean;
      menubarShown(m: unknown): boolean;
      appMenuCommand(id: unknown): boolean;
      glanceDispatch(m: unknown): boolean;
      glanceWatch(m: unknown): boolean;
      glance(m: unknown): boolean;
      glanceResult(m: unknown): boolean;
      islandShape(m: unknown): boolean;
    };
  }).__MINI_SHELL__ = {
    command: runCommand,
    nativePageFocus: focusView,
    // Windows (CONTRACT § 5): the desktop's answer to a `window.open` request, and a pop-out asking to move back here.
    windowResult: receiveWindowResult,
    windows: receiveWindows,
    popParams: receivePopParams,
    popBack(raw: unknown) {
      const v = parsePopBack(raw);
      if (!v) return false;
      openView({ appId: v.appId, viewId: v.viewId, params: v.params });
      return true;
    },
    // Runtimes (docs/design/magnetic-layout-and-runtimes.md § 2.5, § 2.7): views crossing windows, and the magnetic offer.
    magnet: receiveMagnet,
    runtimeAbsorb: receiveRuntimeAbsorb,
    runtimeSent: receiveRuntimeSent,
    runtimeSendAll: receiveRuntimeSendAll,
    // Global floating palette, menu bar popover, and native App Menu sync.
    paletteShown: receivePaletteShown,
    paletteDispatch: receivePaletteDispatch,
    clipboardHistory: receiveClipboardHistory,
    systemApps: receiveSystemApps,
    menubarShown: receiveMenubarShown,
    appMenuCommand: receiveAppMenuCommand,
    // The glance relay (state/glanceBoot.ts): a press in the menu bar popover or the notch island, and whether one is open.
    glanceDispatch: receiveGlanceDispatch,
    glanceWatch: receiveGlanceWatch,
    // The presenter's side (state/glancePresenter.ts): the model to draw, and the answer to a press.
    glance: receiveGlance,
    glanceResult: receiveGlanceResult,
    islandShape: receiveIslandShape,
  };

  // The shell's own console warnings and errors reach the desktop's log file (docs/dev/LOGS.md).
  const logPost = desktopLogPost();
  if (logPost) installConsoleLog(logPost);

  // The on-screen keyboard's inset and the visible height (--kb, --vvh) for the kit's overlays, before the first paint.
  installViewport();

  // The Look's Auto rules (docs/design/quick-style/DESIGN.md): main window only, once the core settings are read.
  startAutoLookWhenReady();

  render(<App />, root);
}

if (previewId) mountPreview(previewId, root);
else bootShell();

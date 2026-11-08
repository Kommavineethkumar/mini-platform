import { render } from "preact";
import "@mini/kit";
import "./styles.css";
import "./sidebar.css";
import { App } from "./App";
import { runCommand } from "./frame/commands";
import { openView } from "./state/store";
import { parsePopBack, receiveWindowResult, receiveWindows } from "./state/popWindows";
import { desktopLogPost, installConsoleLog } from "./state/consoleLog";

// Commands the native window (menu bar, shortcuts) can run in the shell: mini-desktop evaluates
// `window.__MINI_SHELL__.command(name)`. The list is frame/commands.ts (the palette uses it too).
(window as unknown as { __MINI_SHELL__: { command(name: string): boolean; windowResult(r: unknown): boolean; windows(l: unknown): boolean; popBack(v: unknown): boolean } }).__MINI_SHELL__ = {
  command: runCommand,
  // Windows (CONTRACT § 5): the desktop's answer to a `window.open` request, and a pop-out asking to move back here.
  windowResult: receiveWindowResult,
  windows: receiveWindows,
  popBack(raw: unknown) {
    const v = parsePopBack(raw);
    if (!v) return false;
    openView({ appId: v.appId, viewId: v.viewId, params: v.params });
    return true;
  },
};

// The shell's own console warnings and errors reach the desktop's log file (docs/dev/LOGS.md).
const logPost = desktopLogPost();
if (logPost) installConsoleLog(logPost);

render(<App />, document.getElementById("root")!);

import { render } from "preact";
import "@mini/kit";
import "./styles.css";
import "./sidebar.css";
import { App } from "./App";
import { toggleSidebar } from "./frame/TopBand";
import { openView, paletteOpen, toggleAgentPanel } from "./state/store";
import { parsePopBack, receiveWindowResult, receiveWindows } from "./state/popWindows";

// Commands the native window (menu bar, shortcuts) can run in the shell: mini-desktop evaluates
// `window.__MINI_SHELL__.command(name)`.
const COMMANDS: Record<string, () => void> = {
  toggleSidebar,
  toggleAgent: toggleAgentPanel,
  openPalette: () => { paletteOpen.value = true; },
};
(window as unknown as { __MINI_SHELL__: { command(name: string): boolean; windowResult(r: unknown): boolean; windows(l: unknown): boolean; popBack(v: unknown): boolean } }).__MINI_SHELL__ = {
  command(name: string) {
    const run = COMMANDS[name];
    if (run) run();
    return Boolean(run);
  },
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

render(<App />, document.getElementById("root")!);

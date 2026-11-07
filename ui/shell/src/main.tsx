import { render } from "preact";
import "@mini/kit";
import "./styles.css";
import "./sidebar.css";
import { App } from "./App";
import { toggleSidebar } from "./frame/TopBand";
import { paletteOpen, toggleAgentPanel } from "./state/store";

// Commands the native window (menu bar, shortcuts) can run in the shell: mini-desktop evaluates
// `window.__MINI_SHELL__.command(name)`.
const COMMANDS: Record<string, () => void> = {
  toggleSidebar,
  toggleAgent: toggleAgentPanel,
  openPalette: () => { paletteOpen.value = true; },
};
(window as unknown as { __MINI_SHELL__: { command(name: string): boolean } }).__MINI_SHELL__ = {
  command(name: string) {
    const run = COMMANDS[name];
    if (run) run();
    return Boolean(run);
  },
};

render(<App />, document.getElementById("root")!);

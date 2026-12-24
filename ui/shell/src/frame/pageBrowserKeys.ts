// The Browser's own keys (Find in page, the address field, tabs, reload, zoom) pressed while one of its web pages has the keyboard,
// on Windows and Linux: the desktop's page script names the key and it arrives here (`window.__MINI_SHELL__.browserKey`, main.tsx).
// In the shell's own document the same keys are read by browserKeys.ts, and inside the Browser's frame by the Browser.
import * as MINI from "@mini/types/appIds";
import { isBrowserKey, type BrowserKey } from "@mini/types/shellKeys";
import { launcherOpen } from "../state/launcher";
import { phase as layoutEditPhase } from "../state/layoutEdit";
import { postDesktop } from "../state/occlusion";
import { desktopWindowId } from "../state/popWindows";
import { recordingChord } from "../state/shortcuts";
import { focused, paletteOpen, windowMode } from "../state/store";
import { notifyView } from "./appCommand";
import { focusFrontView } from "./focusReturn";
import { pageKeyed } from "./pageBack";

/** The page keeps the keyboard: nothing opens that is typed in, and the page stays where it is. */
const STAYS: ReadonlySet<BrowserKey> = new Set(["reload", "back", "forward", "zoomIn", "zoomOut", "zoomReset", "bookmark", "savePdf", "readLater", "pinTab", "copyMarkdownLink", "inspect", "inspectPick"]);
/** Another page comes to the front: it gets the keyboard, as in other browsers, so the arrows and Space scroll it. */
const SWAPS = (key: BrowserKey): boolean => /^tab[1-9]$/.test(key) || key === "prevTab" || key === "nextTab" || key === "closeTab" || key === "reopenClosedTab";
/** By then the page that came to the front is on screen. One that is not yet leaves the keyboard with the Browser, whose keys work too. */
export const SWAP_MS = 250;
let swap: ReturnType<typeof setTimeout> | undefined;

/** Run a Browser key a native page reported. False when it is none, or something else has the keys now. */
export function runPageBrowserKey(key: unknown): boolean {
  if (!isBrowserKey(key) || recordingChord.peek() || paletteOpen.peek() || launcherOpen.peek() || layoutEditPhase.peek() !== "off") return false;
  const view = focused.peek();
  if (view?.appId !== MINI.browser) return false;
  clearTimeout(swap);
  pageKeyed();
  if (!STAYS.has(key)) {
    // A page that is hidden or behind a field that opened must not keep the keyboard: this window's shell takes it, and the Browser's frame in it.
    const win = windowMode.kind === "main" ? "main" : desktopWindowId();
    if (win) postDesktop({ type: "runtime.focus", windowId: win });
    focusFrontView();
  }
  void notifyView(view.id, `browser.${key}`);
  if (SWAPS(key)) swap = setTimeout(() => { if (focused.peek()?.id === view.id) postDesktop({ type: "window", op: "pageKeyboard", instance: view.id }); }, SWAP_MS);
  return true;
}

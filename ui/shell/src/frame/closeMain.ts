// A window's own Close (flow SHL-32): ⇧⌘W, Close window in the palette and the sidebar menu, the Windows caption's Close, and the
// window's native close button while an app in it holds changes that are not saved. The ask before a close that quits Mini with work
// running is loaded on the press (frame/closeWindow.ts); if it cannot load, the window closes as before. What is not saved is asked
// about without loading anything: Mini not answering is the usual reason that it is not saved.
import { askUnsaved, windowMode } from "../state/store";
import { closeThisWindow, isDesktop } from "../state/popWindows";

export function closeMainWindow(): void {
  if (windowMode.kind !== "main") { if (!askUnsaved("window", closeThisWindow)) closeThisWindow(); return; }
  void import("./closeWindow").then((m) => m.closeWindowOrAsk()).catch(() => { if (!isDesktop() || !askUnsaved("window", closeThisWindow)) closeThisWindow(); });
}

// The main window's own Close (flow SHL-32): ⇧⌘W, Close window in the palette and the sidebar menu, and the Windows caption's
// Close. The ask before a close that quits Mini with work running is loaded on the press (frame/closeWindow.ts); if it
// cannot load, the window closes as before.
import { closeThisWindow } from "../state/popWindows";

export function closeMainWindow(): void {
  void import("./closeWindow").then((m) => m.closeWindowOrAsk()).catch(() => closeThisWindow());
}

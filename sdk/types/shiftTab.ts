// WebKitGTK (Mini's window on Linux) names Shift+Tab "Unidentified" (sometimes "ISO_Left_Tab", the X keyboard's own name for it)
// instead of "Tab", with `code` "Tab" and `keyCode` 9. Every `e.key === "Tab"` then misses it: Shift+Tab walked out of dialogs,
// left menus open, and Ctrl+Shift+Tab did nothing. One listener per window, in the capture phase and before any other, gives
// the event the name every other engine gives it. The shell and the apps get it from the kit (`@mini/kit`), an app without the
// kit from the SDK (`createMini`); whichever comes first installs it, and the other does nothing.

/** Set on a window that already has the listener. */
const MARK = "__miniShiftTab";

/** True for a Shift+Tab this engine did not name. Never a real Tab, another key, or a key an input method is using. */
export function isUnnamedTab(e: Pick<KeyboardEvent, "key" | "code" | "shiftKey" | "isComposing" | "keyCode">): boolean {
  if (e.isComposing || e.keyCode === 229) return false;
  return e.key === "ISO_Left_Tab" || (e.key === "Unidentified" && e.code === "Tab");
}

/** Name Shift+Tab "Tab" on `win`, for keydown and keyup. Safe to call again; does nothing where there is no window. */
export function nameShiftTab(win: Window | undefined = typeof window === "undefined" ? undefined : window): void {
  if (!win || typeof win.addEventListener !== "function") return;
  const seen = win as unknown as Record<string, unknown>;
  if (seen[MARK]) return;
  seen[MARK] = true;
  const name = (e: KeyboardEvent) => {
    if (isUnnamedTab(e)) Object.defineProperty(e, "key", { configurable: true, value: "Tab" });
  };
  win.addEventListener("keydown", name, true);
  win.addEventListener("keyup", name, true);
}

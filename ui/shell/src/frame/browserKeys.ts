// The Browser's keys while a Browser view has focus in the shell's document (Frame.tsx sends the command to the view). Pure, so the
// chords are tested without the frame.

/** The Browser command a key press means, or null. `mod` is ⌘ on a Mac and Ctrl elsewhere. */
export function browserShortcutCommand(e: KeyboardEvent, mod: boolean): string | null {
  if (e.isComposing || e.keyCode === 229 || (e.ctrlKey && e.metaKey)) return null;
  // Control+Tab is the recent-tabs list, not a step in strip order: frame/recentTabsKeys.ts sends it, with Control coming up.
  // Ctrl+PageUp/PageDown is the standard tab chord on Windows and Linux; like Ctrl+Tab it works on every platform.
  if ((e.key === "PageUp" || e.key === "PageDown") && e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) return e.key === "PageUp" ? "browser.prevTab" : "browser.nextTab";
  if (e.key === "F12") return "browser.inspect";
  if (!mod) return null;
  const code = e.code || `Key${e.key.toUpperCase()}`;
  if (code === "KeyI" && ((e.metaKey && (e.altKey || e.shiftKey)) || (e.ctrlKey && e.shiftKey))) return "browser.inspect";
  // Inspect Element is ⇧⌘C; with Option as well (⌥⇧⌘C, Ctrl+Alt+Shift+C) the chord copies the page link as Markdown, by the physical key
  // (Option changes what C types on a Mac). Not where Ctrl+Alt is AltGr, which types a letter on many keyboards.
  if (code === "KeyC" && e.shiftKey && !e.altKey) return "browser.inspectPick";
  if (code === "KeyC" && e.shiftKey && e.altKey && !e.getModifierState?.("AltGraph")) return "browser.copyMarkdownLink";
  // Send to… (⌥⇧⌘S, Ctrl+Alt+Shift+S): the page to an app the person picks, by the physical key for the same reasons.
  if (code === "KeyS" && e.shiftKey && e.altKey && !e.getModifierState?.("AltGraph")) return "browser.sendPage";
  // The words selected on the page, kept in a note (⌥⇧⌘N, Ctrl+Alt+Shift+N), by the physical key for the same reasons.
  if (code === "KeyN" && e.shiftKey && e.altKey && !e.getModifierState?.("AltGraph")) return "browser.keepPassage";
  // New tab in this group (⌥⌘T): the Mac only. Ctrl+Alt+T is the Linux terminal and AltGr+T on Windows layouts, so it has no key there.
  if (code === "KeyT" && e.altKey && !e.shiftKey && e.metaKey && !e.ctrlKey) return "browser.newTabInGroup";
  // Agent storage (⌥⌘K, Ctrl+Alt+K): by the physical key, as Option changes what K types on a Mac. Not where Ctrl+Alt is AltGr, which
  // types a letter on many keyboards. Checked before the Alt guard below, which keeps every other Alt chord for the page.
  if (code === "KeyK" && e.altKey && !e.shiftKey && !e.getModifierState?.("AltGraph")) return "browser.agentStorage";
  // Find in all tabs (⌥⌘F, Ctrl+Alt+F), by the physical key for the same reasons. ⌘F stays Find in page, and ⇧⌘F is the shell's.
  if (code === "KeyF" && e.altKey && !e.shiftKey && !e.getModifierState?.("AltGraph")) return "browser.findInTabs";
  // Reopen the closed window (⌥⇧⌘T, Ctrl+Alt+Shift+T): by the physical key too, for the same reasons. ⇧⌘T stays Reopen Closed Tab.
  if (code === "KeyT" && e.altKey && e.shiftKey && !e.getModifierState?.("AltGraph")) return "browser.reopenWindow";
  // AltGr types a character on many keyboards (Windows reports it as Ctrl+Alt, Linux as Alt): never a Browser chord.
  if (e.getModifierState?.("AltGraph")) return null;
  const k = e.key.toLowerCase();
  // Reader (BRW-07): ⇧⌘R, as in other browsers; ⌥⌘R, its older key, still works where the page does not have the keyboard.
  // The physical key only on non-Latin layouts (Option types ® on a Mac, which is not a-z), so on Dvorak and Colemak ⇧⌘P (the R key) stays Pin.
  if ((k === "r" || (!/^[a-z]$/.test(k) && code === "KeyR")) && (e.shiftKey || e.altKey)) return "browser.reader";
  if (e.altKey) return null;
  // Keep ⌘H for Hide and Ctrl+Y for Redo. Use the physical key only on non-Latin layouts.
  if (!e.repeat) {
    if (k === "j" && (e.metaKey ? e.shiftKey : !e.shiftKey)) return "browser.downloads";
    const historyKey = e.metaKey ? "y" : "h";
    if (!e.shiftKey && (k === historyKey || (!/^[a-z]$/.test(k) && code === `Key${historyKey.toUpperCase()}`))) return "browser.history";
  }
  // Mac only: Ctrl+Shift+[ / ] steps workspaces in the shell (Frame.tsx), so it is never a Browser chord.
  if (e.metaKey && e.shiftKey && (e.code === "BracketLeft" || e.code === "BracketRight")) {
    return e.code === "BracketLeft" ? "browser.prevTab" : "browser.nextTab";
  }
  if (k === "t" && e.shiftKey) return "browser.reopenClosedTab";
  if (k === "t") return "browser.newTab";
  if (k === "n" && e.shiftKey) return "browser.newPrivateTab";
  // Pin or unpin the tab (⇧⌘P). The physical key only on non-Latin layouts, so Dvorak's ⇧⌘L (its P key) stays the Look panel's.
  if (e.shiftKey && (k === "p" || (!/^[a-z]$/.test(k) && code === "KeyP"))) return "browser.pinTab";
  // Read page later (⇧⌘B), by the same rule. ⌘B alone stays the page's.
  if (e.shiftKey && (k === "b" || (!/^[a-z]$/.test(k) && code === "KeyB"))) return "browser.readLater";
  if (k === "l" && !e.shiftKey) return "browser.focusAddress";
  if (k === "f" && !e.shiftKey) return "browser.find";
  if (k === "r") return "browser.reload";
  if (k === "d" && !e.shiftKey) return "browser.bookmark";
  if (e.key === "[") return "browser.back";
  if (e.key === "]") return "browser.forward";
  if (e.key === "=" || e.key === "+") return "browser.zoomIn";
  if (e.key === "-") return "browser.zoomOut";
  if (e.key === "0") return "browser.zoomReset";
  return null;
}

/** Commands that must be sent once while a key is held: the frame still consumes the repeats. */
export const browserKeyOnce = (cmd: string): boolean => cmd === "browser.newPrivateTab" || cmd === "browser.reopenClosedTab" || cmd === "browser.reopenWindow" || cmd === "browser.pinTab" || cmd === "browser.copyMarkdownLink" || cmd === "browser.sendPage" || cmd === "browser.keepPassage" || cmd === "browser.newTabInGroup" || cmd === "browser.findInTabs" || cmd === "browser.readLater";

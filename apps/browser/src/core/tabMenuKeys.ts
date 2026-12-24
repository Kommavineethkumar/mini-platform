// The keys the Browser already runs for the tab in front (ui/Main.tsx and engines/input.ts), written beside the matching rows of
// its tab menu. Only the tab in front has them: they act on that tab, so a hint on another tab's menu would promise the wrong one.

/** Read page later: saves the page in front (../readLater.ts). */
export const SAVE_LATER_KEY = "Mod+Shift+B";
/** Send to…: the page in front, to an app the person picks. Beside ⌥⇧⌘C (its link as Markdown), as ⇧⌘S is another key of Mini's elsewhere. */
export const SEND_PAGE_KEY = "Mod+Alt+Shift+S";
/** The words selected on the page, to the note they are collected in; with no such note yet, to Notes' sheet. N as in note. */
export const KEEP_PASSAGE_KEY = "Mod+Alt+Shift+N";

/** The chord (as `formatShortcut` reads it) for a tab-menu action, or undefined when that row has no key. */
export function tabMenuKey(actionId: string, apple: boolean): string | undefined {
  switch (actionId) {
    case "close": return "Mod+W";
    case "pin":
    case "unpin": return "Mod+Shift+P";
    case "copyMarkdownLink": return "Mod+Alt+Shift+C";
    case "inspect": return apple ? "Mod+Alt+I" : "Mod+Shift+I";
    case "readLater": return SAVE_LATER_KEY;
    case "home": return "Mod+Enter";
    default: return undefined;
  }
}

// The editing keys people's hands know from other editors, in the words the Editor's own list uses. The keys themselves are
// CodeMirror's or editKeys.ts's; test/keys.test.ts presses every one of them. No imports.

/** `mac`: where a Mac has another key for it. */
export interface KeyRow { does: string; keys: string; mac?: string }
type Groups = readonly (readonly [group: string, rows: readonly KeyRow[]])[];
export const EDIT_KEYS: Groups = [
  ["Lines", [
    { does: "Move the line up or down", keys: "Alt+Up Alt+Down" },
    { does: "Copy the line up or down", keys: "Shift+Alt+Up Shift+Alt+Down" },
    { does: "Delete the line", keys: "Mod+Shift+K" },
    { does: "Start a new line below", keys: "Mod+Enter" },
    { does: "Turn the line into a comment, or back", keys: "Mod+/" },
    { does: "Move the line in or out", keys: "Tab Shift+Tab" },
  ]],
  ["Several places at once", [
    { does: "Select the next one like it", keys: "Mod+D" },
    { does: "Select every one like it", keys: "Mod+F2" },
    { does: "Also type in the line above or below", keys: "Mod+Alt+Up Mod+Alt+Down" },
    { does: "Back to one place", keys: "Esc" },
  ]],
  ["Getting around", [
    { does: "Find", keys: "Mod+F" },
    { does: "Find in files", keys: "Mod+Shift+F" },
    { does: "Open a file", keys: "Mod+P" },
    { does: "Go to line", keys: "Mod+G" },
    { does: "Next merge conflict or error, or the one before", keys: "F8 Shift+F8" },
    { does: "Next place from a pasted error, or the one before", keys: "Alt+F8 Shift+Alt+F8" },
    { does: "Back to where you were, or forward again", keys: "Alt+Left Alt+Right", mac: "Ctrl+- Ctrl+Shift+-" },
    { does: "Go to the matching bracket", keys: "Mod+Shift+\\" },
    { does: "Fold or show the lines inside", keys: "Ctrl+Shift+[ Ctrl+Shift+]", mac: "Mod+Alt+[ Mod+Alt+]" },
    { does: "Tab leaves the code, or indents again", keys: "Ctrl+M", mac: "Shift+Alt+M" },
  ]],
  ["The file", [
    { does: "Save", keys: "Mod+S" },
    { does: "Undo", keys: "Mod+Z" },
    { does: "Redo", keys: "Mod+Y", mac: "Mod+Shift+Z" },
  ]],
];

/** What is switched on in Labs, and so has its keys in the list. */
export interface KeysOn { run?: boolean; commit?: boolean; /** Only the review: with Changes on too, its own key opens the same. */ review?: boolean }
/** After what one is used for first. The keys of Changes work while it is open. */
export const labKeys = (on: KeysOn): Groups => [
  ...(on.run ? [["Running", [
    { does: "Run a command of this project, or this file's tests", keys: "Shift+F9" },
    { does: "Run the last one again", keys: "F9" },
  ]] as const] : []),
  ...(on.commit ? [["Changes", [
    { does: "Open or close Changes", keys: "Shift+Alt+C" },
    { does: "Next file, or the one before", keys: "Alt+Down Alt+Up" },
    { does: "Tick or untick the file in the list", keys: "Space" },
    { does: "Commit what is ticked", keys: "Mod+Enter" },
  ]] as const] : on.review ? [["Changes", [{ does: "See what changed", keys: "Shift+Alt+G" }]] as const] : []),
];

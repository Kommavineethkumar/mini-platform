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
    { does: "Next open file, or the one before", keys: "Ctrl+PageDown Ctrl+PageUp" },
    { does: "Move the open file along the row", keys: "Ctrl+Shift+PageDown Ctrl+Shift+PageUp" },
    { does: "Next merge conflict or error, or the one before", keys: "F8 Shift+F8" },
    { does: "Next place from a pasted error, or the one before", keys: "Alt+F8 Shift+Alt+F8" },
    { does: "Back to where you were, or forward again", keys: "Alt+Left Alt+Right", mac: "Ctrl+- Ctrl+Shift+-" },
    { does: "Bookmark the line, or take the bookmark off", keys: "Shift+Alt+B" },
    { does: "Next bookmark, or the one before", keys: "Alt+F2 Shift+Alt+F2" },
    { does: "All bookmarks", keys: "Shift+F2" },
    { does: "Focus reading: only the part you are in", keys: "Shift+Alt+R" },
    { does: "Pick another colour for the one at the cursor", keys: "Shift+Alt+P" },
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
/** Only in a Markdown file (writing/field.ts takes them). */
export const MARKDOWN_KEYS: readonly KeyRow[] = [
  { does: "Heading 1 to 4, or plain text", keys: "Mod+Alt+1 Mod+Alt+2 Mod+Alt+3 Mod+Alt+4 Mod+Alt+0" },
  { does: "List, numbered list or tasks", keys: "Mod+Shift+8 Mod+Shift+7 Mod+Shift+9" },
  { does: "Tick a task, or untick it", keys: "Shift+Alt+X" },
  { does: "Quote", keys: "Shift+Alt+Q" },
  { does: "Code block", keys: "Shift+Alt+K" },
  { does: "Bold or italic", keys: "Mod+B Mod+I" },
  { does: "Link to a file by its name", keys: "Shift+Alt+L" },
  { does: "Item in a list further in or out; next cell of a table, or the one before", keys: "Tab Shift+Tab" },
  { does: "Next item, or the cell below", keys: "Enter" },
  { does: "Move the item or the row up or down", keys: "Alt+Up Alt+Down" },
  { does: "Go to the formatting bar", keys: "Alt+F10" },
];

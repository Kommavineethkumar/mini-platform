// The keys of the apps that come with Mini, in one table: Settings › General › Shortcuts lists them under each app, and a person
// can move, swap, take away or put back the ones that are not `fixed`. The app itself still listens for the key written here.
// When a person moves one, the shell tells the app's frame (`shell.appkeys`), and the SDK's runtime (sdk/js/src/appKeys.ts) turns
// a press of the new key into a press of the old one before the app hears it, so no app needs a key table of its own for this.
// `formatShortcut` in the kit writes the new key wherever the app draws the old one.
//
// Adding a key to an app? Add its row here too. `appKeys.test.ts` holds the table to the rules (one meaning for a key in an app,
// chords that parse); the app's own tests hold the key to what it does. Chords are written as in the shell's key table: `Mod` is
// ⌘ on a Mac and Ctrl elsewhere, `Ctrl` is Control everywhere.
import * as MINI from "./appIds";

export interface AppKey {
  /** Stable, never shown: a person's change is kept under it. */
  id: string;
  /** What it does, in the words the app's own list uses. */
  title: string;
  key: string;
  /** Where a Mac has another key for it. */
  mac?: string;
  /** Other words a person would look for. */
  words?: string;
  /** One more thing worth knowing about where it works, in a short line. */
  note?: string;
  /** Listed, and not changeable: a key every app shares (Undo), or one the Browser also hears on web pages. */
  fixed?: true;
}

const fixed = (rows: readonly Omit<AppKey, "fixed">[]): AppKey[] => rows.map((r) => ({ ...r, fixed: true }));
const UNDO = fixed([{ id: "undo", title: "Undo", key: "Mod+Z" }, { id: "redo", title: "Redo", key: "Mod+Shift+Z" }]);

export const APP_KEYS: Readonly<Record<string, readonly AppKey[]>> = {
  [MINI.agent]: [
    { id: "chatNew", title: "New chat", key: "Mod+Shift+O", words: "start conversation" },
    { id: "chatPrev", title: "Previous chat", key: "Mod+Alt+ArrowUp" },
    { id: "chatNext", title: "Next chat", key: "Mod+Alt+ArrowDown" },
    { id: "worktree", title: "New chat with its own branch and folder", key: "Mod+Shift+X", words: "git worktree copy" },
    { id: "stop", title: "Stop the run", key: "Mod+.", words: "cancel halt" },
    { id: "review", title: "Review the request the run is waiting on", key: "Mod+Shift+Enter", words: "approve allow" },
    { id: "mode", title: "Switch between Work, Plan and Review", key: "Mod+Shift+Y" },
    { id: "details", title: "Show or hide details", key: "Mod+I", words: "inspector panel" },
    { id: "changes", title: "Show the changed files", key: "Mod+Shift+D", words: "diff git" },
    { id: "timeline", title: "Show this chat's timeline", key: "Mod+Shift+L", words: "history" },
    { id: "memory", title: "Open memory", key: "Mod+Shift+M", words: "remember facts" },
    { id: "botSettings", title: "Open bot settings", key: "Mod+Shift+B", words: "studio" },
    { id: "copyChat", title: "Copy this chat as Markdown", key: "Mod+Shift+E", words: "export" },
    { id: "branchPrev", title: "Previous branch of this chat", key: "Mod+Shift+[" },
    { id: "branchNext", title: "Next branch of this chat", key: "Mod+Shift+]" },
    ...fixed([{ id: "find", title: "Find in this chat", key: "Mod+F" }]),
  ],
  [MINI.articles]: [
    { id: "next", title: "Next post", key: "J" },
    { id: "previous", title: "Previous post", key: "K" },
    { id: "save", title: "Save, or remove from Saved", key: "S", words: "keep later" },
    { id: "read", title: "Mark as read, or as unread", key: "M" },
    { id: "readAll", title: "Mark all of this site as read", key: "Shift+M" },
    { id: "fewer", title: "Fewer like this", key: "F", words: "hide mute" },
    { id: "open", title: "Open the page in the Browser", key: "O" },
    { id: "highlight", title: "Highlight the chosen words", key: "H", words: "mark" },
    { id: "aloud", title: "Read the article aloud, or pause", key: "L", words: "listen voice" },
    { id: "refresh", title: "Look for new posts", key: "R", words: "reload" },
    { id: "search", title: "Search saved pages and posts", key: "/", words: "find" },
  ],
  [MINI.browser]: fixed([
    { id: "newTab", title: "New tab", key: "Mod+T" },
    { id: "closeTab", title: "Close tab", key: "Mod+W" },
    { id: "reopenTab", title: "Reopen closed tab", key: "Mod+Shift+T" },
    { id: "privateTab", title: "New private tab", key: "Mod+Shift+N" },
    { id: "address", title: "Go to the address bar", key: "Mod+L", words: "url" },
    { id: "find", title: "Find in page", key: "Mod+F", words: "search" },
    { id: "findAll", title: "Find in all tabs", key: "Mod+Alt+F" },
    { id: "reload", title: "Reload the page", key: "Mod+R", words: "refresh" },
    { id: "back", title: "Back", key: "Alt+ArrowLeft", mac: "Mod+[" },
    { id: "forward", title: "Forward", key: "Alt+ArrowRight", mac: "Mod+]" },
    { id: "bookmark", title: "Bookmark this page", key: "Mod+D" },
    { id: "zoomIn", title: "Zoom in", key: "Mod+=" },
    { id: "zoomOut", title: "Zoom out", key: "Mod+-" },
    { id: "zoomReset", title: "Zoom to 100%", key: "Mod+0" },
    { id: "history", title: "History", key: "Mod+H", mac: "Mod+Y" },
    { id: "print", title: "Print or save as PDF", key: "Mod+P" },
    { id: "reader", title: "Reader mode", key: "Mod+Shift+R" },
    { id: "devtools", title: "Developer tools", key: "Mod+Shift+I", mac: "Mod+Alt+I", words: "inspect" },
    { id: "inspect", title: "Inspect element", key: "Mod+Shift+C" },
    { id: "saveLater", title: "Read page later", key: "Mod+Shift+B", words: "save" },
    { id: "sendPage", title: "Send the page to an app", key: "Mod+Alt+Shift+S", words: "share" },
  ]),
  [MINI.canvas]: [
    { id: "select", title: "Select tool", key: "V", words: "pointer move" },
    { id: "rect", title: "Rectangle tool", key: "R", words: "box square" },
    { id: "ellipse", title: "Ellipse tool", key: "O", words: "circle" },
    { id: "text", title: "Text tool", key: "T", words: "words write" },
    { id: "frame", title: "Frame tool", key: "F" },
    { id: "diamond", title: "Diamond tool", key: "D" },
    { id: "pill", title: "Pill tool", key: "P" },
    { id: "hexagon", title: "Hexagon tool", key: "H" },
    { id: "cylinder", title: "Cylinder tool", key: "Y", words: "database" },
    { id: "sticky", title: "Sticky note tool", key: "S", words: "note" },
    { id: "connector", title: "Connector tool", key: "L", words: "line arrow" },
    { id: "duplicate", title: "Duplicate", key: "Mod+D", words: "copy repeat" },
    { id: "frameRound", title: "Put in a new frame", key: "Mod+G", words: "group" },
    { id: "bold", title: "Bold", key: "Mod+B", words: "text style" },
    { id: "italic", title: "Italic", key: "Mod+I", words: "text style" },
    { id: "underline", title: "Underline", key: "Mod+U", words: "text style" },
    { id: "strike", title: "Strikethrough", key: "Mod+Shift+X", words: "text style cross out" },
    { id: "bullets", title: "Bulleted list", key: "Mod+Shift+8", words: "dots" },
    { id: "numbers", title: "Numbered list", key: "Mod+Shift+7" },
    { id: "copyLook", title: "Copy how the selected shape looks", key: "Mod+Alt+C", words: "style" },
    { id: "pasteLook", title: "Give the selection the copied look", key: "Mod+Alt+V", words: "style" },
    { id: "front", title: "Bring to front", key: "]", words: "layer order" },
    { id: "back", title: "Send to back", key: "[", words: "layer order" },
    { id: "lock", title: "Lock in place, or unlock", key: "Shift+L" },
    { id: "hide", title: "Hide, or show again", key: "Shift+H" },
    { id: "tidy", title: "Tidy up in even rows", key: "Alt+G", words: "arrange" },
    { id: "alignLeft", title: "Align left", key: "Alt+A" },
    { id: "alignCentre", title: "Align horizontal centres", key: "Alt+H" },
    { id: "alignRight", title: "Align right", key: "Alt+D" },
    { id: "alignTop", title: "Align top", key: "Alt+W" },
    { id: "alignMiddle", title: "Align vertical centres", key: "Alt+V" },
    { id: "alignBottom", title: "Align bottom", key: "Alt+S" },
    { id: "commands", title: "Command menu", key: "Mod+J", words: "actions" },
    { id: "find", title: "Find words on the board", key: "Mod+F", words: "search" },
    { id: "zoomIn", title: "Zoom in", key: "Mod+=" },
    { id: "zoomOut", title: "Zoom out", key: "Mod+-" },
    { id: "zoomFit", title: "Zoom to fit", key: "Shift+1" },
    { id: "zoomSelection", title: "Zoom to selection", key: "Shift+2" },
    ...UNDO,
  ],
  [MINI.capital]: [
    { id: "plan", title: "Plan an hour", key: "Mod+Shift+K" },
    { id: "review", title: "Review a week", key: "Alt+R" },
    { id: "projects", title: "Projects", key: "Alt+P" },
    { id: "months", title: "Months and year", key: "Alt+M" },
    { id: "usual", title: "Usual days", key: "U", note: "On Today." },
    ...UNDO.slice(0, 1),
  ],
  [MINI.creative]: [
    { id: "full", title: "Open or close Full view", key: "F" },
    { id: "find", title: "Find a card", key: "S", words: "search" },
    { id: "bring", title: "Bring in things from your other apps", key: "B" },
    { id: "create", title: "New session", key: "N", note: "On the list of sessions." },
    { id: "pin", title: "Pin a session, or unpin it", key: "P", note: "On the list of sessions." },
    { id: "vote", title: "Vote on a card, or take your vote back", key: "V" },
    { id: "edit", title: "Edit the card", key: "E" },
    { id: "label", title: "Change the card's label", key: "L", words: "idea question risk" },
    { id: "answer", title: "Answer a card's question", key: "A", words: "archive session", note: "On the list of sessions, it archives one that is over." },
    { id: "task", title: "Make a task from the card", key: "T", words: "board" },
    { id: "pick", title: "Select the card, or let it go", key: "X" },
    { id: "source", title: "Open where the card came from", key: "O" },
    { id: "by", title: "Only the cards of the person who wrote this one", key: "W" },
    ...UNDO.slice(0, 1),
  ],
  [MINI.editor]: [
    { id: "openFile", title: "Open a file", key: "Mod+P", words: "quick open go to" },
    { id: "save", title: "Save", key: "Mod+S" },
    { id: "find", title: "Find", key: "Mod+F", words: "search replace" },
    { id: "findFiles", title: "Find in files", key: "Mod+Shift+F", words: "search project grep" },
    { id: "goLine", title: "Go to line", key: "Mod+G" },
    { id: "deleteLine", title: "Delete the line", key: "Mod+Shift+K" },
    { id: "comment", title: "Turn the line into a comment, or back", key: "Mod+/", words: "uncomment" },
    { id: "nextLike", title: "Select the next one like it", key: "Mod+D", words: "multiple cursors" },
    { id: "everyLike", title: "Select every one like it", key: "Mod+F2", words: "multiple cursors" },
    { id: "bracket", title: "Go to the matching bracket", key: "Mod+Shift+\\" },
    { id: "format", title: "Format document", key: "Shift+Alt+F", words: "prettier tidy" },
    { id: "explain", title: "Ask the Agent to explain the selection", key: "Shift+Alt+E" },
    { id: "reviewCode", title: "Ask the Agent to review the selection", key: "Mod+Shift+R" },
    { id: "fixCode", title: "Ask the Agent to fix the selection", key: "Mod+Shift+X" },
    { id: "tests", title: "Go to a file's tests, or back to the code", key: "Shift+Alt+T" },
    { id: "nextError", title: "Next conflict or error", key: "F8", words: "problem" },
    { id: "previousError", title: "Previous conflict or error", key: "Shift+F8", words: "problem" },
    ...fixed([{ id: "undo", title: "Undo", key: "Mod+Z" }, { id: "redo", title: "Redo", key: "Mod+Y", mac: "Mod+Shift+Z" }]),
    ...fixed([
      { id: "sayEdit", title: "Say what to change", key: "Mod+Shift+I", words: "ask rewrite" },
      { id: "bookmark", title: "Bookmark this line", key: "Alt+Shift+B", words: "mark" },
      { id: "bookmarks", title: "Bookmarks", key: "Shift+F2", words: "list" },
      { id: "nextBookmark", title: "Next bookmark", key: "Alt+F2" },
    ]),
  ],
  [MINI.files]: [
    { id: "new", title: "New file", key: "Mod+N", words: "create add" },
    { id: "filter", title: "Filter and search", key: "Mod+P", words: "find" },
    { id: "checkpoints", title: "Open checkpoints", key: "Mod+Shift+Z", words: "history versions" },
    { id: "rename", title: "Rename", key: "F2" },
    { id: "find", title: "Find in the open file", key: "Mod+F", words: "search" },
    { id: "save", title: "Save", key: "Mod+S" },
  ],
  [MINI.notes]: [
    { id: "new", title: "New note", key: "Mod+N", words: "create add" },
    { id: "preview", title: "Change between Write and Preview", key: "Mod+E", words: "read look markdown" },
    { id: "save", title: "Save now", key: "Mod+S", words: "keep" },
    { id: "tick", title: "Tick a to-do, or make one of the line", key: "Mod+Enter", words: "checkbox done task" },
    { id: "bold", title: "Bold", key: "Mod+B", words: "strong format" },
    { id: "italic", title: "Italic", key: "Mod+I", words: "emphasis format" },
    { id: "strike", title: "Strikethrough", key: "Mod+Shift+X", words: "cross out format" },
    { id: "link", title: "Link", key: "Mod+U", words: "web address" },
    { id: "find", title: "Find, in the note or in your notes", key: "Mod+F", words: "search replace" },
    { id: "print", title: "Print or save as PDF", key: "Mod+P", words: "paper" },
    { id: "search", title: "Search notes", key: "/", words: "find" },
    { id: "lineUp", title: "Move the line up", key: "Alt+Shift+ArrowUp", words: "reorder" },
    { id: "lineDown", title: "Move the line down", key: "Alt+Shift+ArrowDown", words: "reorder" },
    ...fixed([
      { id: "reword", title: "Reword what is selected", key: "Mod+J", words: "rewrite improve" },
      { id: "numbers", title: "Numbered list", key: "Mod+Shift+7", words: "format" },
      { id: "bullets", title: "Bulleted list", key: "Mod+Shift+8", words: "format" },
      { id: "sources", title: "Your sources, or a to-do list", key: "Mod+Shift+9", words: "gather quotes bookmarks checkbox" },
      { id: "support", title: "Find support for this", key: "Mod+Shift+6", words: "source evidence" },
      { id: "aloud", title: "Read aloud", key: "Mod+Shift+O", words: "listen voice" },
      { id: "moveWords", title: "Move the words to another note", key: "Mod+Shift+Y" },
      { id: "calm", title: "Writing mode", key: "Mod+Shift+.", words: "focus calm" },
      { id: "present", title: "Present as slides", key: "Mod+Shift+,", words: "show" },
    ]),
    ...UNDO,
  ],
  [MINI.reader]: [
    { id: "toggleView", title: "Reading view", key: "R" },
    { id: "cycleMode", title: "Next colour mode", key: "T", words: "dark theme" },
    { id: "toggleHdr", title: "Extra contrast", key: "H" },
    { id: "gotoPage", title: "Go to page", key: "G" },
    { id: "toggleSidebar", title: "Contents and search results", key: "S", words: "outline" },
    { id: "bookmark", title: "Bookmark this page", key: "B" },
    { id: "selectText", title: "Select a paragraph", key: "M" },
    { id: "lineHeight", title: "Line spacing", key: "L" },
    { id: "rotateRight", title: "Rotate right", key: "Shift+R" },
    { id: "toggleHand", title: "Hand tool", key: "Shift+H" },
    { id: "present", title: "Present", key: "Shift+P" },
    { id: "find", title: "Find in PDF", key: "Mod+F", words: "search" },
    { id: "properties", title: "Properties", key: "Mod+I" },
    { id: "print", title: "Print", key: "Mod+P" },
  ],
  [MINI.tables]: [
    { id: "open", title: "Open another file", key: "Mod+O" },
    { id: "save", title: "Save", key: "Mod+S" },
    ...UNDO,
  ],
  [MINI.teamboard]: [
    { id: "create", title: "New task in the column you are in", key: "C", words: "add" },
    { id: "search", title: "Search tasks", key: "/", words: "find" },
    { id: "view", title: "Switch between board, table and timeline", key: "V" },
    { id: "filters", title: "Show or hide filters", key: "F" },
    { id: "next", title: "Next task", key: "J" },
    { id: "previous", title: "Previous task", key: "K" },
    { id: "edit", title: "Edit the focused task", key: "E" },
    { id: "rename", title: "Rename the focused card", key: "F2" },
    { id: "menu", title: "Move the focused task or change its date", key: "M" },
    { id: "undo", title: "Undo the last move, date change or delete", key: "Z" },
  ],
  [MINI.terminal]: [
    { id: "newTab", title: "New tab", key: "Mod+Shift+T", mac: "Mod+T" },
    { id: "reopenTab", title: "Reopen closed tab", key: "Mod+Shift+Z", mac: "Mod+Shift+T" },
    { id: "splitRight", title: "Split right", key: "Mod+Shift+D", mac: "Mod+D", words: "pane" },
    { id: "splitDown", title: "Split down", key: "Mod+Shift+E", mac: "Mod+Shift+D", words: "pane" },
    { id: "fillPane", title: "Fill the tab with one pane, or show every pane", key: "Mod+Shift+Enter", words: "zoom maximise" },
    { id: "nextPane", title: "Next pane", key: "Mod+Shift+]", mac: "Mod+]" },
    { id: "prevPane", title: "Previous pane", key: "Mod+Shift+[", mac: "Mod+[" },
    { id: "closePane", title: "Close this pane", key: "Mod+Shift+W", mac: "Mod+W" },
    { id: "find", title: "Find", key: "Mod+Shift+F", mac: "Mod+F", words: "search" },
    { id: "clear", title: "Clear output", key: "Mod+Shift+K", mac: "Mod+K", words: "empty screen" },
    { id: "runAgain", title: "Run the last command again", key: "Mod+Shift+Y", words: "repeat" },
    { id: "askAgent", title: "Ask the Agent about the last command", key: "Mod+Shift+A", words: "explain fix" },
    { id: "history", title: "Command history", key: "Ctrl+Alt+R" },
    { id: "snippets", title: "Snippets", key: "Mod+Shift+P", words: "saved commands" },
    { id: "export", title: "Export output", key: "Mod+Shift+S", words: "save log" },
    { id: "chatView", title: "Show as chat, or as terminal", key: "Mod+Shift+M" },
    { id: "broadcast", title: "Type in every pane at once, or stop", key: "Mod+Shift+B" },
    { id: "leave", title: "Go to the tabs", key: "Mod+Shift+X", words: "leave the terminal" },
  ],
};

/** An app's key as a command name: what a person's change is kept under, beside the shell's own commands. */
export const APP_KEY_PREFIX = "app:";
export const appKeyCommand = (app: string, id: string): string => `${APP_KEY_PREFIX}${app}/${id}`;

/** The app and the row a command name stands for, or null when it is not an app's key, or not one Mini knows. */
export function appKeyOf(cmd: string): { app: string; row: AppKey } | null {
  if (!cmd.startsWith(APP_KEY_PREFIX)) return null;
  const at = cmd.lastIndexOf("/"), app = cmd.slice(APP_KEY_PREFIX.length, at), id = cmd.slice(at + 1);
  const row = Object.hasOwn(APP_KEYS, app) ? APP_KEYS[app]?.find((r) => r.id === id) : undefined;
  return row ? { app, row } : null;
}

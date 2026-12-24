// The editing keys people's hands know from other editors, as actions (@mini/kit/src/actions/model.ts): "Keyboard shortcuts" lists
// them and "Find any action" runs them. The keys themselves are CodeMirror's or editKeys.ts's; test/keys.test.ts presses every one
// of them, and runs every one by its id (run.ts).
import type { Action, ActionGroup } from "@mini/kit/src/actions/model";

/** What the Editor's actions are about, in the order of More, of the list of keys and of "Find any action". */
export const GROUPS: readonly ActionGroup[] = [
  { id: "open", name: "Find and open" },
  { id: "go", name: "Go to", menu: "Go to…", icon: "right" },
  { id: "file", name: "This file", menu: "This file…", icon: "file" },
  { id: "text", name: "Edit the text", menu: "Edit the text…", icon: "edit" },
  { id: "places", name: "Several places at once", icon: "edit" },
  { id: "changes", name: "Changes", menu: "Changes…", icon: "history" },
  { id: "run", name: "Run" },
  { id: "agent", name: "Ask the Agent" },
  { id: "comments", name: "Comments", menu: "Comments…", icon: "chat" },
  { id: "view", name: "How it looks", icon: "eye" },
  { id: "help", name: "Settings and help" },
];
/** Where More draws a line: what opens and goes somewhere, what is about the file, and the rest. */
export const BREAKS: readonly string[] = ["file", "run"];

/** `mac`: where a Mac has another key for it. */
export interface EditKey extends Omit<Action, "run" | "why"> { keys: string; mac?: string }
const row = (group: string, id: string, name: string, keys: string, more: Partial<EditKey> = {}): EditKey => ({ id: `edit.${id}`, group, name, keys, ...more });
const MOVE = { pair: "Move the line up or down" }, COPY = { pair: "Copy the line up or down", words: "duplicate" }, INDENT = { pair: "Move the line in or out" }, ALSO = { pair: "Also type in the line above or below", words: "multiple cursors multi cursor column" }, FOLD = { pair: "Fold or show the lines inside" };
export const EDIT_KEYS: readonly EditKey[] = [
  row("text", "undo", "Undo", "Mod+Z", { words: "back revert" }),
  row("text", "redo", "Redo", "Mod+Y", { mac: "Mod+Shift+Z", words: "again" }),
  row("text", "lineUp", "Move the line up", "Alt+Up", MOVE),
  row("text", "lineDown", "Move the line down", "Alt+Down", MOVE),
  row("text", "copyUp", "Copy the line up", "Shift+Alt+Up", COPY),
  row("text", "copyDown", "Copy the line down", "Shift+Alt+Down", COPY),
  row("text", "deleteLine", "Delete the line", "Mod+Shift+K", { words: "remove kill" }),
  row("text", "newLine", "Start a new line below", "Mod+Enter", { words: "insert" }),
  row("text", "comment", "Turn the line into a comment, or back", "Mod+/", { words: "toggle comment uncomment" }),
  row("text", "in", "Move the line in", "Tab", { ...INDENT, words: "indent" }),
  row("text", "out", "Move the line out", "Shift+Tab", { ...INDENT, words: "outdent dedent unindent" }),
  row("places", "next", "Select the next one like it", "Mod+D", { words: "occurrence multiple cursors multi cursor" }),
  row("places", "all", "Select every one like it", "Mod+F2", { words: "all occurrences multiple cursors multi cursor" }),
  row("places", "above", "Also type in the line above", "Mod+Alt+Up", ALSO),
  row("places", "below", "Also type in the line below", "Mod+Alt+Down", ALSO),
  row("places", "one", "Back to one place", "Esc", { words: "single cursor" }),
  row("go", "find", "Find in this file", "Mod+F", { words: "search replace", icon: "search", menu: true }),
  row("go", "bracket", "Go to the matching bracket", "Mod+Shift+\\", { words: "brace parenthesis" }),
  row("view", "fold", "Fold the lines inside", "Ctrl+Shift+[", { ...FOLD, mac: "Mod+Alt+[", words: "collapse" }),
  row("view", "unfold", "Show the lines inside", "Ctrl+Shift+]", { ...FOLD, mac: "Mod+Alt+]", words: "unfold expand" }),
];
/** All of them for a list: `run` does one by its id, `why` is why none of them can be done now. */
export const editActions = (apple: boolean, run: (id: string) => void, why: string | false): Action[] =>
  EDIT_KEYS.map(({ mac, ...a }) => ({ ...a, keys: (apple && mac) || a.keys, why, run: () => run(a.id) }));

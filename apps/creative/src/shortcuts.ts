// Creative's keyboard shortcuts, in one place. The handlers read their keys from here, and the "Keyboard shortcuts"
// sheet lists these rows, so what the sheet says is what the keys do. docs/apps/creative.md lists the same keys; a test
// holds the two together.

import { formatShortcut, keyNow } from "@mini/kit";

/** The single keys Creative listens for. Letters are compared in lower case. */
export const KEYS = {
  /** Anywhere outside a field: the add field of the first lane shown (a session), or the search (the list). */
  find: "/",
  /** Anywhere outside a field: open the keyboard shortcuts. */
  help: "?",
  /** Anywhere outside a field, while a card is on screen: Full view. */
  full: "f",
  /** In a session, outside a field: the search for a card, when it shows. */
  search: "s",
  /** In a session, outside a field: things from the other apps, to bring in as cards (BringIn.tsx). */
  bring: "b",
  /** In a session, outside a field: its cards on a timeline, and back to the lanes (Timeline.tsx). */
  timeline: "p",
  /** On the list, outside a field: the title of a new session. */
  create: "n",
  /** On a session of the list. */
  pinRow: "p",
  archiveRow: "a",
  /** On the list, outside a field: Decisions and actions, from all its sessions (Library.tsx). */
  library: "d",
  /** On a card. */
  vote: "v",
  edit: "e",
  label: "l",
  /** On a card that asks something. */
  answer: "a",
  /** On a card: opens its details. */
  details: "d",
  /** On a card, where the Board is installed: its task. */
  task: "t",
  pick: "x",
  /** On a card that came from somewhere: opens the place. */
  source: "o",
  /** On a card: shows only the cards of the person who wrote it. */
  by: "w",
} as const;

/** On a card: these keys delete it (the key a Mac calls "delete" is Backspace). Undo is offered, as from the card's menu. */
export const DELETE_KEYS: readonly string[] = ["Delete", "Backspace"];

/** On a card: a number moves it to that lane, counted from the first. Which lane a key names, or null for any other key. */
export function laneOfKey(key: string, lanes: number): number | null {
  const n = /^[1-9]$/.test(key) ? Number(key) : 0;
  return n >= 1 && n <= lanes ? n - 1 : null;
}

/** On a card: copies its words, as Ctrl+C (Command+C on a Mac) copies whatever is chosen anywhere else. A plain C is taken by
 *  Comment pins (Labs), and this works for people who can only read the board too. */
export const COPY_KEYS = "Mod+C";

/** On a card: selects every card of its lane. */
export const PICK_ALL_KEYS = "Mod+A";
/** Outside a field, while a notice offers Undo: takes the latest step back. */
export const UNDO_KEYS = "Mod+Z";

/** A key as this keyboard prints it, for the sheet: "Mod+C" is "⌘C" on a Mac and "Ctrl+C" elsewhere, "Alt+Up" "⌥↑" there. */
export const keyLabel = (key: string): string => (/^(Mod|Alt)\+/.test(key) ? formatShortcut(key) : keyNow(key));

export interface Shortcut {
  /** The keys as they are written on the screen ("Shift+Enter", "V"). Two or more are alternatives. */
  keys: readonly string[];
  /** What the keys do, in plain words. */
  what: string;
  /** Only for people who can write on the board. */
  writes?: boolean;
}
export interface ShortcutGroup { title: string; rows: readonly Shortcut[] }

const shown = (k: string) => (k.length === 1 ? k.toUpperCase() : k);

/** The shortcuts of a session, in the order the sheet shows them. */
export const SESSION_SHORTCUTS: readonly ShortcutGroup[] = [
  {
    title: "Anywhere",
    rows: [
      { keys: [KEYS.find], what: "Go to the add field of the first lane shown", writes: true },
      { keys: [shown(KEYS.search)], what: "Go to Find a card, when it shows" },
      { keys: [shown(KEYS.bring)], what: "Bring in tasks, notes and pages from your other apps", writes: true },
      { keys: [shown(KEYS.timeline)], what: "Show the cards on a timeline, or go back to the lanes" },
      { keys: [KEYS.help], what: "Show these keyboard shortcuts" },
      { keys: [shown(KEYS.full)], what: "Open or close Full view, while a card is on screen" },
      { keys: [UNDO_KEYS], what: "Undo the latest step, while its notice shows", writes: true },
    ],
  },
  {
    title: "On a card",
    rows: [
      { keys: ["Up", "Down"], what: "Previous or next card in the lane" },
      { keys: ["Left", "Right"], what: "Nearest card in the next lane" },
      { keys: [COPY_KEYS], what: "Copy the words of the card" },
      { keys: [shown(KEYS.pick)], what: "Select the card, or let it go; the keys below then act on every selected card" },
      { keys: ["Shift+Up", "Shift+Down"], what: "Select from this card to the next ones, one at a time" },
      { keys: [shown(KEYS.source)], what: "Open where the card came from, when it says" },
      { keys: [shown(KEYS.by)], what: "Show only the cards of the person who wrote this one" },
      { keys: [PICK_ALL_KEYS], what: "Select every card in the lane" },
      { keys: [shown(KEYS.vote)], what: "Vote, or take your vote back", writes: true },
      { keys: [shown(KEYS.details)], what: "Open the card's details: notes, checklist and cover" },
      { keys: [shown(KEYS.edit)], what: "Edit the card", writes: true },
      { keys: [shown(KEYS.label)], what: "Change the label: Idea, Question, Risk, Action, none", writes: true },
      { keys: [shown(KEYS.answer)], what: "Answer a question, or change your answer", writes: true },
      { keys: [shown(KEYS.task)], what: "Make a task from the card, or open its task, with the Board installed" },
      { keys: ["1", "2", "3"], what: "Move the card to the first, second or third lane, and so on", writes: true },
      { keys: ["Alt+Up", "Alt+Down"], what: "Put the card one place up or down in its lane", writes: true },
      { keys: DELETE_KEYS, what: "Delete the card; Undo shows for a few seconds", writes: true },
    ],
  },
  {
    title: "Writing a card",
    rows: [
      { keys: ["Enter"], what: "Add the card, save the edit or send the answer", writes: true },
      { keys: ["Shift+Enter"], what: "Start a new line", writes: true },
      { keys: ["Escape"], what: "Leave the field or the edit; what you wrote is kept", writes: true },
    ],
  },
  {
    title: "Other places",
    rows: [
      { keys: ["F2"], what: "Rename the session, on its title", writes: true },
      { keys: ["Left", "Right", "Home", "End"], what: "Show another lane, on the lane tabs of a narrow window" },
      { keys: ["Escape"], what: "Clear the selection, put back a card being dragged, close Full view or leave People" },
    ],
  },
];

/** Session commands (Labs, commands.ts): the keys the lab adds, shown in the sheet only while it is on. */
export const COMMAND_SHORTCUTS: readonly ShortcutGroup[] = [
  {
    title: "Labs: Session commands",
    rows: [
      { keys: ["K"], what: "Open commands: find any action, a card or a person, or write a card" },
      { keys: ["1", "2", "3", "4", "5"], what: "React to everyone: Agree, Applause, Love, Laugh, Not sure, while a session runs" },
      { keys: ["H"], what: "Raise or lower your hand, while a session runs" },
      { keys: ["N"], what: "Add a card to this card's lane, on a card", writes: true },
      { keys: ["@"], what: "List the people here, in commands" },
    ],
  },
];

/** Everyone's pointers (Labs): P points at a card, so it is not the timeline's key while the lab is on. */
export const POINTER_SHORTCUTS: readonly ShortcutGroup[] = [
  {
    title: "Labs: Everyone's pointers",
    rows: [
      { keys: ["P"], what: "Point at a card for everyone: the one under your pointer, or the one with the keyboard" },
      { keys: ["Shift+P"], what: "Follow the next person's view, and after the last one stop" },
    ],
  },
];

/** The rows of a session's sheet, with the keys that the Labs in use add or take. */
export function sessionShortcuts({ commands = false, pointers = false }: { commands?: boolean; pointers?: boolean } = {}): readonly ShortcutGroup[] {
  const own = pointers ? SESSION_SHORTCUTS.map((g) => ({ ...g, rows: g.rows.filter((r) => !r.keys.includes(shown(KEYS.timeline))) })) : SESSION_SHORTCUTS;
  return [...own, ...(pointers ? POINTER_SHORTCUTS : []), ...(commands ? COMMAND_SHORTCUTS : [])];
}

/** The shortcuts of the list of sessions. */
export const HOME_SHORTCUTS: readonly ShortcutGroup[] = [
  {
    title: "The list of sessions",
    rows: [
      { keys: [shown(KEYS.create)], what: "Go to New session, to name one", writes: true },
      { keys: [KEYS.find], what: "Go to Search sessions, when it shows" },
      { keys: [shown(KEYS.library)], what: "Open Decisions and actions, from all your sessions" },
      { keys: ["F2"], what: "Rename the session, on its row", writes: true },
      { keys: [shown(KEYS.pinRow)], what: "Pin the session or unpin it, on its row; only you see your pins" },
      { keys: [shown(KEYS.archiveRow)], what: "Archive a session that is over, or bring it back, on its row", writes: true },
      { keys: [UNDO_KEYS], what: "Undo the latest step, while its notice shows", writes: true },
      { keys: ["Escape"], what: "Clear the search" },
      { keys: ["Arrow keys"], what: "Choose another kind of session" },
      { keys: ["Enter"], what: "Open the session named in New session", writes: true },
      { keys: [KEYS.help], what: "Show these keyboard shortcuts" },
    ],
  },
];

/** The groups for someone who can only read: the rows that write are left out, and so is a group left empty. */
export function shortcutsFor(groups: readonly ShortcutGroup[], readonly: boolean): ShortcutGroup[] {
  return groups.map((g) => ({ ...g, rows: readonly ? g.rows.filter((r) => !r.writes) : g.rows })).filter((g) => g.rows.length > 0);
}

/** Whether a key press is `?`: on most layouts it is Shift with "/", which some browsers report as "/" with Shift. */
export const isHelpKey = (e: KeyboardEvent): boolean =>
  !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === KEYS.help || (e.key === KEYS.find && e.shiftKey));

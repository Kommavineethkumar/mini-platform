// Single-key shortcuts for the board (docs/research/apps/teamboard.md T2). Pure: the view feeds in a key and what has focus.

export type KeyIntent = "search" | "create" | "view" | "next" | "prev" | "undo" | "help" | "edit" | "filters" | "insights" | "menu" | "rename" | "select" | "select-to" | "plan" | "quick";

export interface KeyLike { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; isComposing?: boolean }
export interface TargetLike { tagName?: string; isContentEditable?: boolean; getAttribute?(name: string): string | null }

/** Whether the key lands in something you type into: a field, a menu or an editable region. Shortcuts stay out of the way. */
export function isTyping(t: TargetLike | null | undefined): boolean {
  if (!t) return false;
  const tag = (t.tagName ?? "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (t.isContentEditable) return true;
  const ce = t.getAttribute?.("contenteditable");
  return ce !== null && ce !== undefined && ce !== "false";
}

export interface KeyState { canWrite: boolean; canUndo: boolean; /** Change several tasks (Labs) is on. */ canSelect?: boolean; /** Plan today (Labs) is on. */ canPlan?: boolean }

/** What a key press means on the board, or null to leave it alone. */
export function keyIntent(e: KeyLike, target: TargetLike | null | undefined, s: KeyState): KeyIntent | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return null;
  if (isTyping(target)) return null;
  switch (e.key) {
    case "/": return "search";
    case "c": return s.canWrite ? "create" : null;
    case "q": return s.canWrite ? "quick" : null;
    case "v": return "view";
    case "f": return "filters";
    case "i": return "insights";
    case "j": return "next";
    case "k": return "prev";
    case "e": return "edit";
    case "F2": return s.canWrite ? "rename" : null;
    case "m": return s.canWrite ? "menu" : null;
    case "z": return s.canUndo ? "undo" : null;
    case "x": return s.canSelect ? "select" : null;
    case "X": return s.canSelect ? "select-to" : null;
    case "t": return s.canPlan ? "plan" : null;
    case "?": return "help";
    default: return null;
  }
}

/** Index to focus after j (`dir` 1) or k (`dir` -1) among `count` items, from `cur` (-1: nothing focused yet). Stops at the ends. */
export function stepIndex(count: number, cur: number, dir: 1 | -1): number {
  if (count <= 0) return -1;
  if (cur < 0) return 0;
  return Math.max(0, Math.min(count - 1, cur + dir));
}

/** Of the cards of the next column (their middles, top to bottom), the one level with `y`. -1 when it has none. */
export function nearestIndex(mids: readonly number[], y: number): number {
  let best = -1;
  mids.forEach((m, i) => { if (best < 0 || Math.abs(m - y) < Math.abs((mids[best] as number) - y)) best = i; });
  return best;
}

export const SHORTCUTS: { keys: string[]; label: string; write?: boolean }[] = [
  { keys: ["/"], label: "Search tasks" },
  { keys: ["Enter"], label: "From the search, go to the first match" },
  { keys: ["C"], label: "New task in the column you are in", write: true },
  { keys: ["Q"], label: "Add a task from anywhere on the board", write: true },
  { keys: ["V"], label: "Switch between board, table, timeline and calendar" },
  { keys: ["F"], label: "Show or hide filters" },
  { keys: ["I"], label: "Open insights, or go back from them" },
  { keys: ["J"], label: "Next task" },
  { keys: ["K"], label: "Previous task" },
  { keys: ["←", "→", "↑", "↓"], label: "Go to the card beside, above or below" },
  { keys: ["Home", "End"], label: "Go to the first or last card of the column" },
  { keys: ["Enter"], label: "Open the focused task" },
  { keys: ["E"], label: "Edit the focused task" },
  { keys: ["F2"], label: "Rename the focused card", write: true },
  { keys: ["M"], label: "Move the focused task or change its date", write: true },
  { keys: ["Z"], label: "Undo the last move, date change or delete", write: true },
  { keys: ["Alt", "←", "→"], label: "Move the focused card to another column", write: true },
  { keys: ["Alt", "↑", "↓"], label: "Move the focused card up or down", write: true },
  { keys: ["Alt", "Home", "End"], label: "Move the focused card to the top or bottom of its column", write: true },
  { keys: ["Alt", "Shift", "↑", "↓"], label: "Move the focused card to the row above or below, when the board has rows", write: true },
  { keys: ["Alt", "←", "→"], label: "Move the focused task's due date by a day, on the timeline", write: true },
  { keys: ["Alt", "PgUp", "PgDn"], label: "In an open task, go to the one before or after it" },
  { keys: ["Esc"], label: "Clear the search, or close what is open" },
  { keys: ["?"], label: "Show this list" },
];

/** Change several tasks (Labs): listed with the others while it is on. */
export const SELECT_SHORTCUTS: typeof SHORTCUTS = [
  { keys: ["X"], label: "Select the task, or take it out", write: true },
  { keys: ["Shift", "X"], label: "Select everything up to the task", write: true },
  { keys: ["Esc"], label: "Clear the selection", write: true },
];

/** The calendar: listed with the others while it shows. */
export const CALENDAR_SHORTCUTS: typeof SHORTCUTS = [
  { keys: ["←", "→", "↑", "↓"], label: "In the calendar: go to another day" },
  { keys: ["Enter"], label: "In the calendar: go into the day, or add a task on an empty one" },
  { keys: ["PgUp", "PgDn"], label: "In the calendar: the month or week before or after" },
  { keys: [",", "."], label: "In the calendar: the same, from anywhere on the board" },
  { keys: ["T"], label: "In the calendar: back to today" },
  { keys: ["Alt", "←", "→"], label: "In the calendar: move the focused task by a day", write: true },
  { keys: ["Alt", "↑", "↓"], label: "In the calendar: move the focused task by a week", write: true },
];

/** The week on the board (Labs): listed with the others while it is on. */
export const WEEK_SHORTCUTS: typeof SHORTCUTS = [
  { keys: [","], label: "In the week: the week before" },
  { keys: ["."], label: "In the week: the week after" },
  { keys: ["W"], label: "In the week: back to this week" },
  { keys: ["Alt", "←", "→"], label: "In the week: move the focused task by a day", write: true },
];

/** Plan today (Labs): listed with the others while it is on. */
export const PLAN_SHORTCUTS: typeof SHORTCUTS = [
  { keys: ["T"], label: "Plan today" },
  { keys: ["Alt", "↑", "↓"], label: "Move a task up or down in Today" },
];

/** The table's own keys: listed with the others while the tasks are shown as a table. */
export const TABLE_SHORTCUTS: typeof SHORTCUTS = [
  { keys: ["←", "→", "↑", "↓"], label: "In the table, go from cell to cell" },
  { keys: ["Enter"], label: "Change the cell you are on, or just start typing", write: true },
  { keys: ["F2"], label: "Rename the task in the table", write: true },
  { keys: ["Shift", "←", "→", "↑", "↓"], label: "Choose several cells" },
  { keys: ["Delete"], label: "Empty the chosen cells", write: true },
  { keys: ["Shift"], label: "Hold it and press a heading to sort by one more column" },
];

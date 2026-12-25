// The keys that go further than one row in a list run from a text field: Page Up and Page Down by about what is in sight, Mod+Up and
// Mod+Down by group, Home and End to the first and last row once the caret has nowhere left to go. The arrows stay with each list.
import { PAGE_ROWS, composing, keyIs, onMac } from "./keys";

export const NEXT_GROUP_KEY = "Mod+ArrowDown";
export const PREV_GROUP_KEY = "Mod+ArrowUp";

/** Where each group starts among all the rows, from how many rows each has; empty groups have no start. */
export function groupStarts(sizes: readonly number[]): number[] {
  const starts: number[] = [];
  let at = 0;
  for (const n of sizes) { if (n > 0) starts.push(at); at += n; }
  return starts;
}

/** Down: the next group's first row, or the last row from the last group. Up: this group's first row, then the one before's. */
export function stepGroup(at: number, starts: readonly number[], count: number, down: boolean): number {
  if (!count) return 0;
  return down ? starts.find((s) => s > at) ?? count - 1 : [...starts].reverse().find((s) => s < at) ?? 0;
}

/** Rows to a page of a list this tall, with one kept in sight to hold the place; `PAGE_ROWS` where nothing is laid out. */
export function pageRows(box: { clientHeight: number; scrollHeight: number } | null | undefined, count: number, cols = 1): number {
  if (!box?.clientHeight || !box.scrollHeight || !count) return PAGE_ROWS;
  const lines = Math.ceil(count / cols);
  return Math.max(1, Math.floor((box.clientHeight / box.scrollHeight) * lines) - 1);
}

/** What Home or End does in the field: moves the caret while it has somewhere to go, else goes to that end of the list. */
export function endPress(key: "Home" | "End", text: string, from: number | null, to: number | null): "row" | "caret" {
  const edge = key === "Home" ? 0 : text.length;
  return (from ?? edge) === edge && (to ?? edge) === edge ? "row" : "caret";
}

export interface ListAt {
  /** The row in hand, and how many there are. */
  at: number;
  count: number;
  /** `groupStarts` of the list; none for a list with no groups. */
  starts?: readonly number[];
  /** The element that scrolls. */
  list?: HTMLElement | null;
  cols?: number;
}
/** The row one of these keys goes to; null for any other key, for one that moves the caret, and while an input method chooses text. */
export function listJump(e: KeyboardEvent, { at, count, starts = [0], list, cols = 1 }: ListAt): number | null {
  if (composing(e) || !count) return null;
  if (keyIs(NEXT_GROUP_KEY, e) || keyIs(PREV_GROUP_KEY, e)) return stepGroup(at, starts, count, e.key === "ArrowDown");
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return null;
  if (e.key === "PageDown") return Math.min(count - 1, at + pageRows(list, count, cols) * cols);
  if (e.key === "PageUp") return Math.max(0, at - pageRows(list, count, cols) * cols);
  if (e.key !== "Home" && e.key !== "End") return null;
  const field = e.target instanceof HTMLInputElement ? e.target : null;
  if (!field || endPress(e.key, field.value, field.selectionStart, field.selectionEnd) === "row") return e.key === "Home" ? 0 : count - 1;
  // A field on a Mac leaves the caret where it is on these keys, so the first press moves it here.
  if (onMac()) { const edge = e.key === "Home" ? 0 : field.value.length; e.preventDefault(); field.setSelectionRange(edge, edge); }
  return null;
}

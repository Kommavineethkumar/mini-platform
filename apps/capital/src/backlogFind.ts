// Backlog search and chip filters: plain helpers so the view stays small and the rules are testable.
import type { Row } from "./core";

/** True when the row's title or expected output contains every word of the query (case-insensitive). */
export function matchesQuery(row: Row, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = `${String(row.title ?? "")} ${String(row.expectedOutput ?? "")}`.toLowerCase();
  return words.every(word => text.includes(word));
}

/** True when focus is somewhere that takes typing, so a "/" keypress belongs to it, not to search. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

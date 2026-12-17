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

export const ENERGIES = ["Low", "Medium", "High"] as const;

/** How many rows carry each value of `key`, in the order given. */
export function countBy(rows: Row[], key: string, values: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = Object.fromEntries(values.map(value => [value, 0]));
  for (const row of rows) { const value = String(row[key] ?? ""); if (value in counts) counts[value] += 1; }
  return counts;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** True when the row was added within the last 24 hours. */
export function isNew(row: Row, now = Date.now()): boolean {
  const created = Date.parse(String(row.createdAt ?? ""));
  return Number.isFinite(created) && now - created >= 0 && now - created < DAY_MS;
}

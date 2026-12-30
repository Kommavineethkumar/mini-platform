// Backlog search and chip filters: plain helpers so the view stays small and the rules are testable.
import type { Row } from "./core";
import { fold } from "./words";
import { dueOf, IMPORTANCE } from "./planweek/planWeekModel";

/** True when the row's title or expected output contains every word of the query (any case, with or without accents). */
export function matchesQuery(row: Row, query: string): boolean {
  const words = fold(query.trim()).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = fold(`${String(row.title ?? "")} ${String(row.expectedOutput ?? "")}`);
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

export const SORTS = ["Newest", "Date", "Matters most", "Shortest", "Lowest energy"] as const;
export type BacklogSort = typeof SORTS[number];
const ENERGY_RANK: Record<string, number> = { Low: 0, Medium: 1, High: 2 };
const rank = (row: Row) => { const at = (IMPORTANCE as readonly unknown[]).indexOf(row.importance); return at < 0 ? IMPORTANCE.length : at; };
/** A sorted copy: newest added first, soonest date first, what matters most first, fewest minutes first, or lowest energy first (ties keep newest first). */
export function sortBacklog(rows: Row[], sort: BacklogSort): Row[] {
  const created = (row: Row) => Date.parse(String(row.createdAt ?? "")) || 0;
  const newest = (a: Row, b: Row) => created(b) - created(a);
  const byKey: Record<BacklogSort, (a: Row, b: Row) => number> = {
    Newest: newest,
    Date: (a, b) => (dueOf(a) || "9999").localeCompare(dueOf(b) || "9999") || newest(a, b),
    "Matters most": (a, b) => rank(a) - rank(b) || newest(a, b),
    Shortest: (a, b) => (Number(a.minutes) || 0) - (Number(b.minutes) || 0) || newest(a, b),
    "Lowest energy": (a, b) => (ENERGY_RANK[String(a.energy)] ?? 1) - (ENERGY_RANK[String(b.energy)] ?? 1) || newest(a, b),
  };
  return [...rows].sort(byKey[sort]);
}

/** Total minutes in plain words: "45 min", "2 h", "2 h 15 min". */
export function totalTime(rows: Row[]): string {
  const total = rows.reduce((sum, row) => sum + (Number(row.minutes) || 0), 0);
  const hours = Math.floor(total / 60), minutes = Math.round(total % 60);
  if (hours === 0) return `${minutes} min`;
  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
}

// What the parts of a worked-out column share: which columns it uses, how to call them by other numbers, and whether two are the same.
import type { Column, Term, Work } from "../types";

export const isCol = (t: Term): t is { col: number } => "col" in t;

/** The columns it is worked out from, in the order they are said. */
export function usesOf(w: Work): number[] {
  switch (w.do) {
    case "math": return [w.a, w.b].filter(isCol).map((t) => t.col);
    case "days": return [w.from, w.to];
    case "join": return [w.a, w.b];
    default: return [w.col];
  }
}
/** The same with its columns called by other numbers. */
export function workTo(w: Work, to: (col: number) => number): Work {
  const term = (t: Term): Term => (isCol(t) ? { col: to(t.col) } : t);
  switch (w.do) {
    case "math": return { ...w, a: term(w.a), b: term(w.b) };
    case "days": return { ...w, from: to(w.from), to: to(w.to) };
    case "join": return { ...w, a: to(w.a), b: to(w.b) };
    default: return { ...w, col: to(w.col) };
  }
}
/** Whether column `col` is worked out from column `on`, straight or through others. */
export function leansOn(columns: readonly Column[], col: number, on: number, seen = new Set<number>()): boolean {
  const w = columns[col]?.work;
  if (col === on) return true;
  if (!w || seen.has(col)) return false;
  seen.add(col);
  return usesOf(w).some((c) => leansOn(columns, c, on, seen));
}
/** Text that is a plain number: what "when" gives as a number and not as a word. */
export const plainNumber = (s: string): number | null => (/^-?\d{1,15}(?:\.\d{1,9})?$/.test(s.trim()) ? Number(s) : null);

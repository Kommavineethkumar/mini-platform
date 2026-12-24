// STAND-IN for @mini/tables/ask, deleted when the real one is here (see ../parts.ts).
import type { RowSort, Sheet } from "@mini/tables";

const all = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

export function find(sheet: Sheet, words: string, rows: readonly number[] = all(sheet.rows)): number[] {
  const want = words.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => { const line = sheet.columns.map((_, c) => sheet.text(r, c)).join("\n").toLowerCase(); return want.every((w) => line.includes(w)); });
}

export function order(sheet: Sheet, rows: readonly number[], sort: RowSort | null): number[] {
  if (!sort) return [...rows];
  const by = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  return [...rows].sort((a, b) => by.compare(sheet.text(a, sort.column), sheet.text(b, sort.column)) * (sort.down ? -1 : 1) || a - b);
}

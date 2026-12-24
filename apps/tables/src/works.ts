// What Tables says of columns that work themselves out when a file is saved, or a column they come from is taken out. Pure.
import type { Column, FileSheet, Work } from "@mini/tables";
import type { OpenFile } from "./desk";
import { leansOn, usesOf, whyValues } from "./parts";

const named = (names: readonly string[]): string => (names.length > 2 ? `${names[0]} and ${names.length - 1} others` : names.join(" and "));

/** After "Removed the column Price": the columns worked out from it stay as they read. */
export function keptBy(columns: readonly Column[], gone: number): string {
  const names = columns.flatMap((c, i) => (i !== gone && c.work && usesOf(c.work).includes(gone) ? [c.name] : []));
  return names.length ? `. ${named(names)} ${names.length > 1 ? "keep their" : "keeps its"} results` : "";
}

/** Why a workbook gets the results of a column and no formula; null where it gets one. */
export function plainIn(sheet: FileSheet, work: Work): string | null {
  const rows = Array.from({ length: sheet.rows }, (_, r) => r);
  return whyValues(work, { column: (c) => sheet.columns[c], key: (r, c) => sheet.key(r, c), text: (r, c) => sheet.text(r, c) }, (r, c) => (sheet.raw ? sheet.raw(r, c) : sheet.text(r, c)), rows);
}

/** Columns this was said of already: it is no news at the next save. */
const said = new WeakMap<OpenFile, Set<string>>();
/** After "Saved Orders.xlsx": that a new column is in it as results only. */
export function savedAs(f: OpenFile): string {
  if (f.table?.kind !== "xlsx") return "";
  const told = said.get(f) ?? new Set<string>();
  said.set(f, told);
  for (const [i, v] of f.sheets) for (const [c, column] of v.shown.columns.entries()) {
    const key = `${i} ${f.edits.columns(i)[c]?.col}`;
    if (!column.work || told.has(key)) continue;
    told.add(key);
    if (plainIn(v.shown, column.work)) return `. ${column.name} is in it as results, without a formula`;
  }
  return "";
}
/** Columns that would go round in a circle if column `at` were worked out from them. */
export const roundFrom = (columns: readonly Column[], at: number | undefined): Set<number> => new Set(at === undefined ? [] : columns.flatMap((_, c) => (leansOn(columns, c, at) ? [c] : [])));

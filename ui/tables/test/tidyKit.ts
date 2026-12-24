// Tables as people send them, opened the way a file is, and what "Tidy up" makes of them in short words.
import { openTable, withCells } from "../src/file/index";
import { atFirst, type Chosen, type Finding, fixOf, look, say } from "../src/tidy/index";
import type { FileSheet } from "../src/types";

export const csv = async (text: string, dayFirst = true): Promise<FileSheet> => (await openTable(new TextEncoder().encode(text), "a.csv", { dayFirst })).sheet(0);
/** A table of one column that matters, with another beside it that keeps every row a row of its own. */
export const column = (name: string, cells: readonly string[]): Promise<FileSheet> => csv(`Row;${name}\n${cells.map((c, i) => `r${i}x;"${c.replaceAll('"', '""')}"`).join("\n")}\n`);
export const times = (n: number, ...cells: string[]): string[] => Array.from({ length: n }, () => cells).flat();
export const only = async (sheet: FileSheet, what: Finding["what"]): Promise<Finding[]> => (await look(sheet)).filter((f) => f.what === what);
/** "from > to", with a question mark for what is only suggested. */
export const changes = (list: readonly Finding[]): string[] => list.flatMap((f) => f.parts.filter((p) => p.from !== p.to).map((p) => `${p.from} > ${p.to}${p.sure ? "" : "?"}`));
export const titles = async (sheet: FileSheet): Promise<string[]> => (await look(sheet)).map((f) => say.title(sheet, f));
/** The sheet with the cells of a fix typed over it. */
export function fixed(sheet: FileSheet, f: Finding, chosen: Chosen = atFirst(f)): FileSheet {
  const fix = fixOf(f, chosen);
  if (fix.is !== "cells") throw new Error("not a fix of cells");
  return withCells(sheet, new Map(fix.cells.map((c) => [`${c.row}:${c.col}`, c.text])));
}
export const cells = (sheet: FileSheet, col: number): string[] => Array.from({ length: sheet.rows }, (_, r) => sheet.text(r, col));

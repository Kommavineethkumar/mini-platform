// A table that is not a file yet: typed in from nothing, pasted, or read from a web page. It is held as text, read like any
// other sheet, and written as a whole (write.ts) the first time it is saved.

import { type FileSheet, type SheetChanges, TableError, type TableFile, type Work as Worked } from "../types";
import { keyOf } from "./column";
import { findHeading, LOOKED_AT, peekText } from "./heading";
import { cannotSave, MAX_COLS, MAX_ROWS, tooBig } from "./limits";
import { cellsOf, openSheet, plainMade, type Source, withChanges } from "./sheet";
import { localDayFirst } from "./values";
import { Work } from "./work";
import { csvBytes } from "./write";

/** What a table is made from. A column without a name has "". */
export interface Making { columns: readonly string[]; rows: readonly (readonly string[])[]; /** The columns that work themselves out, by their place: `rows` hold the results they had. */ works?: readonly (readonly [col: number, work: Worked])[] }

export async function newTable(from: Making, opts: { dayFirst?: boolean } = {}): Promise<TableFile> {
  const { columns, rows } = from;
  if (rows.length > MAX_ROWS || columns.length > MAX_COLS) throw tooBig();
  const source: Source = {
    fresh: true, rows: rows.length, width: columns.length, heading: (c) => columns[c] ?? "", text: (r, c) => rows[r]?.[c] ?? "",
    tally: (r, c, t, way) => t.text(rows[r]?.[c] ?? "", way), key: (r, c, how) => keyOf(rows[r]?.[c] ?? "", how),
    formula: () => null, hasFormula: () => false, made: (_r, _c, text) => plainMade(text),
  };
  const plain = await openSheet(source, "", new Work(), opts.dayFirst ?? localDayFirst(), [], true), sheet = from.works?.length ? plain.with(new Map(from.works)) : plain;
  const only = (index: number): void => { if (index !== 0) throw new TableError("not-a-table", "This file has no such sheet."); };
  return {
    kind: "csv", sheets: [{ name: "" }],
    async sheet(index): Promise<FileSheet> { only(index); return sheet; },
    async save(changes: readonly SheetChanges[]) {
      if (changes.length > 1) throw cannotSave("This table has only one sheet.");
      const [change] = changes;
      if (change) only(change.sheet);
      return csvBytes(change ? withChanges(sheet, { ...change, cells: cellsOf(change) }) : sheet);
    },
  };
}

/**
 * Cells copied from a spreadsheet, a page or a letter, as a table: a first line that reads as names gives the columns theirs,
 * and one lone line above that is what the table is called. Null when nothing was copied.
 */
export function pastedTable(lines: readonly (readonly string[])[]): (Making & { title?: string }) | null {
  const full = lines.filter((l) => l.some((c) => c.trim())), width = full.reduce((n, l) => Math.max(n, l.length), 0);
  // Columns with nothing in them are how the margins of a spreadsheet come along.
  const cols = Array.from({ length: width }, (_, i) => i).filter((c) => full.some((l) => l[c]?.trim()));
  if (!cols.length) return null;
  const rows = full.map((l) => cols.map((c) => l[c]?.replace(/\r\n?/g, "\n") ?? ""));
  if (rows.length > MAX_ROWS || cols.length > MAX_COLS) throw tooBig();
  const peeks = rows.slice(0, LOOKED_AT).map((r) => r.map(peekText));
  const { at } = findHeading((r, c) => peeks[r]?.[c] ?? { text: "", kind: "" }, peeks.length, cols.length, (r) => r);
  // A plain list of words has no names: its first word is one of them. Nothing that was copied may go missing but one title.
  const names = cols.length < 2 && peeks.every((r) => r[0]?.kind !== "number" && r[0]?.kind !== "date") ? -1 : at, title = names === 1 ? rows[0]?.filter((c) => c.trim()).join(" ") : undefined;
  if (names > 1 || names < 0) return { columns: cols.map(() => ""), rows };
  return { columns: rows[names] ?? [], rows: rows.slice(names + 1), ...(title ? { title } : {}) };
}

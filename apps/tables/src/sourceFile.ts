// The file a row was read from: "Invoices/March.pdf, page 2", the way a note names a source (docs/design/sources.md), in the column called File of
// a table made from files (makeTable.ts, and Files' own "Make a table from these files"). Pure.
import { parseSource, type SourceRef } from "@mini/sdk";
import type { Sheet } from "@mini/tables";
import { folderOf, isBlocked, joinPath, normalizePath } from "./policy";

export const FILE_COLUMN = "File";
export const sourceText = (file: string, page?: number): string => (page && /\.pdf$/i.test(file) ? `${file}, page ${page}` : file);

/** A cell that names a file, as a place that opens. `beside`: the folder of the table, for a name that stands alone. */
export function readSourceText(text: string, beside = ""): { place: SourceRef; name: string }[] {
  const m = /^(\S.*?\.[A-Za-z0-9]{1,8})(?:, page (\d{1,6}))?$/.exec(text.trim());
  if (!m?.[1]) return [];
  let path: string;
  try { path = normalizePath(m[1]); } catch { return []; }
  if (!path || isBlocked(path)) return [];
  const name = path.slice(path.lastIndexOf("/") + 1), pdf = /\.pdf$/i.test(path);
  return [...new Set([path, ...(path.includes("/") || !beside ? [] : [joinPath(beside, path)])])].flatMap((p) => {
    const place = parseSource(pdf ? { kind: "document", path: p, ...(m[2] ? { page: Number(m[2]) } : {}) } : { kind: "file", path: p });
    return place ? [{ place, name }] : [];
  });
}

/** The source of a row: only of a table that has a column called File, so that a word with a full stop in it is never taken for one. */
export function rowSource(sheet: Sheet, row: number, table: string): { place: SourceRef; name: string }[] {
  const at = sheet.columns.findIndex((c) => c.name.toLowerCase() === FILE_COLUMN.toLowerCase());
  return at < 0 ? [] : readSourceText(sheet.text(row, at), folderOf(table));
}

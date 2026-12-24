// Make a table from these files (Labs): the table as a sheet that @mini/tables writes to .xlsx or .csv. Amounts are numbers and days are
// dates; everything else came out of a file and is text, so a cell that begins with "=" is never a formula. Pure.
import type { Column as SheetColumn, FileSheet } from "@mini/tables";
import { amountsIn, plainAmount } from "./amounts";
import type { Column, Kind } from "./columns";
import { daysIn } from "./days";
import type { RowValues } from "./table";

export const FILE_COLUMN = "File";
/** A cell of a sheet: what it says, and what it counts as. */
interface Out { text: string; key: number | null }

/** "1234.50" in Excel's look of thousands; plain in a CSV, where a comma would be in the way. */
const grouped = (v: string) => v.replace(/^(-?\d+)/, (n) => n.replace(/\B(?=(\d{3})+(?!\d))/g, ","));
export function cellOut(v: string, kind: Kind, plain: boolean): Out {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: marks a spreadsheet can't hold
  const s = v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").trim();
  if (!s) return { text: "", key: null };
  if (kind === "amount") {
    const n = /^-?\d+(?:\.\d+)?$/.test(s) ? Number(s) : amountsIn(s)[0]?.n;
    if (n !== undefined && Number.isFinite(n)) { const text = plainAmount(n); return { text: plain ? text : grouped(text), key: n }; }
  }
  if (kind === "day") {
    const iso = /^\d{4}-\d\d-\d\d$/.test(s) ? s : daysIn(s)[0]?.iso, ms = iso ? Date.parse(`${iso}T00:00:00Z`) : Number.NaN;
    if (iso && Number.isFinite(ms)) return { text: iso, key: ms };
  }
  return { text: s, key: null };
}

export interface OutRow { name: string; values: RowValues }
export function sheetOf(columns: readonly Column[], kinds: readonly Kind[], rows: readonly OutRow[], plain: boolean): FileSheet {
  const look = { prefix: "", suffix: "", decimals: 2, percent: false }, cells = rows.map((row) => [...columns.map((c, i) => cellOut(row.values[c.id]?.v ?? "", kinds[i] ?? "text", plain)), { text: row.name, key: null }]);
  const heads: SheetColumn[] = [...columns.map((c, i): SheetColumn => ({ name: c.name, kind: kinds[i] === "amount" ? "number" : kinds[i] === "day" ? "date" : "text", adds: kinds[i] === "amount", look })), { name: FILE_COLUMN, kind: "text", adds: false, look }];
  return { name: "", columns: heads, rows: rows.length, text: (r, c) => cells[r]?.[c]?.text ?? "", key: (r, c) => cells[r]?.[c]?.key ?? null, formula: () => null, formulas: false, notes: [], whole: true };
}
/** The name of the new file: the folder's, with what it is. */
export const tableName = (folder: string, ending: "xlsx" | "csv"): string => `${folder.slice(folder.lastIndexOf("/") + 1) || "Files"} table.${ending}`;

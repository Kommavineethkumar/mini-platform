// A table's rows found by words, and as text another program takes: tab-separated, the way a spreadsheet pastes it.
import type { ViewSpec } from "./views";

type Table = Extract<ViewSpec, { kind: "table" }>;

/** The rows whose cells hold every word asked for, in any order and any case. */
export function rowsWith(rows: Table["rows"], query: string): Table["rows"] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((r) => { const text = r.cells.join("\n").toLowerCase(); return words.every((w) => text.includes(w)); });
}

// A cell with a tab, a line break or a leading quote is quoted, so it stays one cell where it is pasted.
const cell = (s: string): string => (/[\t\r\n]|^"/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export const tableText = (columns: readonly string[], rows: Table["rows"]): string =>
  [columns, ...rows.map((r) => r.cells)].map((line) => line.map(cell).join("\t")).join("\n");

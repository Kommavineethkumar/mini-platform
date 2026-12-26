// A table's rows found by words, and as text another program takes: tab-separated, the way a spreadsheet pastes it, a CSV file, or a Markdown table.
import { shownDate } from "./shownDate";
import { str, type ViewSpec } from "./views";

type Table = Extract<ViewSpec, { kind: "table" }>;

/** The rows whose cells hold every word asked for, in any order and any case. */
export function rowsWith(rows: Table["rows"], query: string): Table["rows"] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((r) => { const text = r.cells.map((c) => { const day = shownDate(c); return day ? `${c}\n${day}` : c; }).join("\n").toLowerCase(); return words.every((w) => text.includes(w)); });
}

// A cell with a tab, a line break or a leading quote is quoted, so it stays one cell where it is pasted.
const cell = (s: string): string => (/[\t\r\n]|^"/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export const tableText = (columns: readonly string[], rows: Table["rows"]): string =>
  [columns, ...rows.map((r) => r.cells)].map((line) => line.map(cell).join("\t")).join("\n");

/**
 * What a cell holds, whole: the screen cuts a long value short and says only what a nested one is. The cell as
 * shown where the row has no such field, or the script gave the column words of its own ("sold: (r) => r.sold * 2").
 */
function whole(row: Table["rows"][number], column: string, shown: string): string {
  try {
    const v = row.value;
    if (Object.prototype.toString.call(v) !== "[object Object]") return shown;
    if (!Object.hasOwn(v as object, column)) return shown === "undefined" ? "" : shown;
    const x = (v as Record<string, unknown>)[column];
    if (shown !== str(x)) return shown;
    if (x === null || x === undefined) return "";
    if (typeof x === "string") return x;
    if (typeof x === "number" || typeof x === "boolean" || typeof x === "bigint") return String(x);
    if (Object.prototype.toString.call(x) === "[object Date]") return shown;
    return JSON.stringify(x) ?? shown;
  } catch { return shown; }
}
const csvCell = (s: string): string => (/[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** The rows as a CSV file (RFC 4180), which "Open a data file" in Play reads back. */
export const csvText = (columns: readonly string[], rows: Table["rows"]): string =>
  [columns.map(csvCell), ...rows.map((r) => columns.map((c, i) => csvCell(whole(r, c, r.cells[i] ?? ""))))].map((line) => `${line.join(",")}\r\n`).join("");

/** The most rows a Markdown table takes: it is for a note or a message, and a long one belongs in a file. */
export const MARKDOWN_ROWS = 200;

// What Markdown would read as its own is escaped, so a cell looks the same where it is pasted. "order_id" needs nothing.
const markdownCell = (s: string): string => s.trim()
  .replace(/[\\|*`<~]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])|&(?=#?\w+;)|\](?=\()/gu, "\\$&").replace(/\r\n?|\n/g, "<br>");

/** The first MARKDOWN_ROWS rows as a Markdown table, the columns said to hold `numbers` down their right edge. */
export function markdownText(columns: readonly string[], rows: Table["rows"], numbers: readonly boolean[] = []): string {
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |\n`;
  return line(columns.map(markdownCell)) + line(columns.map((_, i) => (numbers[i] ? "---:" : "---")))
    + rows.slice(0, MARKDOWN_ROWS).map((r) => line(columns.map((c, i) => markdownCell(whole(r, c, r.cells[i] ?? ""))))).join("");
}

// Cells from somewhere else: a spreadsheet, a web page or a document puts a table on the clipboard as HTML and as words with tabs, a
// chat or a note as Markdown. Read here into plain rows of words. The HTML is parsed into a document of its own that is never shown and
// runs nothing, and only the words of its cells are taken.
import { cellsText, makeTable, readCells, readsAsHead, readsAsTable, TABLE_MAX, tidyCell, tooLarge, type StoredTable } from "./table";

/** Longest HTML looked at: past it the words with tabs are read instead. */
const HTML_MAX = 2_000_000;

/** The rows of the one table in this HTML, a cell over several columns or rows standing in its first; null when it is not mainly a table. */
export function htmlCells(html: string): string[][] | null {
  if (!html || html.length > HTML_MAX || !/<table[\s>]/i.test(html) || typeof DOMParser !== "function") return null;
  const doc = new DOMParser().parseFromString(html, "text/html"), tables = [...doc.querySelectorAll("table")].filter((t) => !t.parentElement?.closest("table"));
  const [table] = tables;
  if (!table || tables.length !== 1) return null;
  // Words round the table: it is a page or a mail with a table in it, and all of it was meant.
  const said = (n: Element | null) => (n?.textContent ?? "").replace(/\s+/g, "").length;
  for (const x of doc.querySelectorAll("style, script, title")) x.remove();
  if (said(doc.body) > said(table) + 80) return null;
  const rows: string[][] = [], held: number[] = [];
  for (const tr of table.querySelectorAll("tr")) {
    if (tr.closest("table") !== table || rows.length >= TABLE_MAX.rows + 1) continue;
    const row: string[] = [];
    let c = 0;
    const skip = () => { while ((held[c] ?? 0) > 0) { held[c]!--; row[c++] = ""; } };
    for (const td of tr.children) {
      if (!/^t[dh]$/i.test(td.tagName)) continue;
      skip();
      for (const br of td.querySelectorAll("br")) br.replaceWith("\n");
      const span = (name: string) => Math.max(1, Math.min(TABLE_MAX.cols, Number(td.getAttribute(name)) || 1)), across = span("colspan"), down = span("rowspan");
      const words = tidyCell((td.textContent ?? "").replace(/\u00a0/g, " ").replace(/[ \t]*\n[ \t]*/g, "\n").trim());
      for (let i = 0; i < across; i++) { row[c] = i ? "" : words; if (down > 1) held[c] = down - 1; c++; }
    }
    skip();
    rows.push(row);
  }
  while (rows.length && rows[rows.length - 1]!.every((x) => !x)) rows.pop();
  const across = Math.max(0, ...rows.map((r) => r.length));
  return rows.length && across ? rows.map((r) => Array.from({ length: across }, (_, i) => r[i] ?? "")) : null;
}

/** The rows on a clipboard, or null when it does not hold a table: HTML first, as it keeps a line break in a cell, then Markdown and tabs. */
export function cellsFrom(data: Pick<DataTransfer, "getData">): string[][] | null {
  const get = (type: string) => { try { return data.getData(type); } catch { return ""; } };
  return htmlCells(get("text/html")) ?? readsAsTable(get("text/plain"));
}

/** The same from words alone, for a clipboard read by a command: anything with a tab in it is cells then, as the person asked for a table. */
export const cellsOfText = (text: string): string[][] | null => readsAsTable(text) ?? (text.includes("\t") ? readCells(text) : null);

/** A table to put on the board from pasted rows, or null for one cell (which is words) or nothing. `large`: it does not fit in one. */
export function tableFrom(rows: readonly (readonly string[])[] | null): { table: StoredTable } | "large" | null {
  if (!rows?.length) return null;
  const across = Math.max(...rows.map((r) => r.length));
  if (across < 2 || !cellsText(rows).trim()) return null;
  if (rows.length > TABLE_MAX.rows || across > TABLE_MAX.cols) return "large";
  const table = makeTable(rows, { head: readsAsHead(rows), fit: true });
  return tooLarge(table) ? "large" : { table };
}

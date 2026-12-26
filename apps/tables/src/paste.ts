// What is on the clipboard, as a table. Copied HTML is only ever read for its words.
import { MAX, text } from "./made";
import { pastedTable, type Making } from "./parts";

/** The cells of the first table in copied HTML. It is read in a document of its own, where nothing runs and nothing is fetched. */
function cellsOfHtml(html: string): string[][] {
  const table = html.length < 20_000_000 ? new DOMParser().parseFromString(html, "text/html").querySelector("table") : null;
  if (!table) return [];
  return [...table.rows].slice(0, MAX.rows + 1).map((r) => [...r.cells].flatMap((c) => {
    for (const br of c.querySelectorAll("br")) br.replaceWith("\n");
    const said = text(c.textContent, MAX.cell).replace(/[^\S\n]+/g, " ").replace(/ *\n[ \n]*/g, "\n").trim();
    return [said, ...Array.from({ length: Math.min(MAX.cols, c.colSpan || 1) - 1 }, () => "")];
  }));
}
type Lines = (text: string, most?: number, between?: string) => string[][];
/** Lines of a CSV file or a message, with a comma or a semicolon between the cells. Only where the first line names every column and
 *  each line has as many cells, so sentences and a plain list stay as they were written. */
function cellsOfCsv(plain: string, lines: Lines): string[][] | undefined {
  return [",", ";"].map((mark) => lines(plain, undefined, mark)).find(([first = [], ...rest]) =>
    first.length > 1 && rest.length > 0 && first.every((c) => c.trim()) && rest.every((l) => l.length === first.length));
}
/** What is on the clipboard as a table: cells of a spreadsheet, a table of a page or a letter, or plain lines. Null when there is nothing. */
export function readPasted(plain: string, html: string, lines: Lines): (Making & { title?: string }) | null {
  // Programs put the cells in the text too, one tab between two of them. Only a letter or a page may not.
  const fromText = lines(text(plain, 40_000_000)), cells = fromText.some((l) => l.length > 1) ? fromText : cellsOfHtml(html);
  const made = pastedTable(cells.length ? cells : cellsOfCsv(text(plain, 40_000_000).trim(), lines) ?? fromText);
  if (made && (made.rows.length > MAX.rows || made.columns.length > MAX.cols)) throw new Error("That is too much to paste at once. Save it as a CSV file, then open that file.");
  return made;
}

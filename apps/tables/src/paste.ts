// What is on the clipboard, as a table. Copied HTML is only ever read for its words.
import { MAX, text } from "./made";
import { pastedTable, type Making } from "./parts";

/** The cells of the first table in copied HTML. It is read in a document of its own, where nothing runs and nothing is fetched. */
function cellsOfHtml(html: string): { cells: string[][]; /** One stands over several rows, which the text beside it says nothing of: its rows are short of a cell there. */ joined: boolean } {
  const table = html.length < 20_000_000 ? new DOMParser().parseFromString(html, "text/html").querySelector("table") : null, out: string[][] = [];
  if (!table) return { cells: out, joined: false };
  let joined = false;
  /** How many more rows each column is taken in by a cell from above. */
  const over: number[] = [];
  for (const r of [...table.rows].slice(0, MAX.rows + 1)) {
    const line: string[] = [], above = (): void => { while (over[line.length] > 0) { over[line.length]--; line.push(""); } };
    for (const c of r.cells) {
      above();
      for (const br of c.querySelectorAll("br")) br.replaceWith("\n");
      // Paragraphs and list items stand under each other on the page: without a break their words would run together.
      for (const block of c.querySelectorAll("p,li,div")) { block.before("\n"); block.after("\n"); }
      const said = text(c.textContent, MAX.cell).replace(/[^\S\n]+/g, " ").replace(/ *\n[ \n]*/g, "\n").trim(), under = Math.min(MAX.rows, c.rowSpan || 1) - 1;
      if (under > 0) joined = true;
      for (let i = 0; i < Math.min(MAX.cols, c.colSpan || 1); i++) { over[line.length] = under; line.push(i ? "" : said); }
    }
    while (over.some((n, i) => n > 0 && i >= line.length)) { if (over[line.length] > 0) over[line.length]--; line.push(""); }
    out.push(line);
  }
  return { cells: out, joined };
}
/** Every cell: `lines` stops at fewer when it is not told, and what is left out here would be left out without a word. */
const ALL = Number.POSITIVE_INFINITY, MOST_TEXT = 40_000_000;
const TOO_MUCH = "That is too much to paste at once. Save it as a CSV file, then open that file.";
type Lines = (text: string, most?: number, between?: string) => string[][];
/** Lines of a CSV file or a message, with a comma or a semicolon between the cells. Only where the first line names every column and
 *  each line has as many cells, so sentences and a plain list stay as they were written. */
function cellsOfCsv(plain: string, lines: Lines): string[][] | undefined {
  return [",", ";"].map((mark) => lines(plain, ALL, mark)).find(([first = [], ...rest]) =>
    first.length > 1 && rest.length > 0 && first.every((c) => c.trim()) && rest.every((l) => l.length === first.length));
}
/** What is on the clipboard as a table: cells of a spreadsheet, a table of a page or a letter, or plain lines. Null when there is nothing. */
export function readPasted(plain: string, html: string, lines: Lines): (Making & { title?: string }) | null {
  // Programs put the cells in the text too, one tab between two of them. Only a letter or a page may not, and a page leaves out where a cell goes on over the rows under it.
  if (plain.length > MOST_TEXT) throw new Error(TOO_MUCH);
  const fromText = lines(text(plain, MOST_TEXT), ALL), page = html ? cellsOfHtml(html) : { cells: [], joined: false };
  // A browser writes a cell of two lines as two lines of the text, with nothing to tell them from two rows. A spreadsheet puts quotes round it.
  const torn = page.cells.some((l) => l.some((c) => c.includes("\n"))) && fromText.length !== page.cells.length;
  const cells = !page.joined && !torn && fromText.some((l) => l.length > 1) ? fromText : page.cells;
  const made = pastedTable(cells.length ? cells : cellsOfCsv(text(plain, MOST_TEXT).trim(), lines) ?? fromText);
  if (made && (made.rows.length > MAX.rows || made.columns.length > MAX.cols)) throw new Error(TOO_MUCH);
  return made;
}

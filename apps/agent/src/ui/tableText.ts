// "Copy table": the text of a rendered table as tab-separated rows, which a spreadsheet pastes as cells.
// It reads the table as shown (not the Markdown source), so what is copied matches what the person sees.

/** A cell as plain lines: a break is a new line, a list item is its own line led by a bullet or its number. */
export function cellText(cell: Element): string {
  let s = "";
  const startLine = () => {
    if (s && !s.endsWith("\n")) s += "\n";
  };
  const walk = (node: Node, marker?: string) => {
    if (node.nodeType === 3) {
      s += node.textContent ?? "";
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.localName;
    if (tag === "br") {
      s += "\n";
    } else if (tag === "ul" || tag === "ol") {
      startLine();
      const start = Number.parseInt(el.getAttribute("start") ?? "1", 10);
      let n = Number.isFinite(start) ? start : 1;
      for (const child of Array.from(el.childNodes)) walk(child, tag === "ol" ? `${n++}. ` : "• ");
      startLine();
    } else if (tag === "li") {
      startLine();
      s += marker ?? "• ";
      for (const child of Array.from(el.childNodes)) walk(child);
      startLine();
    } else {
      for (const child of Array.from(el.childNodes)) walk(child);
    }
  };
  walk(cell);
  return s
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}

// A cell a spreadsheet would read as a formula gets a leading apostrophe. A bare number such as -5, +3 or -1,200.5 is left
// alone, but "-2+3+cmd|..." is not a number: only a whole-cell number is exempt, not any text that starts with a digit.
const NUMBER = /^[+-]?(?:\d[\d,]*(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?%?$/i;
const FORMULA = /^[=@+-]/;

/** One field: guarded against formulas, then quoted when it holds a line break or a quote mark. */
function field(text: string): string {
  const safe = FORMULA.test(text) && !NUMBER.test(text) && text !== "-" ? `'${text}` : text;
  return /[\n"]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** One row of plain cells, for a table that is known without being drawn. */
export const tsvRow = (cells: readonly string[]): string => cells.map(field).join("\t");

/** Every row of the table, head first, cells joined by tabs and rows by newlines (no trailing newline). */
export function tableTsv(table: HTMLTableElement): string {
  return Array.from(table.querySelectorAll("tr"))
    .map((row) =>
      Array.from(row.children)
        .filter((c) => c.localName === "th" || c.localName === "td")
        .map((c) => field(cellText(c)))
        .join("\t"),
    )
    .join("\n");
}

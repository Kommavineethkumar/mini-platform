// A table in Reader mode, taken elsewhere: tab-separated cells for a spreadsheet, the same as rich text for a document, and a
// Markdown table for Notes. Pure. Reader keeps a table's cells as plain one-line text (core/reader.ts `tableOf`), so nothing of the
// page's markup travels.
import { escapeHtml } from "./copySource";

export type Rows = readonly (readonly string[])[];

const SIGNED_NUMBER = /^[+-]?\s?[$€£¥₹]?\s?\d[\d\s.,']*(?:e[+-]?\d+)?\s?%?$/i;
/** A cell a spreadsheet takes as what it says: words from a web page must never run as a formula. A plain signed number stays. */
export function safeCell(t: string): string {
  const one = t.replace(/\s+/g, " ").trim();
  const formula = /^[=@＝＠]/.test(one) || (/^[+\-＋－]./.test(one) && !SIGNED_NUMBER.test(one));
  return formula ? `'${one}` : one;
}

/** Every row as wide as the widest, so columns stay in line. */
const square = (rows: Rows): string[][] => {
  const wide = Math.max(0, ...rows.map((r) => r.length));
  return rows.map((r) => Array.from({ length: wide }, (_, i) => r[i] ?? ""));
};

export const tableText = (rows: Rows): string => square(rows).map((r) => r.map(safeCell).join("\t")).join("\n");

export function tableHtml(rows: Rows, head: boolean): string {
  const row = (r: string[], tag: "th" | "td") => `<tr>${r.map((c) => `<${tag}>${escapeHtml(safeCell(c))}</${tag}>`).join("")}</tr>`;
  const all = square(rows), [first, ...rest] = all;
  return `<table>${head && first ? `<thead>${row(first, "th")}</thead>` : ""}<tbody>${(head ? rest : all).map((r) => row(r, "td")).join("")}</tbody></table>`;
}

/** A cell as Markdown text. Only the bar that would end it is escaped: Notes shows any other backslash as it is written. */
const mdCell = (t: string): string => t.replace(/\s+/g, " ").trim().replace(/\|/g, "\\|");

/** The table as Markdown, whole rows only up to `max` characters; `cut` is how many rows did not fit. A table with no heading row gets an empty one, which Markdown needs. */
export function tableMarkdown(rows: Rows, head: boolean, max = Number.POSITIVE_INFINITY): { markdown: string; cut: number } {
  const all = square(rows).map((r) => `| ${r.map(mdCell).join(" | ")} |`);
  const wide = square(rows)[0]?.length ?? 0;
  if (!wide) return { markdown: "", cut: 0 };
  const top = head ? all[0] ?? "" : `|${"  |".repeat(wide)}`;
  const body = head ? all.slice(1) : all;
  const out = [top, `|${" --- |".repeat(wide)}`];
  let len = out.join("\n").length, kept = 0;
  for (const line of body) {
    if (len + 1 + line.length > max) break;
    out.push(line); len += 1 + line.length; kept++;
  }
  return { markdown: out.join("\n"), cut: body.length - kept };
}

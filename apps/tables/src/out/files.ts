// A sheet written as a file, or for the clipboard: Excel, CSV, Markdown and JSON. Text that a spreadsheet would run as a formula stays
// text in all of them that a spreadsheet opens. Pure.
import { csvBytes, onlyWritten, plainCell, xlsxBytes } from "@mini/tables/file";
import type { OutSheet } from "./sheets";

export type Format = "xlsx" | "csv" | "md" | "json";
export const FORMATS: { value: Format; name: string; says: string }[] = [
  { value: "xlsx", name: "Excel", says: "Figures and dates stay what they are" }, { value: "csv", name: "CSV", says: "Opens in every spreadsheet app" },
  { value: "md", name: "Markdown", says: "A table for notes and chats" }, { value: "json", name: "JSON", says: "For programs" },
];

/** One line, and nothing in it that Markdown would take for more than words. */
const mdCell = (s: string): string => s.trim().replace(/[\\|<`*[\]]/g, "\\$&").replace(/(^|\W)_|_(?=\W|$)/g, (m) => m.replace("_", "\\_")).replace(/\r\n?|\n/g, "<br>");
export function markdown(s: OutSheet): string {
  const line = (cells: string[]): string => `| ${cells.join(" | ")} |\n`, out = [line(s.columns.map((c) => mdCell(c.name))), line(s.columns.map((c) => (c.kind === "number" ? "---:" : "---")))];
  for (let r = 0; r < s.rows; r++) out.push(line(s.columns.map((_, c) => { const t = mdCell(s.text(r, c)); return s.strong?.(r) && t ? `**${t}**` : t; })));
  return out.join("");
}

/** Two columns of one name would be one field: the second gets a number. */
export function fields(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((n) => { let as = n, k = 2; while (used.has(as)) as = `${n} ${k++}`; used.add(as); return as; });
}
/** A cell as a program reads it: a number, a day ("2026-03-02", with a time where the column has one), yes or no; what fits none of these is its text, and an empty one is null. */
export function plainValue(s: OutSheet, r: number, c: number): string | number | boolean | null {
  const text = s.text(r, c), key = s.key(r, c), col = s.columns[c];
  if (!text.trim()) return null;
  if (key === null) return text;
  if (col.kind === "number") return onlyWritten(text, col.adds) ? text : col.look.percent ? Number((key / 100).toPrecision(12)) : col.adds || String(key) === text.trim() ? key : text;
  if (col.kind === "yesno") return key === 1;
  if (col.kind !== "date") return text;
  const d = new Date(key);
  return Number.isNaN(d.getTime()) ? text : d.toISOString().slice(0, col.timed ? 19 : 10);
}
export function json(s: OutSheet): string {
  const names = fields(s.columns.map((c) => c.name)), out: string[] = [];
  for (let r = 0; r < s.rows; r++) out.push(`  {${names.map((n, c) => `${JSON.stringify(n)}: ${JSON.stringify(plainValue(s, r, c))}`).join(", ")}}`);
  return out.length ? `[\n${out.join(",\n")}\n]\n` : "[]\n";
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
/** The file. Throws a TableError, in words for the person, when it cannot be written that way. */
export const bytesOf = async (s: OutSheet, format: Format, name: string): Promise<Uint8Array> => (format === "xlsx" ? xlsxBytes(s, name, { heading: true, ...(s.strong ? { strong: s.strong } : {}) }) : format === "csv" ? csvBytes(s) : encode(format === "md" ? markdown(s) : json(s)));

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);
/** For the clipboard: cells for a spreadsheet and a table for a letter, or the words of a file that is words. */
export function copied(s: OutSheet, format: Format): { text: string; html: string } {
  if (format === "md" || format === "json") { const text = format === "md" ? markdown(s) : json(s); return { text, html: `<pre>${esc(text)}</pre>` }; }
  const cell = (t: string): string => { const v = plainCell(t); return /["\t\n\r]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v; }, text: string[] = [s.columns.map((c) => cell(c.name)).join("\t")], html: string[] = [`<tr>${s.columns.map((c) => `<th>${esc(c.name)}</th>`).join("")}</tr>`];
  for (let r = 0; r < s.rows; r++) {
    text.push(s.columns.map((_, c) => cell(s.text(r, c))).join("\t"));
    html.push(`<tr>${s.columns.map((k, c) => `<td${k.kind === "number" ? ' align="right"' : ""}>${esc(plainCell(s.text(r, c))).replace(/\n/g, "<br>")}</td>`).join("")}</tr>`);
  }
  return { text: text.join("\n"), html: `<table>${html.join("")}</table>` };
}

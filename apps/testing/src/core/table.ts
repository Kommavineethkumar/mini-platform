// A table of values: what someone pasted from a spreadsheet, or a .csv file, read into rows. The first row names the values.
import { secretValue } from "./secrets";
import { type Lookup, validName } from "./values";

export const MAX_ROWS = 200, MAX_COLUMNS = 30, MAX_CELL = 4000, MAX_TABLE = 2 * 1024 * 1024;
/** `lost`: a cell held a password or key, which is never saved, so the table has to be given again. */
export interface Table { names: string[]; rows: string[][]; from?: string; lost?: true }
export type TableRead = { ok: true; table: Table; notes: string[] } | { ok: false; error: string };

/** Cells split the way a spreadsheet writes them: quotes around a cell keep tabs, commas and line breaks, `""` is one quote. */
export function cells(text: string, sep: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], cell = "", i = 0;
  const end = () => { row.push(cell); cell = ""; };
  while (i < text.length) {
    const c = text[i] as string;
    if (c === '"' && !cell) {
      const close = (() => { let j = i + 1; while (j < text.length) { if (text[j] !== '"') j++; else if (text[j + 1] === '"') j += 2; else return j; } return -1; })();
      // A quote that never ends is a character like any other (5" nails).
      if (close > 0 && /^(?:[\r\n]|$)/.test(text[close + 1] === sep ? "" : text.slice(close + 1, close + 2))) { cell = text.slice(i + 1, close).replace(/""/g, '"'); i = close + 1; if (text[i] === undefined) break; continue; }
    }
    if (c === sep) end();
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; end(); out.push(row); row = []; }
    else cell += c;
    i++;
  }
  if (cell || row.length) { end(); out.push(row); }
  return out;
}
/** What stands between the cells: a tab where there is one, else whichever of `,` and `;` the first line has more of. */
function separator(text: string): string {
  const first = (/^[^\r\n]*/.exec(text)?.[0] ?? "").replace(/"(?:[^"]|"")*"/g, ""), n = (s: string) => first.split(s).length - 1;
  return first.includes("\t") ? "\t" : n(";") > n(",") ? ";" : ",";
}

export function readTable(raw: string, from?: string): TableRead {
  if (raw.length > MAX_TABLE) return { ok: false, error: "That is too much to use as a table. Take fewer rows." };
  const text = raw.replace(/^\uFEFF/, "").replace(/^(?:[ \t]*\r?\n)+/, "");
  if (!text.trim()) return { ok: false, error: "There is nothing in it yet." };
  const all = cells(text, separator(text)).map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean)), notes: string[] = [];
  const head = all[0] ?? [], body = all.slice(1), at = head.flatMap((n, i) => (n ? [i] : []));
  if (!body.length) return { ok: false, error: "The first row names the values, and there is no row under it. Add at least one." };
  const names = at.map((i) => (head[i] ?? "").replace(/^\{\{|\}\}$/g, "").trim()), bad = names.find((n) => !validName(n)), twice = names.find((n, i) => names.indexOf(n) !== i);
  if (bad !== undefined) return { ok: false, error: `“${bad.slice(0, 40)}” cannot be a name. The first row needs a short name for each column, without { or }.` };
  if (twice !== undefined) return { ok: false, error: `Two columns are called “${twice}”. Give each its own name.` };
  if (names.length > MAX_COLUMNS) return { ok: false, error: `That table has ${names.length} columns. Up to ${MAX_COLUMNS} can be used.` };
  if (body.some((r) => r.some((c, i) => c && !head[i]))) notes.push("A column without a name is left out.");
  if (body.length > MAX_ROWS) notes.push(`Only the first ${MAX_ROWS} of ${body.length} rows are used.`);
  if (body.some((r) => r.some((c) => c.length > MAX_CELL))) return { ok: false, error: `One cell is longer than ${MAX_CELL} letters. Shorten it, then try again.` };
  return { ok: true, table: { names, rows: body.slice(0, MAX_ROWS).map((r) => at.map((i) => r[i] ?? "")), ...(from ? { from } : {}) }, notes };
}

/** The table as it may be written down: a cell that holds a password or key is emptied, and the table marked. */
export function scrubTable(t: Table): Table {
  let lost = t.lost === true;
  const rows = t.rows.map((r) => r.map((c, i) => { if (!c || !secretValue(t.names[i] ?? "", c)) return c; lost = true; return ""; }));
  return { ...t, rows, ...(lost ? { lost: true as const } : {}) };
}

/** One row as values: what was kept from an answer wins, then the row, then the set in use. An empty cell is an empty value, not a missing one. */
export function rowLook(t: Table, row: readonly string[], base: Lookup, kept: Readonly<Record<string, string>> = {}): Lookup {
  const at = (n: string): number => (Object.hasOwn(kept, n) ? -1 : t.names.indexOf(n));
  return Object.assign((n: string) => { const i = at(n); return i < 0 ? base(n) : row[i] ?? ""; }, { empty: (n: string) => { const i = at(n); return i >= 0 && !row[i]; } });
}
/** What a row is called in words: its first cells, never one that looks like a password. */
export function rowWords(t: Table, row: readonly string[], n = 2): string {
  return t.names.flatMap((name, i) => { const v = row[i] ?? ""; return secretValue(name, v || "x") && v ? [] : [`${name} ${v ? (v.length > 40 ? `${v.slice(0, 40)}…` : v) : "empty"}`]; }).slice(0, n).join(", ");
}

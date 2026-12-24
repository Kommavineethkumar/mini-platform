// STAND-IN for @mini/tables/file, deleted when the real one is here (see ../parts.ts). A naive CSV reader: every column is text, a
// form feed starts another sheet (so sheet tabs can be looked at), a cell that begins with "=" passes for a formula.
import { TableError, type FileSheet, type SheetChanges, type TableFile } from "@mini/tables";

const LOOK = { prefix: "", suffix: "", decimals: 0, percent: false };

function parse(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++; } else quoted = false; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function sheetOf(name: string, head: readonly string[], body: readonly string[][]): FileSheet {
  const text = (r: number, c: number) => body[r]?.[c] ?? "";
  return {
    name, rows: body.length, columns: head.map((h, i) => ({ name: h || `Column ${i + 1}`, kind: "text", adds: false, look: LOOK })), notes: [], whole: true,
    text, key: () => null, formula: (r, c) => (text(r, c).startsWith("=") ? text(r, c).slice(1) : null), formulas: body.some((r) => r.some((v) => v.startsWith("="))),
  };
}

export async function openTable(bytes: Uint8Array, name: string, opts?: { signal?: AbortSignal; dayFirst?: boolean; onProgress?: (done: number) => void }): Promise<TableFile> {
  if (opts?.signal?.aborted) throw new TableError("stopped", "Stopped.");
  const text = new TextDecoder().decode(bytes), sep = /\.tsv$/i.test(name) ? "\t" : ",";
  if (text.includes("\0")) throw new TableError("not-a-table", "This file is not a table Mini can read.");
  const parts = text.split("\f").map((p, i, all) => (all.length > 1 ? { name: p.slice(0, p.indexOf("\n")).trim() || `Sheet ${i + 1}`, text: p.slice(p.indexOf("\n") + 1) } : { name: "", text: p }));
  const read = parts.map((p) => parse(p.text, sep));
  const sheets = read.map(([head = [], ...body], i) => sheetOf(parts[i]!.name, head, body));
  opts?.onProgress?.(1);
  return {
    kind: "csv", sheets: parts.map((p) => ({ name: p.name })), sheet: async (i) => sheets[i]!,
    async save(changes: readonly SheetChanges[]) {
      const q = (v: string) => (v.includes(sep) || /["\n\r]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
      const out = read.map((rows, i) => {
        const next = rows.map((r) => [...r]);
        for (const c of changes.find((x) => x.sheet === i)?.cells ?? []) {
          while (next.length <= c.row + 1) next.push((rows[0] ?? []).map(() => ""));
          next[c.row + 1]![c.col] = c.text;
        }
        const body = next.map((r) => Array.from(r, (v) => q(v ?? "")).join(sep)).join("\n") + (rows.length ? "\n" : "");
        return parts.length > 1 ? `${parts[i]!.name}\n${body}` : body;
      });
      return new TextEncoder().encode(out.join("\f"));
    },
  };
}

export function withCells(sheet: FileSheet, cells: ReadonlyMap<string, string>): FileSheet {
  if (!cells.size) return sheet;
  let rows = sheet.rows;
  for (const k of cells.keys()) rows = Math.max(rows, Number(k.slice(0, k.indexOf(":"))) + 1);
  return { ...sheet, rows, text: (r, c) => cells.get(`${r}:${c}`) ?? (r < sheet.rows ? sheet.text(r, c) : ""), formula: (r, c) => (r < sheet.rows ? sheet.formula(r, c) : null) };
}

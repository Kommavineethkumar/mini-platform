// Parts for the tests that do not depend on the shared package: a "workbook" that is JSON with several sheets (a cell that begins
// with "=" is a formula), and a grid as small as the contract allows. CSV files go through whatever src/parts.ts points at.
import { TableError, type FileSheet, type RowSort, type SheetChanges, type TableFile } from "@mini/tables";
import { strFromU8, strToU8 } from "./bytes";

export type Book = Record<string, string[][]>;
export const book = (b: Book): string => JSON.stringify(b);

function sheetOf(name: string, [head = [], ...body]: string[][]): FileSheet {
  const text = (r: number, c: number) => body[r]?.[c] ?? "";
  return {
    name, rows: body.length, notes: [], whole: true, text, key: () => null, formulas: body.flat().some((v) => v.startsWith("=")),
    columns: head.map((h) => ({ name: h, kind: "text", adds: false, look: { prefix: "", suffix: "", decimals: 0, percent: false } })), formula: (r, c) => (text(r, c).startsWith("=") ? text(r, c).slice(1) : null),
  };
}
export async function openBook(bytes: Uint8Array): Promise<TableFile> {
  let read: Book;
  try { read = JSON.parse(strFromU8(bytes)) as Book; } catch { throw new TableError("damaged", "This workbook is damaged, so it could not be opened."); }
  const names = Object.keys(read);
  return {
    kind: "xlsx", sheets: names.map((name) => ({ name })), sheet: async (i) => sheetOf(names[i], read[names[i]]),
    async save(changes: readonly SheetChanges[]) {
      const next = structuredClone(read);
      for (const { sheet, cells } of changes) for (const { row, col, text } of cells) {
        if (text === "impossible") throw new TableError("cannot-save", "This cell is part of a merged block, so it could not be saved.");
        const rows = next[names[sheet]];
        while (rows.length <= row + 1) rows.push(rows[0].map(() => ""));
        rows[row + 1][col] = text;
      }
      return strToU8(JSON.stringify(next));
    },
  };
}

export function TestGrid(p: { sheet: FileSheet; rows: readonly number[]; sort: RowSort | null; onSort: (s: RowSort | null) => void; onEdit?: (r: number, c: number, t: string) => void; onAddRow?: () => void; rowLink?: (r: number) => { label: string; onOpen: () => void } | undefined; onColumn?: (c: number, a: HTMLElement) => void; lit?: ReadonlySet<number> }) {
  return <div>
    <table>
      <thead><tr>{p.sheet.columns.map((c, i) => <th key={i}><button type="button" onClick={() => p.onSort(p.sort?.column === i ? null : { column: i, down: false })}>{c.name}</button>{p.onColumn && <button type="button" aria-label={`More for ${c.name}`} onClick={(e) => p.onColumn?.(i, e.currentTarget)} />}</th>)}</tr></thead>
      <tbody>{p.rows.map((r) => <tr key={r} data-lit={p.lit?.has(r) || undefined}>{p.sheet.columns.map((_, c) => <td key={c}>{p.onEdit
        ? <input data-cell={`${r}:${c}`} value={p.sheet.text(r, c)} onChange={(e) => p.onEdit?.(r, c, e.currentTarget.value)} /> : p.sheet.text(r, c)}</td>)}</tr>)}</tbody>
    </table>
    {p.rows.map((r) => { const link = p.rowLink?.(r); return link && <button key={r} type="button" onClick={link.onOpen}>{`${link.label} (row ${r + 1})`}</button>; })}
    {p.onAddRow && <button type="button" onClick={p.onAddRow}>Add a row</button>}
  </div>;
}

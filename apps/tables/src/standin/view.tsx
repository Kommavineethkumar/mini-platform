// STAND-IN for @mini/tables/view, deleted when the real one is here (see ../parts.ts). A plain <table> of the first 500 rows.
import type { FileSheet, RowSort, Sheet } from "@mini/tables";
import { Button } from "@mini/kit";
import type { Ref } from "preact";
import { useImperativeHandle, useRef, useState } from "preact/hooks";
import "./view.css";

interface Handle { reveal(row: number, col?: number): void; focus(): void }

export function Grid(p: {
  sheet: Sheet | FileSheet; rows: readonly number[]; sort: RowSort | null; onSort: (s: RowSort | null) => void; name: string;
  lit?: ReadonlySet<number>; words?: string; onEdit?: (row: number, col: number, text: string) => void; onAddRow?: () => void;
  onColumn?: (col: number, anchor: HTMLElement) => void; gridRef?: { current: Handle | null };
}) {
  const [at, setAt] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const cell = (k: string) => box.current?.querySelector<HTMLElement>(`[data-cell="${k}"]`);
  useImperativeHandle(p.gridRef as Ref<Handle>, () => ({
    reveal: (r: number, c = 0) => { cell(`${r}:${c}`)?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, focus: () => { box.current?.querySelector<HTMLElement>("td button")?.focus(); },
  }), []);
  const next = (c: number): RowSort | null => (p.sort?.column !== c ? { column: c, down: false } : p.sort.down ? null : { column: c, down: true });
  return (
    <div class="si-grid" ref={box}>
      <table aria-label={p.name}>
        <thead><tr>{p.sheet.columns.map((col, c) => <th key={c} aria-sort={p.sort?.column === c ? (p.sort.down ? "descending" : "ascending") : "none"}><button type="button" onClick={() => p.onSort(next(c))}>{col.name}</button></th>)}</tr></thead>
        <tbody>{p.rows.slice(0, 500).map((r) => <tr key={r}>{p.sheet.columns.map((_, c) => {
          const k = `${r}:${c}`;
          return <td key={c}>{at === k
            ? <input ref={(el) => el?.focus()} defaultValue={p.sheet.text(r, c)} aria-label={`Row ${r + 1}, ${p.sheet.columns[c]!.name}`} onBlur={(e) => { setAt(""); if (e.currentTarget.value !== p.sheet.text(r, c)) p.onEdit?.(r, c, e.currentTarget.value); }}
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = p.sheet.text(r, c); e.currentTarget.blur(); } }} />
            : <button type="button" data-cell={k} onDblClick={() => p.onEdit && setAt(k)} onKeyDown={(e) => { if (e.key === "Enter" && p.onEdit) { e.preventDefault(); setAt(k); } }}>{p.sheet.text(r, c)}</button>}</td>;
        })}</tr>)}</tbody>
      </table>
      {p.onAddRow && <Button kind="ghost" icon="plus" size="sm" onClick={p.onAddRow}>Add a row</Button>}
    </div>
  );
}

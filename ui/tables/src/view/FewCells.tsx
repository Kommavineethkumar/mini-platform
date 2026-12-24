// Some rows of a table, small and only to look at: a preview of what will be added, or the rows behind a count.
import { useEffect, useState } from "preact/hooks";
import type { Column } from "../types";
import { oneLine } from "./gridMath";
import "./tables.css";
import "./match.css";

export interface FewColumn { name: string; kind?: Column["kind"]; /** It is not in the table yet. */ fresh?: boolean }
/** Rows drawn at first, and for every press for more. */
export const STEP = 50;

export function FewCells({ label, columns, rows, cell }: { label: string; columns: readonly FewColumn[]; rows: ArrayLike<number>; cell: (row: number, column: number) => string }) {
  const [most, setMost] = useState(STEP), shown = Array.from({ length: Math.min(most, rows.length) }, (_, i) => rows[i] ?? 0), left = rows.length - shown.length;
  useEffect(() => setMost(STEP), [rows]);
  return (
    <div class="tb-cells">
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls has to take the keyboard to be scrolled by it */}
      <div class="tb-cells-in" tabIndex={0} role="region" aria-label={label}>
        <table>
          <thead><tr>{columns.map((c, i) => <th key={i} scope="col" class={`${c.kind === "number" ? "n" : ""}${c.fresh ? " fresh" : ""}`} title={c.name}>{c.name}</th>)}</tr></thead>
          <tbody>{shown.map((r) => <tr key={r}>{columns.map((c, i) => { const text = cell(r, i); return <td key={i} class={`${c.kind === "number" ? "n" : ""}${c.fresh ? " fresh" : ""}`} title={text.length > 24 ? text.slice(0, 500) : undefined}>{oneLine(text, 120)}</td>; })}</tr>)}</tbody>
        </table>
      </div>
      {left > 0 && <button type="button" class="tb-quiet" onClick={() => setMost(most + STEP * 4)}>Show {Math.min(left, STEP * 4).toLocaleString("en-US")} more of {left.toLocaleString("en-US")}</button>}
    </div>
  );
}

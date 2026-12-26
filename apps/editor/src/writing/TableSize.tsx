// How large a new table is: a small field of cells, the ones up to the pointer lit. By key the arrows make it larger or smaller
// and Enter puts it in.
import { useState } from "preact/hooks";

const COLS = 8, ROWS = 6;
const COLUMNS = Array.from({ length: COLS }, (_, i) => i + 1), LINES = Array.from({ length: ROWS }, (_, i) => i + 1);

export function TableSize({ onPick }: { onPick: (cols: number, rows: number) => void }) {
  const [at, setAt] = useState({ cols: 3, rows: 2 }), words = `${at.cols} ${at.cols === 1 ? "column" : "columns"}, ${at.rows} ${at.rows === 1 ? "row" : "rows"}`;
  const key = (e: KeyboardEvent) => {
    const by = e.key === "ArrowRight" ? [1, 0] : e.key === "ArrowLeft" ? [-1, 0] : e.key === "ArrowDown" ? [0, 1] : e.key === "ArrowUp" ? [0, -1] : null;
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    setAt({ cols: Math.min(COLS, Math.max(1, at.cols + (by[0] ?? 0))), rows: Math.min(ROWS, Math.max(1, at.rows + (by[1] ?? 0))) });
  };
  /** The cell under the pointer, by where it is: the button is one, so a screen reader hears one size and not 48 cells. */
  const over = (e: PointerEvent | MouseEvent) => {
    const cell = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-c]") : null;
    if (cell) setAt({ cols: Number(cell.dataset.c), rows: Number(cell.dataset.r) });
  };
  return (
    <div class="md-size">
      <button type="button" autofocus class="md-size-field" aria-label={`Insert a table of ${words}`} onKeyDown={key} onPointerMove={over} onPointerDown={over} onClick={() => onPick(at.cols, at.rows)}>
        {LINES.map((r) => <span key={r} class="md-size-row">{COLUMNS.map((c) => <span key={c} data-c={c} data-r={r} class={`md-size-cell${c <= at.cols && r <= at.rows ? " on" : ""}`} />)}</span>)}
      </button>
      <p class="md-size-words" role="status">{words}</p>
    </div>
  );
}
TableSize.width = 220;

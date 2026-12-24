import type { ComponentChild } from "preact";
import { useMemo } from "preact/hooks";
import { changedParts, type DiffRow } from "./diff";

/** More rows than this are not drawn (a rewrite of a very long file); the note says so. */
const MAX_ROWS = 4000;

/** `act`: a button for the row at a place in `rows`, at the edge that stays in sight. */
export function DiffView({ rows, note, label, act }: { rows: DiffRow[]; note?: string; label: string; act?(row: number): ComponentChild }) {
  const shown = rows.length > MAX_ROWS ? rows.slice(0, MAX_ROWS) : rows;
  const parts = useMemo(() => changedParts(shown), [rows]);
  // The number columns are as wide as the longest number here, so a short file does not lose a third of a narrow window to them.
  const digits = useMemo(() => String(shown.reduce((most, r) => (r.kind === "gap" ? most : Math.max(most, r.a ?? 0, r.b ?? 0)), 0)).length, [rows]);
  return (
    <div class="diff" role="region" aria-label={label} tabIndex={0} style={{ "--digits": Math.max(2, digits) }}>
      {shown.map((r, i) => {
        if (r.kind === "gap") return <div key={i} class="dr gap"><span>{r.count.toLocaleString()} unchanged {r.count === 1 ? "line" : "lines"}</span></div>;
        const part = parts.get(i);
        return (
          <div key={i} class={`dr ${r.kind}`}>
            <span class="gut">
              <span class="ln" aria-hidden="true">{r.a ?? ""}</span><span class="ln" aria-hidden="true">{r.b ?? ""}</span>
              {r.kind === "ctx" ? <span class="sg" aria-hidden="true"> </span> : <span class="sg" role="img" aria-label={r.kind === "add" ? "Added" : "Removed"}>{r.kind === "add" ? "+" : "−"}</span>}
            </span>
            <span class="tx">{part ? <>{r.text.slice(0, part[0])}<span class="ch">{r.text.slice(...part)}</span>{r.text.slice(part[1])}</> : r.text}</span>
            {act?.(i)}
          </div>
        );
      })}
      {rows.length > MAX_ROWS && <div class="dr gap"><span>Only the first {MAX_ROWS.toLocaleString()} rows are shown.</span></div>}
      {note && <div class="dr gap"><span>{note}</span></div>}
    </div>
  );
}

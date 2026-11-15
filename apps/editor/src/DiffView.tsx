import type { DiffRow } from "./diff";

/** More rows than this are not drawn (a rewrite of a very long file); the note says so. */
const MAX_ROWS = 4000;

export function DiffView({ rows, note, label }: { rows: DiffRow[]; note?: string; label: string }) {
  const shown = rows.length > MAX_ROWS ? rows.slice(0, MAX_ROWS) : rows;
  return (
    <div class="diff" role="region" aria-label={label} tabIndex={0}>
      {shown.map((r, i) => r.kind === "gap"
        ? <div key={i} class="dr gap">{r.count.toLocaleString()} unchanged {r.count === 1 ? "line" : "lines"}</div>
        : (
          <div key={i} class={`dr ${r.kind}`}>
            <span class="ln" aria-hidden="true">{r.a ?? ""}</span><span class="ln" aria-hidden="true">{r.b ?? ""}</span>
            {r.kind === "ctx" ? <span class="sg" aria-hidden="true"> </span> : <span class="sg" role="img" aria-label={r.kind === "add" ? "Added" : "Removed"}>{r.kind === "add" ? "+" : "−"}</span>}
            <span class="tx">{r.text}</span>
          </div>
        ))}
      {rows.length > MAX_ROWS && <div class="dr gap">Only the first {MAX_ROWS.toLocaleString()} rows are shown.</div>}
      {note && <div class="dr gap">{note}</div>}
    </div>
  );
}

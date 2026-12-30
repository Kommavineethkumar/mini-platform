// A table in an answer. It stands there as it was written; a press on a heading puts the rows in order (once up, twice down, a third time
// back), and what else can be done with it is in three quiet buttons that come with the pointer or the keyboard.
import { Icon, IconButton, IconSwapButton } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { type Chart, chartOf } from "../../core/pieces/chart";
import { kindOf, type Order, ordered, plainRows, type Rows } from "../../core/pieces/table";
import { copyText } from "../copy";
import { tableTsv } from "../tableText";
import { ChartPiece, LazyPieceView } from "./ChartPiece";
import { choose, chosenFor } from "./host";
import "./pieces.css";

export interface Cell { raw: string; shown: ComponentChildren }
export interface TableGiven { head: readonly Cell[]; rows: readonly (readonly Cell[])[]; aligns: readonly (string | undefined)[]; title?: string; live?: boolean | undefined; inert?: boolean | undefined }

/** What a table is about: the heading over it, or a line that introduces it. */
function nameOver(box: Element | null, head: readonly string[]): string {
  const line = box?.previousElementSibling, own = line?.matches("h3,h4,h5,h6") ? line.textContent : line?.matches("p") && /[:：]\s*$/.test(line.textContent ?? "") ? (line.textContent ?? "").split(/(?<=[.!?])\s+/).pop() : "";
  const said = (own ?? "").replace(/[:：]\s*$/, "").replace(/\s+/g, " ").trim();
  return (said && said.length <= 70 ? said : head.filter(Boolean).slice(0, 3).join(", ")) || "Table";
}

export function TablePiece({ head, rows, aligns, title, live, inert }: TableGiven) {
  const plain = useMemo<Rows>(() => plainRows({ head: head.map((h) => h.raw), rows: rows.map((r) => r.map((c) => c.raw)) }), [head, rows]);
  // While it is written its text grows, so nothing is kept for it yet.
  const id = useMemo(() => (live ? "" : JSON.stringify(plain)), [plain, live]), was = useMemo(() => (id ? chosenFor(id) : {}), [id]);
  const [order, setOrder] = useState<Order | null>(was.order ?? null), [drawn, setDrawn] = useState(!!was.chart), [full, setFull] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const sort = order && order.column < plain.head.length ? order : null, places = useMemo(() => ordered(plain, sort), [plain, sort?.column, sort?.down]);
  const kinds = useMemo(() => plain.head.map((_, c) => kindOf(plain.rows.map((r) => r[c] ?? ""))), [plain]);
  const chart = useMemo<Chart | null>(() => (live ? null : chartOf(plain, title ? { title } : {})), [plain, title, live]);
  const several = rows.length > 1, side = (c: number) => ({ textAlign: (aligns[c] ?? (several && kinds[c] === "number" ? "right" : "left")) as "left" | "right" | "center" });
  const by = (c: number) => { const next = sort?.column !== c ? { column: c, down: false } : sort.down ? null : { column: c, down: true }; setOrder(next); if (id) choose(id, { order: next }); };
  const draw = (on: boolean) => { setDrawn(on); if (id) choose(id, { chart: on }); };
  const name = () => title || nameOver(box.current, plain.head);
  if (chart && drawn) return <div ref={box} class="pc-from-table"><ChartPiece chart={chart} id={`${id}:chart`} inert={inert} onTable={() => draw(false)} /></div>;
  return (
    <div ref={box} class="md-table-box" data-sorted={sort ? "" : undefined}>
      {title && <p class="pc-title" dir="auto">{title}</p>}
      <section class="md-table-wrap" tabIndex={0} aria-label={`Table: ${head.map((h) => h.raw).filter(Boolean).join(", ")}`}>
        <table class="md-table">
          <thead><tr>{head.map((h, c) => {
            const on = sort?.column === c ? (sort.down ? "descending" : "ascending") : undefined, called = plain.head[c] || `column ${c + 1}`;
            const next = on === "descending" ? "Back to the order of the answer" : `Sort by ${called}${on ? ", the other way round" : ""}`;
            // The words stay selectable. The native sort button is the Tab stop; when the heading itself has focus, its keys also sort.
            return (
              <th key={c} scope="col" aria-sort={on} class={`${h.raw.length <= 24 ? "short" : ""}${several ? " sorts" : ""}`} style={side(c)}
                tabIndex={several ? -1 : undefined}
                onClick={several ? (e) => { if (!(e.target as Element).closest("a,button") && !String(getSelection?.() ?? "")) by(c); } : undefined}
                onKeyDown={several ? (e) => {
                  if (e.target !== e.currentTarget || e.defaultPrevented || e.repeat || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
                  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); by(c); }
                } : undefined}>
                {h.shown}{several && <button type="button" class="pc-sort pc-off" aria-label={next} title={next} onClick={() => by(c)}><Icon name={on === "descending" ? "down" : "up"} size={11} /></button>}
              </th>
            );
          })}</tr></thead>
          <tbody>{places.map((i) => <tr key={i} data-row={i}>{head.map((_, c) => <td key={c} style={side(c)}>{rows[i]?.[c]?.shown}</td>)}</tr>)}</tbody>
        </table>
      </section>
      <div class="pc-tools md-table-tools pc-off">
        {chart && <IconButton icon="chart" size={14} label="Show as a chart" onClick={() => draw(true)} />}
        <IconSwapButton class="md-table-copy" icon="copy" activeIcon="check" label="Copy table" activeLabel="Copied" size={14} onClick={() => { const t = box.current?.querySelector("table"); return t ? copyText(tableTsv(t)) : false; }} />
        {several && !live && <IconButton icon="popout" size={14} label="Open full size" onClick={() => setFull(name())} />}
      </div>
      {full && <LazyPieceView rows={plain} chart={chart} name={full} start="table" order={sort} inert={inert} onClose={() => setFull("")} />}
    </div>
  );
}

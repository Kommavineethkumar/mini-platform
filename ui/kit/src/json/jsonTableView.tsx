/** biome-ignore-all lint/a11y/useSemanticElements: only the rows in sight are drawn, which a <table> cannot do; the ARIA grid pattern says the same */
/** biome-ignore-all lint/a11y/useFocusableInteractive: the ARIA grid pattern with aria-activedescendant: the grid takes the focus, its cells never do */
// A list of like objects as a table, in the outline's place. It is for reading across: a press on a cell goes back to that
// value in the outline. Only the rows in view are in the page.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon } from "../components";
import { Inside, type JsonMark, Mark, Simple, spoken } from "./jsonParts";
import { cellsOf, type JsonSort, nextJsonSort, sortTable, tableOf } from "./jsonTable";
import { countWords, holds, jsonKind, type JsonTree } from "./jsonTree";
import { useRowHeight, useRowWindow } from "./rowWindow";

export interface TableProps {
  t: JsonTree;
  node: number;
  id: string;
  label: string;
  words: string;
  hit: number;
  marks: { on: Map<number, JsonMark>; bad: Map<number, number> };
  /** The person's place: a cell, or a whole row. */
  sel: number;
  onSel(node: number): void;
  /** Go to this value in the outline. */
  onGo(node: number): void;
  onBack(): void;
  onCopy(what: "value" | "path"): void;
  onFind(): void;
}

export function JsonTableView(p: TableProps) {
  const { t, node, id } = p;
  const table = useMemo(() => tableOf(t, node), [t, node]);
  const [sort, setSort] = useState<JsonSort>(null);
  const rows = useMemo(() => sortTable(t, table, sort), [t, table, sort]);
  const box = useRef<HTMLDivElement>(null), probe = useRef<HTMLSpanElement>(null);
  const rowH = useRowHeight(probe), head = rowH + 4;
  const win = useRowWindow(box, rows.length, rowH, undefined, head);
  // Where the keyboard is: a row (-1 is the headings) and a column (-1 is the row's own number).
  const [at, setAt] = useState({ r: 0, c: 0 });
  const cols = table.columns.length;

  const place = (want: number): { r: number; c: number } | null => {
    let row = want, cell = -1;
    while (row > node && t.parent[row] !== node) { cell = row; row = t.parent[row]; }
    if (row <= node || t.parent[row] !== node) return null;
    const r = rows.indexOf(row);
    return r < 0 ? null : { r, c: cell < 0 ? -1 : cellsOf(t, table, row).indexOf(cell) };
  };
  const go = (r: number, c: number, centre = false) => {
    const next = { r: Math.max(-1, Math.min(rows.length - 1, r)), c: Math.max(-1, Math.min(cols - 1, c)) };
    setAt(next);
    if (next.r < 0) { p.onSel(node); return; }
    win.reveal(next.r, centre);
    const row = rows[next.r], cell = next.c < 0 ? row : cellsOf(t, table, row)[next.c];
    p.onSel(cell < 0 ? row : cell);
  };
  const show = (want: number, centre: boolean) => { const to = place(want); if (to) { setAt(to); win.reveal(to.r, centre); } };
  // It opens where the person was, and goes where a search found something.
  useLayoutEffect(() => { show(p.sel, true); box.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => { if (p.hit >= 0) show(p.hit, true); }, [p.hit]);
  // Sideways: the cell the keyboard is on is never half hidden, nor under the row's number.
  useLayoutEffect(() => {
    const el = box.current, cell = el?.querySelector<HTMLElement>("[data-on]");
    if (!el || !cell || cell.classList.contains("jv-rh")) return;
    const lead = el.querySelector<HTMLElement>(".jv-th.jv-rh")?.offsetWidth ?? 0, a = cell.offsetLeft, b = a + cell.offsetWidth;
    if (a - lead < el.scrollLeft) el.scrollLeft = a - lead; else if (b > el.scrollLeft + el.clientWidth) el.scrollLeft = Math.min(a - lead, b - el.clientWidth);
  }, [at.r, at.c]);

  const order = (c: number) => { setSort(nextJsonSort(sort, c)); setAt({ r: -1, c }); if (box.current) box.current.scrollTop = 0; };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
    if (mod && !e.altKey && key === "c") { if (!e.shiftKey && String(getSelection())) return; p.onCopy(e.shiftKey ? "path" : "value"); }
    else if (mod && !e.altKey && !e.shiftKey && key === "f") p.onFind();
    else if (e.altKey) return;
    else if (mod && (e.key === "Home" || e.key === "End")) go(e.key === "Home" ? 0 : rows.length - 1, e.key === "Home" ? 0 : cols - 1);
    else if (mod) return;
    else if (e.key === "ArrowDown") go(at.r + 1, at.c);
    else if (e.key === "ArrowUp") go(at.r - 1, at.c);
    else if (e.key === "ArrowLeft") go(at.r, at.c - 1);
    else if (e.key === "ArrowRight") go(at.r, at.c + 1);
    else if (e.key === "PageDown") go(at.r + win.page, at.c);
    else if (e.key === "PageUp") go(Math.max(0, at.r - win.page), at.c);
    else if (e.key === "Home") go(at.r, 0);
    else if (e.key === "End") go(at.r, cols - 1);
    else if (e.key === "Escape") p.onBack();
    else if (e.key === "/") p.onFind();
    else if (e.key === "Enter" || e.key === " ") { if (at.r < 0) { if (at.c >= 0) order(at.c); } else p.onGo(p.sel); }
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  const onClick = (e: MouseEvent) => {
    const el = e.target as Element, cell = el.closest<HTMLElement>("[data-n]");
    if (cell && String(getSelection()) === "") p.onGo(Number(cell.dataset.n));
  };

  const hit = p.hit >= 0 ? place(p.hit) : null;
  const sizes = table.columns.map((c) => `calc(${c.width}ch + var(--sp-6))`);
  const widthOf = (c: number) => ({ width: sizes[c] });
  const drawn = [];
  for (let r = win.from; r < win.to; r++) {
    const row = rows[r], cells = cellsOf(t, table, row), like = jsonKind(t, row) === "object", rowMark = p.marks.on.get(row);
    drawn.push(
      <div key={row} role="row" class="jv-tr" aria-rowindex={r + 2} style={{ top: win.top(r) + head, height: rowH }}>
        <div role="rowheader" id={`${id}-t${r}-n`} data-n={row} class="jv-td jv-rh" data-on={at.r === r && at.c < 0 ? "" : undefined} aria-label={spoken(t, row, rowMark)}>{rowMark && <Mark mark={rowMark} brief />}{t.parent[row] === 0 ? t.order[row] + 1 : t.order[row]}</div>
        {!like && <div role="gridcell" class="jv-td jv-odd" data-n={row} aria-colspan={cols}>{holds(t, row) ? <Inside t={t} node={row} /> : <Simple t={t} node={row} words={p.words} />}</div>}
        {like && table.columns.map((col, c) => {
          const cell = cells[c], mark = cell >= 0 ? p.marks.on.get(cell) : undefined, bad = cell >= 0 ? p.marks.bad.get(cell) ?? 0 : 0;
          return <div key={col.key} role="gridcell" id={`${id}-t${r}-${c}`} class={`jv-td${col.numeric ? " jv-n" : ""}`} data-n={cell >= 0 ? cell : undefined} data-on={at.r === r && at.c === c ? "" : undefined} data-hit={hit?.r === r && hit.c === c ? "" : undefined} style={widthOf(c)} aria-label={cell < 0 ? `${col.key}: nothing` : undefined}>
            {(mark || bad > 0) && <Mark mark={mark ?? { tone: "bad", text: `${bad} inside` }} brief />}
            {cell >= 0 && (holds(t, cell) ? <Inside t={t} node={cell} words={p.words} most={2} brief /> : <Simple t={t} node={cell} words={p.words} most={80} bare />)}
          </div>;
        })}
      </div>,
    );
  }
  const on = at.r < 0 ? `${id}-th-${at.c < 0 ? "n" : at.c}` : at.r >= win.from && at.r < win.to ? `${id}-t${at.r}-${at.c < 0 ? "n" : at.c}` : undefined;
  return <>
    <div class="jv-tbar">
      <Button size="sm" kind="ghost" icon="left" onClick={p.onBack}>Outline</Button>
      <span class="jv-count">{countWords(t, node)}{table.more > 0 ? `. The first ${cols} of ${cols + table.more} columns.` : ""}</span>
    </div>
    <span ref={probe} class="jv-probe" aria-hidden="true" />
    <div ref={box} class="jv-box jv-grid" role="grid" tabIndex={0} aria-label={p.label} aria-rowcount={rows.length + 1} aria-colcount={cols + 1} aria-activedescendant={on} onKeyDown={onKeyDown} onClick={onClick}>
      <div class="jv-in" role="presentation" style={{ height: win.height + head }}>
        <div class="jv-thead" role="row" aria-rowindex={1} style={{ height: head }}>
          <div class="jv-th jv-rh" role="columnheader" id={`${id}-th-n`} data-on={at.r < 0 && at.c < 0 ? "" : undefined}><span class="sr-only">Number</span></div>
          {table.columns.map((col, c) => {
            const by = sort?.column === c;
            return <div key={col.key} role="columnheader" id={`${id}-th-${c}`} class={`jv-th${col.numeric ? " jv-n" : ""}`} style={widthOf(c)} aria-sort={by ? (sort.down ? "descending" : "ascending") : "none"} data-on={at.r < 0 && at.c === c ? "" : undefined}>
              <button type="button" tabIndex={-1} title={by && sort.down ? "Back to the order in the file" : `Sort by ${col.key}${by ? ", the other way round" : ""}`} onClick={() => order(c)}><span class="ell">{col.key || "(no name)"}</span>{by && <Icon name={sort.down ? "down" : "up"} size={12} />}</button>
            </div>;
          })}
        </div>
        {drawn}
      </div>
    </div>
  </>;
}

/** biome-ignore-all lint/a11y/noNoninteractiveElementToInteractiveRole: a table that is gone about in by cells, as a grid is; its rows and headings stay those of a table */
/** biome-ignore-all lint/a11y/useSemanticElements: the same */
/** biome-ignore-all lint/a11y/noStaticElementInteractions: what is pressed and typed is heard once for all cells, which take the focus themselves */
/** biome-ignore-all lint/a11y/noInteractiveElementToNoninteractiveRole: the two rows that only hold the room of lines not drawn */
// The table of a summary: a real one, with its headings and totals in sight while the lines go by, and only the lines in sight drawn.
// One cell has the keyboard at a time; the arrows go from cell to cell, Enter presses it.
import { Icon } from "@mini/kit";
import type { Sheet } from "@mini/tables";
import type { Cross, CrossLine } from "@mini/tables/ask";
import { useLayoutEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { useRoom } from "../calendar/Weeks";
import { type Asked, byName, type Col, figureName, shades, type Shown, type Sort, titleOf } from "./asked";

/** Lines drawn past each edge, so that a quick turn of the wheel meets no gap. */
const PAST = 8;
/** How many letters wide a column of figures may be. */
const LEAST = 9, WIDEST = 24, NAME_LEAST = 14, NAME_WIDEST = 34;

export interface LinesProps {
  sheet: Sheet; asked: Asked; cross: Cross; cols: readonly Col[]; lines: readonly Shown[];
  onSort: (sort: Sort) => void; onFold: (line: CrossLine) => void;
  /** Shows the rows behind a cell in the table. */
  onRows: (line: CrossLine, col: Col) => void;
}

export function Lines({ sheet, asked, cross: x, cols, lines, onSort, onFold, onRows }: LinesProps) {
  const box = useRef<HTMLDivElement>(null), head = useRef<HTMLTableSectionElement>(null), foot = useRef<HTMLTableSectionElement>(null), say = useRef<HTMLParagraphElement>(null), room = useRoom(box);
  const [top, setTop] = useState(0), [high, setHigh] = useState(30), [, draw] = useReducer((n: number) => n + 1, 0), want = useRef(false);
  /** Where the keyboard is: -1 the headings, then the lines, then the totals. Column 0 names the line. */
  const [at, setAt] = useState({ r: 0, c: 0 });
  const many = x.ask.figures.length > 1 && !!x.ask.across, two = x.ask.rows.length > 1, last = lines.length, shade = useMemo(() => (asked.shade ? shades(x) : null), [asked.shade, x]);
  const here = { r: Math.min(at.r, last), c: Math.min(at.c, cols.length) };
  const headOf = (c: number): string => (c < 0 ? "Total" : x.acrossLabel(c)), nameOf = (col: Col): string => (!x.ask.across ? figureName(sheet, x.ask.figures[col.figure]) : many ? `${headOf(col.c)}, ${figureName(sheet, x.ask.figures[col.figure])}` : headOf(col.c));

  // As wide as what is in them, so that the columns stand still while the lines go by. The totals are the longest there are, most often.
  const wide = useMemo(() => cols.map((col) => {
    let n = many ? 0 : nameOf(col).length * 1.05 + 2;
    if (many) n = Math.min(16, figureName(sheet, x.ask.figures[col.figure]).length + 2);
    for (const l of [x.all, ...lines.slice(0, 300).map((s) => s.line)]) n = Math.max(n, x.cell(l, col.c, col.figure).shown.length + 1);
    return Math.max(LEAST, Math.min(WIDEST, n));
  }), [x, cols, lines]);
  const nameWide = useMemo(() => Math.max(NAME_LEAST, Math.min(NAME_WIDEST, ...[lines.slice(0, 500).reduce((n, { line }) => Math.max(n, line.label.length + (two ? 5 : 2)), asked.rows.map((b) => byName(sheet, b)).join(", ").length + 3)])), [lines, sheet]);

  useLayoutEffect(() => { const row = box.current?.querySelector<HTMLElement>("tbody tr[data-line]")?.offsetHeight; if (row && row !== high) setHigh(row); });
  const seen = room.h || 600, from = Math.max(0, Math.min(last - 1, Math.floor(top / high)) - PAST), to = Math.min(last, Math.ceil((top + seen) / high) + PAST);

  // ---- going about ---------------------------------------------------------------------------------------------
  const cellAt = (r: number, c: number) => box.current?.querySelector<HTMLElement>(`[data-r="${r}"][data-c="${c}"]`);
  const go = (r: number, c: number) => {
    const next = { r: Math.max(-1, Math.min(last, r)), c: Math.max(0, Math.min(cols.length, c)) }, el = box.current;
    if (el && next.r >= 0 && next.r < last) {
      const under = (head.current?.offsetHeight ?? 0) + (foot.current?.offsetHeight ?? 0), y = next.r * high;
      if (y < el.scrollTop) el.scrollTop = y; else if (el.clientHeight && y + high > el.scrollTop + el.clientHeight - under) el.scrollTop = y + high - el.clientHeight + under;
      setTop(el.scrollTop);
    }
    want.current = true;
    setAt(next); draw(0);
  };
  useLayoutEffect(() => {
    if (!want.current) return;
    const el = cellAt(here.r, here.c), b = box.current;
    if (!el || !b) return;
    want.current = false;
    el.focus({ preventScroll: true });
    if (here.c === 0) return;
    const cell = el.closest<HTMLElement>("th,td") ?? el, start = b.querySelector<HTMLElement>("thead .sum-name")?.offsetWidth ?? 0;
    if (cell.offsetLeft - start < b.scrollLeft) b.scrollLeft = cell.offsetLeft - start; else if (cell.offsetLeft + cell.offsetWidth > b.scrollLeft + b.clientWidth) b.scrollLeft = cell.offsetLeft + cell.offsetWidth - b.clientWidth;
  });
  const lineAt = (r: number): CrossLine | undefined => (r === last ? x.all : lines[r]?.line);
  const press = (r: number, c: number) => {
    if (r < 0) { const col = cols[c - 1]; sortBy(col); return; }
    const line = lineAt(r);
    if (!line) return;
    if (c === 0 && lines[r]?.open !== undefined) { onFold(line); return; }
    if (x.cell(line, c ? cols[c - 1].c : -1, 0).n) onRows(line, c ? cols[c - 1] : { c: -1, figure: 0 });
  };
  const s = asked.sort, sortOf = (col?: Col): "ascending" | "descending" | undefined => (!s || (col ? s.name || (s.figure ?? 0) !== col.figure || (s.across ?? null) !== (col.c < 0 ? null : x.acrossLabel(col.c)) : !s.name) ? undefined : s.down ? "descending" : "ascending");
  /** Figures start with the biggest, names with the first; pressed again it turns round. */
  const sortBy = (col?: Col) => { const now = sortOf(col), down = now ? now === "ascending" : !!col; onSort(col ? { across: col.c < 0 ? null : x.acrossLabel(col.c), figure: col.figure, down } : { name: true, down }); };
  const keys = (e: KeyboardEvent) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-r]");
    if (!t || e.altKey) return;
    const r = Number(t.dataset.r), c = Number(t.dataset.c), all = e.ctrlKey || e.metaKey, page = Math.max(1, Math.floor((seen - 2 * high) / high)), rtl = getComputedStyle(t).direction === "rtl" ? -1 : 1;
    const to: Record<string, [number, number]> = { ArrowDown: [all ? last : r + 1, c], ArrowUp: [all ? -1 : r - 1, c], ArrowRight: [r, all ? (rtl > 0 ? cols.length : 0) : c + rtl], ArrowLeft: [r, all ? (rtl > 0 ? 0 : cols.length) : c - rtl], Home: [all ? -1 : r, 0], End: [all ? last : r, cols.length], PageDown: [r + page, c], PageUp: [Math.max(r < 0 ? -1 : 0, r - page), c] };
    if (to[e.key]) { e.preventDefault(); go(...to[e.key]); } else if ((e.key === "Enter" || e.key === " ") && !all) { e.preventDefault(); press(r, c); }
  };

  /** All of a cell in words, under the table: a long name is cut in its column, never here. */
  const tell = (e: Event) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-r]");
    if (!t || !say.current) return;
    const r = Number(t.dataset.r), c = Number(t.dataset.c), line = lineAt(r), col = cols[c - 1], parent = line && line.b >= 0 ? x.first.find((l) => l.a === line.a)?.label : undefined, who = line ? (line.a < 0 ? "Everything" : [parent, line.label].filter(Boolean).join(", ")) : "";
    const cell = line && x.cell(line, col?.c ?? -1, col?.figure ?? 0);
    say.current.textContent = !line ? (col ? nameOf(col) : "") : !col ? `${who}: ${rows(line.n)}` : `${who}${x.ask.across && col.c >= 0 ? `, ${headOf(col.c)}` : ""}: ${cell?.n ? `${figureName(sheet, x.ask.figures[col.figure])} is ${cell.shown}, from ${rows(cell.n)}` : "no rows"}`;
  };

  // ---- drawing -------------------------------------------------------------------------------------------------
  const stop = (r: number, c: number) => ({ "data-r": r, "data-c": c, tabIndex: here.r === r && here.c === c ? 0 : -1 });
  const heading = (c: number, words: string, col?: Col) => { const way = sortOf(col); return <button type="button" class="sum-h" {...stop(-1, c)}><span data-cut-tip="">{words}</span>{way && <Icon name={way === "descending" ? "down" : "up"} size={12} />}</button>; };
  const figuresOf = (line: CrossLine, r: number) => cols.map((col, i) => {
    const v = x.cell(line, col.c, col.figure), deep = shade?.(line, col) ?? 0;
    return <td key={i} data-side={col.c < 0 || undefined} data-new={(many && col.figure === 0) || undefined} data-heat={deep ? Math.abs(deep) : undefined} data-under={deep < 0 || undefined} {...(v.n ? {} : { ...stop(r, i + 1), "data-none": "" })}>{v.n ? <button type="button" class="sum-n" {...stop(r, i + 1)}>{v.shown}</button> : <span class="sr-only">No rows</span>}</td>;
  });
  const named = asked.rows.map((b) => byName(sheet, b)).join(", ");
  return <>
    <div ref={box} class="sum-scroll" data-scrolls="" onScroll={(e) => setTop(e.currentTarget.scrollTop)} onKeyDown={keys} onFocusCapture={(e) => { const t = (e.target as HTMLElement).closest<HTMLElement>("[data-r]"); if (t) { const r = Number(t.dataset.r), c = Number(t.dataset.c); if (r !== here.r || c !== here.c) setAt({ r, c }); tell(e); } }} onPointerOver={tell}
      onClick={(e) => { const t = (e.target as HTMLElement).closest<HTMLElement>("[data-r]"); if (t) press(Number(t.dataset.r), Number(t.dataset.c)); }}>
      <table class="sum-table" role={two ? "treegrid" : "grid"} aria-rowcount={last + 2 + (many ? 1 : 0)} aria-colcount={cols.length + 1} style={{ "--name": `${nameWide}ch`, "--name-most": room.w ? `${Math.round(room.w * 0.46)}px` : "46vw", width: `calc(min(var(--name) + var(--sp-6), var(--name-most)) + ${wide.reduce((n, w) => n + w, 0).toFixed(2)}ch + ${wide.length} * var(--sp-6))` }}>
        <caption class="sr-only">{titleOf(sheet, asked)}. Enter on a figure shows its rows.</caption>
        <colgroup><col class="sum-c0" />{wide.map((n, i) => <col key={i} style={{ width: `calc(${n}ch + var(--sp-6))` }} />)}</colgroup>
        <thead ref={head}>
          {many && <tr aria-rowindex={1}><th class="sum-name" />{[...x.across, -1].map((c) => <th key={c} scope="colgroup" colSpan={x.ask.figures.length} data-new="" data-side={c < 0 || undefined} class="sum-over"><span data-cut-tip="">{headOf(c)}</span></th>)}</tr>}
          <tr aria-rowindex={many ? 2 : 1}><th class="sum-name" scope="col" aria-sort={sortOf() ?? "none"}>{heading(0, named)}</th>{cols.map((col, i) => <th key={i} scope="col" aria-sort={sortOf(col) ?? "none"} data-side={(col.c < 0 && !!x.ask.across) || undefined} data-new={(many && col.figure === 0) || undefined}>{heading(i + 1, many || !x.ask.across ? figureName(sheet, x.ask.figures[col.figure]) : headOf(col.c), col)}</th>)}</tr>
        </thead>
        <tbody>
          {from > 0 && <tr role="presentation" class="sum-gap"><td colSpan={cols.length + 1} style={{ height: from * high, padding: 0 }} /></tr>}
          {lines.slice(from, to).map(({ line, open }, i) => { const r = from + i, deep = line.b >= 0; return (
            <tr key={`${line.a}/${line.b}`} data-line="" data-first={(two && !deep) || undefined} aria-rowindex={r + 2 + (many ? 1 : 0)} {...(two ? { "aria-level": deep ? 2 : 1 } : {})} aria-expanded={open}>
              <th scope="row" class="sum-name" data-in={deep || undefined} data-apart={!x.kind(line) || undefined}><button type="button" class="sum-l" {...stop(r, 0)}>{two && !deep && <span class="sum-turn" data-open={open || undefined}>{open !== undefined && <Icon name="right" size={12} />}</span>}<span class="sum-lt" data-cut-tip="">{line.label}</span></button></th>
              {figuresOf(line, r)}
            </tr>); })}
          {to < last && <tr role="presentation" class="sum-gap"><td colSpan={cols.length + 1} style={{ height: (last - to) * high, padding: 0 }} /></tr>}
        </tbody>
        <tfoot ref={foot}><tr class="sum-all" aria-rowindex={last + 2 + (many ? 1 : 0)}><th scope="row" class="sum-name"><button type="button" class="sum-l" {...stop(last, 0)}><span class="sum-lt">Total</span></button></th>{figuresOf(x.all, last)}</tr></tfoot>
      </table>
    </div>
    <p ref={say} class="sum-say">Press a figure to see the rows it comes from.</p>
  </>;
}
const rows = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "row" : "rows"}`;

/** biome-ignore-all lint/a11y/useSemanticElements: only the rows and columns in sight are drawn, which a <table> cannot do; the ARIA grid pattern says the same */
/** biome-ignore-all lint/a11y/useFocusableInteractive: the ARIA grid pattern with aria-activedescendant: the grid takes the focus, its cells never do */
// Rows of a database: drawn only where they show, asked for in pages as they come into view. A cell that points to a row of
// another table can be pressed; so can the start of a row, which opens it.
import { Icon } from "@mini/kit";
import type { DbCell, DbColumn } from "@mini/types";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef } from "preact/hooks";
import { count } from "../logs/model";
import { type Look, lookOf, show } from "./cells";
import type { Pages } from "./pages";

export interface GridAt { top: number; left: number; row: number; col: number }
interface Props {
  pages: Pages;
  /** What the table says of its columns. A query's have only names. */
  columns: readonly Pick<DbColumn, "name" | "type" | "key">[];
  label: string;
  at: GridAt;
  onAt(): void;
  sort?: { column: string; down?: boolean } | null;
  onSort?: (column: string) => void;
  /** Where a column leads, in words ("customers"). */
  leads?: (column: string) => { to: string; guess: boolean } | undefined;
  onFollow?: (column: string, value: DbCell) => void;
  onOpen?: (row: number) => void;
  onCopy: () => void;
  onFind?: () => void;
  words?: string;
}

const OVER = 6;
const widthOf = (name: string, look: Look, texts: readonly string[], sign: number): number => {
  const longest = Math.max(name.length * 7.6 + 26 + sign, ...texts.map((t) => Math.min(t.length, 60) * 7.1 + 22 + sign));
  return Math.round(Math.min(look.is === "number" ? 200 : 340, Math.max(64, longest)));
};

export function RowsGrid({ pages, columns, label, at, onAt, sort, onSort, leads, onFollow, onOpen, onCopy, onFind, words }: Props) {
  const id = useId(), box = useRef<HTMLDivElement>(null), probe = useRef<HTMLSpanElement>(null);
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const size = useRef({ w: 0, h: 0, row: 30 });
  const sample = pages.sample, n = columns.length, total = pages.length;
  const looks = useMemo(() => columns.map((c, i) => lookOf(c, sample.map((r) => r[i] ?? null))), [columns, sample]);
  const edges = useMemo(() => {
    const out = [0];
    columns.forEach((c, i) => { out.push((out[i] ?? 0) + widthOf(c.name, looks[i] ?? { is: "text" }, sample.slice(0, 60).map((r) => show(r[i] ?? null, looks[i]).text), leads?.(c.name) ? 18 : 0)); });
    return out;
  }, [columns, sample, looks, leads]);
  const H = size.current.row, gut = Math.max(48, String(total).length * 8 + 28), wide = gut + (edges[n] ?? 0);

  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const next = { w: Math.min(el.clientWidth, window.innerWidth || 4000), h: Math.min(el.clientHeight, window.innerHeight || 2000), row: Math.round(probe.current?.offsetHeight || 30) }, was = size.current;
    if (next.w !== was.w || next.h !== was.h || next.row !== was.row) { size.current = next; draw(0); }
  }, []);
  useLayoutEffect(() => {
    measure();
    const el = box.current;
    if (el) { el.scrollTop = at.top; el.scrollLeft = at.left; }
    if (typeof ResizeObserver === "undefined" || !el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure, at]);

  const { w, h } = size.current, high = h || 600, broad = w || 1000;
  const from = Math.max(0, Math.floor(at.top / H) - OVER), to = Math.min(total, Math.ceil((at.top + high) / H) + OVER);
  const inSight = (i: number) => (edges[i + 1] ?? 0) + gut > at.left && (edges[i] ?? 0) < at.left + broad;
  let c1 = 0; while (c1 < n - 1 && !inSight(c1)) c1++;
  let c2 = c1; while (c2 < n - 1 && inSight(c2 + 1)) c2++;
  useEffect(() => { pages.need(from, to); }, [pages, from, to, pages.length]);

  const go = (row: number, col: number) => {
    at.row = Math.max(0, Math.min(total - 1, row)); at.col = Math.max(0, Math.min(n - 1, col));
    const el = box.current;
    if (el) {
      const y = at.row * H, left = edges[at.col] ?? 0, right = edges[at.col + 1] ?? 0;
      if (y < el.scrollTop) el.scrollTop = y; else if (y + 2 * H + 8 > el.scrollTop + high) el.scrollTop = y + 2 * H + 8 - high;
      if (left < el.scrollLeft) el.scrollLeft = left; else if (right + gut > el.scrollLeft + broad) el.scrollLeft = Math.min(left, right + gut - broad);
    }
    onAt(); draw(0);
  };
  const press = (row: number, col: number): boolean => {
    const name = columns[col]?.name ?? "", v = pages.row(row)?.[col] ?? null;
    if (!onFollow || v === null || !leads?.(name)) return false;
    onFollow(name, v);
    return true;
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.target !== box.current || e.isComposing) return;
    const mod = e.metaKey || e.ctrlKey, k = e.key, page = Math.max(1, Math.floor(high / H) - 2);
    const hold = () => { e.preventDefault(); e.stopPropagation(); };
    if (k.startsWith("Arrow") && !e.altKey) { hold(); const dr = k === "ArrowUp" ? -1 : k === "ArrowDown" ? 1 : 0, dc = k === "ArrowLeft" ? -1 : k === "ArrowRight" ? 1 : 0; go(at.row < 0 ? 0 : mod && dr ? (dr < 0 ? 0 : total - 1) : at.row + dr, mod && dc ? (dc < 0 ? 0 : n - 1) : at.row < 0 ? at.col : at.col + dc); }
    else if (k === "PageDown" || k === "PageUp") { hold(); go(at.row + (k === "PageDown" ? page : -page), at.col); }
    else if (k === "Home" || k === "End") { hold(); go(mod ? (k === "Home" ? 0 : total - 1) : at.row, k === "Home" ? 0 : n - 1); }
    else if (k === "Enter" && at.row >= 0) { hold(); if (e.shiftKey || !press(at.row, at.col)) onOpen?.(at.row); }
    else if (mod && k.toLowerCase() === "c" && at.row >= 0 && !window.getSelection()?.toString()) { hold(); onCopy(); }
    else if (k === "Escape" && at.row >= 0) { hold(); at.row = -1; onAt(); draw(0); }
    else if (k === "/" && onFind) { hold(); onFind(); }
  };
  const onClick = (e: MouseEvent) => {
    const el = e.target as Element, row = el.closest("[data-r]"), head = el.closest("[data-head]");
    if (head) { onSort?.(columns[Number(head.getAttribute("data-head"))]?.name ?? ""); return; }
    if (!row) return;
    const r = Number(row.getAttribute("data-r"));
    if (el.closest("[data-open]")) { onOpen?.(r); return; }
    const c = el.closest("[data-c]"), col = Number(c?.getAttribute("data-c") ?? at.col);
    if (el.closest("[data-go]") && press(r, col)) return;
    box.current?.focus({ preventScroll: true });
    go(r, col);
  };
  const onDouble = (e: MouseEvent) => { const row = (e.target as Element).closest("[data-r]"); if (row && !(e.target as Element).closest("[data-go]")) onOpen?.(Number(row.getAttribute("data-r"))); };

  const drawn: number[] = [];
  for (let i = from; i < to; i++) drawn.push(i);
  const cols: number[] = [];
  for (let c = c1; c <= c2 && c < n; c++) cols.push(c);
  const before = edges[c1] ?? 0;
  return (
    <div ref={box} class="db-grid" role="grid" aria-label={label} aria-rowcount={total + 1} aria-colcount={n} tabIndex={0} aria-activedescendant={at.row >= from && at.row < to ? `${id}-${at.row}-${at.col}` : undefined}
      onKeyDown={onKey} onClick={onClick} onDblClick={onDouble}
      onScroll={(e) => { at.top = e.currentTarget.scrollTop; at.left = e.currentTarget.scrollLeft; onAt(); draw(0); }}>
      <span ref={probe} class="db-probe" aria-hidden="true" />
      <div class="db-head" role="row" aria-rowindex={1} style={{ minWidth: wide }}>
        <span class="db-num" role="presentation" style={{ width: gut }} />
        <span role="presentation" style={{ flex: "none", width: before }} />
        {cols.map((c) => {
          const col = columns[c], on = sort && col && sort.column === col.name ? sort : null, words = <><span class="db-hname">{col?.name}</span>{on && <Icon name={on.down ? "down" : "up"} size={12} />}</>;
          return <span key={c} role="columnheader" aria-colindex={c + 1} aria-sort={on ? (on.down ? "descending" : "ascending") : undefined} class={`db-hcell${looks[c]?.is === "number" ? " n" : ""}`} style={{ width: (edges[c + 1] ?? 0) - (edges[c] ?? 0) }}>
            {onSort ? <button type="button" tabIndex={-1} data-head={c} title={`${col?.name}${col?.type ? ` · ${col.type.toLowerCase()}` : ""}${col?.key ? " · key" : ""}`}>{words}</button> : words}
          </span>;
        })}
      </div>
      <div class="db-rows" role="presentation" style={{ height: total * H, minWidth: wide }}>
        {drawn.map((r) => {
          const row = pages.row(r);
          return (
            <div key={r} class={`db-row${at.row === r ? " on" : ""}`} role="row" aria-rowindex={r + 2} aria-busy={row ? undefined : true} data-r={r} style={{ transform: `translateY(${r * H}px)`, minWidth: wide }}>
              <span class="db-num" role="rowheader" style={{ width: gut }}>{onOpen ? <button type="button" tabIndex={-1} class="db-open" data-open="" aria-label={`Open row ${count(r + 1)}`} title="Open this row"><span class="db-n">{count(r + 1)}</span><span class="db-chev"><Icon name="right" size={13} /></span></button> : <span class="db-n">{count(r + 1)}</span>}</span>
              <span role="presentation" style={{ flex: "none", width: before }} />
              {cols.map((c) => {
                const style = { width: (edges[c + 1] ?? 0) - (edges[c] ?? 0) };
                if (!row) return <span key={c} role="gridcell" class="db-cell" style={style}><span class="db-wait" /></span>;
                const v = row[c] ?? null, s = show(v, looks[c]), to = v !== null ? leads?.(columns[c]?.name ?? "") : undefined;
                const text = s.text.length > 200 ? s.text.slice(0, 200) : s.text;
                return (
                  <span key={c} id={`${id}-${r}-${c}`} role="gridcell" aria-colindex={c + 1} aria-selected={at.row === r && at.col === c} data-c={c} title={s.kept ? `Kept as ${s.kept}` : undefined}
                    class={`db-cell${looks[c]?.is === "number" ? " n" : ""}${s.tone ? ` ${s.tone}` : ""}${at.row === r && at.col === c ? " on" : ""}`} style={style}>
                    {s.picture && <img src={s.picture} alt="" />}
                    {to ? <button type="button" class="db-go" tabIndex={-1} data-go="" title={`Open this in ${to.to}${to.guess ? " (a guess from the names and values)" : ""}`}>{text}<Icon name="right" size={11} /></button> : <span class="db-t">{marked(text, words)}</span>}
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function marked(text: string, words: string | undefined) {
  if (!words) return text;
  const at = text.toLowerCase().indexOf(words.toLowerCase());
  return at < 0 ? text : <>{text.slice(0, at)}<mark>{text.slice(at, at + words.length)}</mark>{text.slice(at + words.length)}</>;
}

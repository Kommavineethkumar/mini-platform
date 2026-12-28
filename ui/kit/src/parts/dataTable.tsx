// DataTable: a table a person can put in order, choose rows in and page through. Eleven tables in the apps built the sorting by
// hand (`aria-sort` in moldable, files, editor, builder, teamboard, sysmon, notes and tables), each with its own button, arrow and
// rule for an empty cell. It is the kit's `Table` (one Tab stop, arrow keys, a wide table that scrolls in its own box) with:
//
//   sort       a column with `value` gets a button in its heading. The first press sorts it the way that is useful (`first`), the
//              next turns it round. Empty cells come last either way, equal rows keep their order, and "a10" follows "a9". Leave
//              `sort` out and the table keeps the order itself; give it with `onSort` to hold it in the app.
//   selection  `selection` adds a box to each row and one for all of them. Shift and a press takes every row between. While some
//              are chosen, a line above says how many, with the actions for them and Clear.
//   paging     `pageSize` shows that many rows and a line under them: which rows these are, and Previous and Next. Without it the
//              rows load ahead of the scroll, as in Table.
//   states     `loading` with no rows draws lines in the table's shape, and with rows keeps them. `error` says so with Try again.
//              `empty` is what stands there with no rows: a string, or an EmptyPanel of your own.
//   narrow     a column with `narrow: "hide"` leaves the table when its place is under 480 px. Say what it held in another cell.
import type { ComponentChildren, JSX, RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, Skeleton, Table } from "../components";
import { useListMotion } from "../listMotion";
import { EmptyPanel } from "./emptyState";
import "./dataTable.css";

export type SortValue = string | number | boolean | Date | null | undefined;
export interface TableSort { key: string; dir: "asc" | "desc" }

export interface DataColumn<T> {
  key: string;
  title: string;
  render?: (row: T) => ComponentChildren;
  /** What the column sorts by, and what the cell says without `render`. A column without it can't be sorted. */
  value?: (row: T) => SortValue;
  /** The way the first press sorts it. Default: "asc" for words, "desc" for `align: "right"` (the most first). */
  first?: TableSort["dir"];
  align?: "left" | "right" | "center";
  width?: number;
  /** Leaves the table where there is little room. */
  narrow?: "hide";
  class?: string;
  /** The heading is for a screen reader only (a column of buttons). */
  hideTitle?: boolean;
}

export interface DataTableProps<T> {
  /** What the table holds, for a screen reader: "Invoices". */
  label: string;
  columns: readonly DataColumn<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  /** The row that is open elsewhere. */
  current?: (row: T) => boolean;
  sort?: TableSort | null;
  /** The order at first, when the table keeps it itself. */
  defaultSort?: TableSort | null;
  onSort?: (sort: TableSort) => void;
  selection?: {
    keys: ReadonlySet<string>;
    onChange: (keys: Set<string>) => void;
    /** What a row is called on its box: "Select Rent". */
    name: (row: T) => string;
    /** Buttons for the chosen rows. */
    actions?: ComponentChildren;
  };
  pageSize?: number;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  empty?: string | JSX.Element;
  compact?: boolean;
  class?: string;
}

const words = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const none = (v: SortValue) => v === null || v === undefined || v === "" || (typeof v === "number" && Number.isNaN(v)) || (v instanceof Date && Number.isNaN(v.getTime()));

/** `rows` in the order of `sort`: empty values last either way, equal ones as they stood. */
export function sortedRows<T>(rows: readonly T[], columns: readonly DataColumn<T>[], sort: TableSort | null | undefined): T[] {
  const value = sort && columns.find((c) => c.key === sort.key)?.value;
  if (!sort || !value) return [...rows];
  const way = sort.dir === "asc" ? 1 : -1;
  return rows.map((row, at) => ({ row, at, v: value(row) })).sort((a, b) => {
    const x = none(a.v), y = none(b.v);
    if (x || y) return x && y ? a.at - b.at : x ? 1 : -1;
    const by = typeof a.v === "string" || typeof b.v === "string" ? words.compare(String(a.v), String(b.v)) : Number(a.v) - Number(b.v);
    return way * by || a.at - b.at;
  }).map((r) => r.row);
}

/** The order after a press on the heading of `column`. */
export function nextTableSort<T>(now: TableSort | null | undefined, column: DataColumn<T>): TableSort {
  if (now?.key === column.key) return { key: column.key, dir: now.dir === "asc" ? "desc" : "asc" };
  return { key: column.key, dir: column.first ?? (column.align === "right" ? "desc" : "asc") };
}

const said = (v: SortValue): string => (none(v) ? "" : v instanceof Date ? v.toLocaleDateString() : typeof v === "boolean" ? (v ? "Yes" : "No") : typeof v === "number" ? v.toLocaleString() : String(v));

/** The box of a row, and of all of them: a real checkbox that can also stand half way. */
function PickBox({ on, some, label, onPick }: { on: boolean; some?: boolean; label: string; onPick: (on: boolean, range: boolean) => void }) {
  const box = useRef<HTMLInputElement>(null), range = useRef(false);
  useEffect(() => { if (box.current) box.current.indeterminate = !!some && !on; }, [some, on]);
  const drawn = on || !!some;
  return (
    // The press is for the box alone: it must not open the row, nor select text between two rows when Shift is down.
    // biome-ignore lint/a11y/noStaticElementInteractions: nothing is offered here, the row's own press is only held back
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above, the checkbox inside has the keys
    <span class="mini-dt-pick" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}>
      <label class="mini-check">
        <input ref={box} type="checkbox" checked={on} aria-label={label}
          onClick={(e) => { range.current = e.shiftKey; }}
          onChange={(e) => { onPick(e.currentTarget.checked, range.current); range.current = false; }} />
        <span class="box" aria-hidden="true" data-checked={drawn ? "" : undefined}>{drawn && <Icon name={on ? "check" : "minus"} size={11} />}</span>
      </label>
    </span>
  );
}

export function DataTable<T>(p: DataTableProps<T>) {
  const { columns, rows, rowKey, selection, pageSize } = p;
  const [own, setOwn] = useState<TableSort | null>(p.defaultSort ?? null);
  const sort = p.sort === undefined ? own : p.sort;
  const [page, setPage] = useState(0);
  const last = useRef<string | null>(null);
  const body = useRef<HTMLTableSectionElement>(null) as RefObject<HTMLTableSectionElement>;
  const box = useRef<HTMLDivElement>(null);

  const all = useMemo(() => sortedRows(rows, columns, sort), [rows, columns, sort?.key, sort?.dir]);
  const pages = pageSize ? Math.max(1, Math.ceil(all.length / pageSize)) : 1;
  // Fewer rows than before (a filter, a delete): the last page there is, not an empty one.
  const at = Math.min(page, pages - 1);
  const from = pageSize ? at * pageSize : 0;
  const shown = pageSize ? all.slice(from, from + pageSize) : all;
  useListMotion(body, shown.map(rowKey), { view: `${sort?.key ?? ""}/${sort?.dir ?? ""}/${at}` });

  const press = (c: DataColumn<T>) => {
    const next = nextTableSort(sort, c);
    setPage(0);
    if (p.sort === undefined) setOwn(next);
    p.onSort?.(next);
  };
  const go = (to: number) => {
    setPage(to);
    // At an end the pressed button goes off, and focus must not fall out of the page with it.
    if (to > 0 && to < pages - 1) return;
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-dt="${to <= 0 ? "next" : "prev"}"] button`)?.focus());
  };

  if (p.error && !rows.length) return <EmptyPanel class={p.class} kind="error" title={p.error} action={p.onRetry && { label: "Try again", icon: "refresh", onClick: p.onRetry }} />;
  if (p.loading && !rows.length) return (
    <div class={`mini-dt${p.class ? ` ${p.class}` : ""}`} role="status" aria-label={`Loading ${p.label}`}>
      <div class="mini-dt-wait" aria-hidden="true">
        {[62, 48, 71, 55, 66].map((w) => <div key={w}>{columns.slice(0, 4).map((c, i) => <span key={c.key} data-narrow={c.narrow}><Skeleton width={`${i ? w * 0.7 : w}%`} /></span>)}</div>)}
      </div>
    </div>
  );
  if (!rows.length) return typeof p.empty === "object" ? p.empty : <EmptyPanel class={p.class} announce title={p.empty ?? "Nothing here yet"} />;

  const keys = selection?.keys;
  // Only rows that are still here count: a row that left the list can't be acted on.
  const chosen = keys ? all.filter((r) => keys.has(rowKey(r))).length : 0;
  const onPage = keys ? shown.filter((r) => keys.has(rowKey(r))).length : 0;
  const change = (these: readonly T[], on: boolean, anchor: string | null) => {
    if (!selection) return;
    const next = new Set(selection.keys);
    for (const r of these) if (on) next.add(rowKey(r)); else next.delete(rowKey(r));
    last.current = anchor;
    selection.onChange(next);
  };
  const pickOne = (row: T, on: boolean, range: boolean) => {
    const a = range && last.current !== null ? shown.findIndex((r) => rowKey(r) === last.current) : -1, b = shown.indexOf(row);
    change(a < 0 ? [row] : shown.slice(Math.min(a, b), Math.max(a, b) + 1), on, rowKey(row));
  };

  const cols = columns.map((c) => {
    const on = sort?.key === c.key, sortable = !!c.value && !c.hideTitle;
    const way = on && sort ? sort.dir : nextTableSort(null, c).dir;
    return {
      key: c.key, width: c.width, align: c.align,
      class: [c.class, c.narrow && "mini-dt-low"].filter(Boolean).join(" ") || undefined,
      sort: sortable ? (!on ? "none" as const : way === "asc" ? "ascending" as const : "descending" as const) : undefined,
      title: (c.hideTitle ? <span class="sr-only">{c.title}</span> : !sortable ? c.title : (
        <button type="button" class="mini-dt-sort" data-on={on ? "" : undefined} data-side={c.align} onClick={() => press(c)}>
          <span>{c.title}</span><span class="mini-dt-way" aria-hidden="true"><Icon name={way === "asc" ? "up" : "down"} size={12} /></span>
        </button>
      )) as ComponentChildren,
      render: c.render ?? ((row: T): ComponentChildren => said(c.value?.(row))),
    };
  });
  if (selection) cols.unshift({
    key: "mini-dt-pick", width: 32, align: undefined, class: "mini-dt-boxes", sort: undefined,
    title: <PickBox on={onPage === shown.length} some={onPage > 0} label={pages > 1 ? "Select every row on this page" : "Select every row"} onPick={(on) => change(shown, on, null)} />,
    render: (row: T) => <PickBox on={!!keys?.has(rowKey(row))} label={`Select ${selection.name(row)}`} onPick={(on, range) => pickOne(row, on, range)} />,
  });

  return (
    <div ref={box} class={`mini-dt${p.class ? ` ${p.class}` : ""}`} aria-busy={p.loading ? "true" : undefined}>
      {p.error && <div class="mini-dt-stale" role="alert"><span>{p.error}</span>{p.onRetry && <Button size="sm" onClick={p.onRetry}>Try again</Button>}</div>}
      {selection && (
        <div class="mini-dt-chosen" data-on={chosen ? "" : undefined}>
          <span role="status">{chosen ? `${chosen.toLocaleString()} selected` : ""}</span>
          {chosen > 0 && <>{selection.actions}<Button size="sm" kind="ghost" onClick={() => { last.current = null; selection.onChange(new Set()); box.current?.querySelector<HTMLElement>(".mini-dt-pick input")?.focus(); }}>Clear</Button></>}
        </div>
      )}
      <Table label={p.label} columns={cols} rows={shown} rowKey={rowKey} compact={p.compact} onRowClick={p.onRowClick} bodyRef={body}
        chunkSize={pageSize ? 0 : undefined} resetKey={`${sort?.key}/${sort?.dir}`} selected={p.current}
        rowAttrs={(r) => ({ "data-flip-key": rowKey(r), "data-picked": keys?.has(rowKey(r)) ? "" : undefined, ...(p.current?.(r) ? { "aria-current": "true" as const } : {}) })} />
      {pageSize !== undefined && all.length > pageSize && (
        <div class="mini-dt-pages">
          <span role="status">{`${(from + 1).toLocaleString()} to ${(from + shown.length).toLocaleString()} of ${all.length.toLocaleString()}`}</span>
          <span data-dt="prev"><IconButton icon="left" label="Previous rows" disabled={at === 0} onClick={() => go(at - 1)} /></span>
          <span data-dt="next"><IconButton icon="right" label="Next rows" disabled={at >= pages - 1} onClick={() => go(at + 1)} /></span>
        </div>
      )}
    </div>
  );
}

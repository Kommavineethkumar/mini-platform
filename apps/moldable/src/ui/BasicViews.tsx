// The five views that need no drawing: text, code, list, table and tree. Composite widgets use one tab stop and arrow keys.
import type { ComponentChildren, Ref } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Field, Icon } from "@mini/kit";
import { cellBar, compareCells, groupName, groupRuns, groupSize, inOrder } from "../core/molds";
import { columnFoot } from "../core/columnFoot";
import { writtenDays } from "../core/writtenDays";
import { shownDate } from "../core/shownDate";
import { rowsWith } from "../core/tableText";
import { preview, typeName, type Row, type Tone, type TreeNode, type ViewSpec } from "../core/views";
import { useHeadInSight } from "./headInSight";
import { LIMIT, press, useLimit, useRoving } from "./lists";

export type Inspect = (value: unknown, label: string) => void;
type Spec<K extends ViewSpec["kind"]> = Extract<ViewSpec, { kind: K }>;

/** Text kept as typed, in a box the keyboard can scroll. */
function Kept(p: { class: string; label: string; box?: Ref<HTMLPreElement>; children: ComponentChildren }) {
  return <pre ref={p.box} class={p.class} role="region" aria-label={p.label} tabIndex={0}>{p.children}</pre>;
}

export function TextView({ text }: Spec<"text">) {
  return <Kept class="mo-text" label="Text">{text}</Kept>;
}

export function CodeView({ source, line }: Spec<"code">) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => { ref.current?.querySelector("[aria-current]")?.scrollIntoView?.({ block: "center" }); }, [source, line]);
  return (
    <Kept box={ref} class="mo-code" label="Code">
      {source.split("\n").map((text, i) => (
        <span class="mo-line" aria-current={i + 1 === line ? "true" : undefined}>
          <span class="mo-gutter" aria-hidden="true">{i + 1 === line && <Icon name="warn" size={12} />}</span>
          {text || " "}
        </span>
      ))}
    </Kept>
  );
}

export function ListView({ rows, onInspect }: { rows: Row[]; onInspect: Inspect }) {
  const { limit, more } = useLimit();
  const roving = useRoving(Math.min(limit, rows.length), '[role="option"]');
  if (!rows.length) return <p class="mo-note">Nothing to show.</p>;
  return (
    <>
      <div role="listbox" aria-label="Items" class="mo-list" onKeyDown={roving.onKeyDown}>
        {rows.slice(0, limit).map((row, i) => (
          <div role="option" aria-selected="false" class={`mo-row${toneClass(row.tone)}`} {...roving.item(i)} {...press(() => onInspect(row.value, row.label))}>
            {row.note && <RowNote tone={row.tone} note={row.note} />}
            <span class="mo-cell">{row.label}</span>
            {row.detail && <span class="mo-detail">{row.detail}</span>}
          </div>
        ))}
      </div>
      {more(rows.length)}
    </>
  );
}

const toneClass = (tone?: Tone): string => (tone ? ` mo-tone mo-tone-${tone}` : "");

/**
 * A cell as a table draws it: a column drawn as bars (a change made by talking) gets a small bar before its number. The bar is
 * only drawing; the number stays as text, so it reads the same without the bar.
 */
export function Cell({ table, column, cell }: { table: Pick<Spec<"table">, "bars">; column: string; cell: string }) {
  const share = table.bars?.length ? cellBar(table, column, cell) : undefined;
  if (share === undefined) {
    const day = shownDate(cell);
    return day ? <span title={cell}>{day}</span> : <>{cell}</>;
  }
  return (
    <span class="mo-cellbar">
      <span class="mo-cellbar-track" aria-hidden="true"><span class="mo-cellbar-fill" style={{ inlineSize: `${Math.round(share * 1000) / 10}%` }} /></span>
      <span class="mo-cellbar-n">{cell}</span>
    </span>
  );
}

/** Which columns hold numbers: they read down their right edge, the name above it. */
export const numberColumns = ({ columns, rows }: Pick<Spec<"table">, "columns" | "rows">): boolean[] => columns.map((_, i) => {
  const cells = rows.slice(0, 50).map((r) => r.cells[i] ?? "").filter(Boolean);
  return cells.length > 0 && cells.every((c) => /^-?[\d.,]*\d$/.test(c));
});

/** A table this long gets a search field over it. */
const FILTER_FROM = 8;

/**
 * `groupBy`: rows grouped by a change made by talking, each group under a header with its value and its count. `bars`: number
 * columns drawn as small bars in their cells. `shownRows` is told which rows are in it now, in order, for "Copy as a table". `max`: a glance at
 * the first rows, without the search.
 */
const count = (n: number): string => n.toLocaleString("en-US");

export function TableView({ columns, rows: every, groupBy, groups, bars, onInspect, shownRows, max }: Spec<"table"> & { onInspect: Inspect; max?: number; shownRows?: { current?: Spec<"table">["rows"] } }) {
  const [query, setQuery] = useState("");
  const rows = useMemo(() => rowsWith(every, query), [every, query]);
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const { limit, more } = useLimit();
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const of = (r: Spec<"table">["rows"][number]) => r.cells[sort.col] ?? "", days = writtenDays(every.map(of).filter(Boolean));
    const byCell = days ? [...rows].sort((a, b) => sort.dir * compareCells(of(a) && days(of(a)), of(b) && days(of(b)))) : inOrder(rows, of, sort.dir);
    if (groupBy === undefined) return byCell;
    // A grouped table sorts within each group: the groups keep their order.
    const order = new Map<string, number>();
    for (const r of rows) if (!order.has(r.group ?? "")) order.set(r.group ?? "", order.size);
    return byCell.map((r, k) => ({ r, k })).sort((a, b) => (order.get(a.r.group ?? "") ?? 0) - (order.get(b.r.group ?? "") ?? 0) || a.k - b.k).map((x) => x.r);
  }, [rows, every, sort, groupBy]);
  useEffect(() => {
    if (shownRows) shownRows.current = sorted;
    return () => { if (shownRows) shownRows.current = undefined; };
  }, [shownRows, sorted]);
  const roving = useRoving(Math.min(max ?? limit, rows.length), "tbody tr.mo-item"), { box, toFirst } = useHeadInSight();
  const cycle = (col: number) => { setSort(sort?.col !== col ? { col, dir: 1 } : sort.dir === 1 ? { col, dir: -1 } : null); toFirst(); };
  const shown = sorted.slice(0, max ?? limit);
  const nums = useMemo(() => numberColumns({ columns, rows: every }), [columns, every]);
  // The column it is sorted by is the one the person looks at. A search narrows what is counted.
  const foot = useMemo(() => (sort && max === undefined ? columnFoot(columns[sort.col] ?? "", rows, sort.col) : null), [sort, max, columns, rows]);
  const line = (row: Spec<"table">["rows"][number], i: number) => (
    <tr {...roving.item(i)} class={`mo-item${toneClass(row.tone)}`} {...press(() => onInspect(row.value, row.cells[0] ?? ""))}>
      {row.cells.map((cell, k) => <td class={nums[k] ? "mo-num" : undefined}>{k === 0 && row.note && <RowNote tone={row.tone} note={row.note} />}<Cell table={{ bars }} column={columns[k] ?? ""} cell={cell} /></td>)}
    </tr>
  );
  let at = 0;
  return (
    <>
      {max === undefined && every.length >= FILTER_FROM && (
        <div class="mo-find">
          <Field placeholder="Search rows" icon="search" value={query} onInput={setQuery} />
          <span class="mo-find-n" role="status">{!query.trim() ? `${count(every.length)} rows` : rows.length ? `${count(rows.length)} of ${count(every.length)} rows` : "No matches"}</span>
        </div>
      )}
      <div class="mo-scroll" ref={box}>
        <table class="tbl mo-table" onKeyDown={roving.onKeyDown}>
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th class={nums[i] ? "mo-num" : undefined} aria-sort={sort?.col !== i ? undefined : sort.dir === 1 ? "ascending" : "descending"}>
                  <button type="button" class="mo-sort" onClick={() => cycle(i)}>{c}{sort?.col === i && <Icon name={sort.dir === 1 ? "up" : "down"} size={12} />}</button>
                </th>
              ))}
            </tr>
          </thead>
          {groupBy === undefined ? <tbody>{shown.map((row, i) => line(row, i))}</tbody> : groupRuns(shown).map((run) => {
            const start = at;
            at += run.rows.length;
            const size = groupSize({ kind: "table", columns, rows, groupBy, groups: query.trim() ? undefined : groups }, run.key, run.rows.length);
            return (
              <tbody class="mo-group">
                <GroupHead columns={columns.length} groupBy={groupBy} name={run.key} size={size} />
                {run.rows.map((row, j) => line(row, start + j))}
              </tbody>
            );
          })}
        </table>
        {/* In the box, so that a wide table, which scrolls there, brings its next rows when its end comes near. */}
        {max === undefined && more(rows.length)}
      </div>
      {foot && <p class="mo-foot">{foot}</p>}
    </>
  );
}

/** The header over a group of rows: the column and value it groups by, and how many rows it holds. */
export function GroupHead({ columns, groupBy, name, size }: { columns: number; groupBy: string; name: string; size: number }) {
  return (
    <tr class="mo-group-head">
      <th scope="rowgroup" colSpan={columns}>
        <span class="mo-group-name">{groupBy}: {groupName(name)}</span>
        <span class="mo-group-count">{size === 1 ? "1 row" : `${count(size)} rows`}</span>
      </th>
    </tr>
  );
}

/** The word a marked row carries with its colour (colour is never the only sign). */
export function RowNote({ tone, note }: { tone?: Tone; note: string }) {
  return <span class="mo-row-note"><Icon name={tone === "ok" ? "check" : "warn"} size={12} />{note}</span>;
}

interface TreeRow { node: TreeNode; level: number; parent: number }

/**
 * `grid`: the Raw view, drawn as a treegrid with name, value and type columns (its labels read `name: value`). `open`: how many
 * levels start open (a change made by talking); opening stops once a screenful of rows is shown, so a big tree stays cheap.
 */
export function TreeView({ roots, open: depth = 0, onInspect, grid }: Spec<"tree"> & { onInspect: Inspect; grid?: boolean }) {
  const kids = useRef(new Map<TreeNode, TreeNode[]>());
  const children = (n: TreeNode): TreeNode[] => {
    if (!kids.current.has(n)) {
      try { kids.current.set(n, n.children?.() ?? []); } catch { kids.current.set(n, []); }
    }
    return kids.current.get(n)!;
  };
  const opened = (): Set<TreeNode> => {
    const out = new Set<TreeNode>();
    let count = 0;
    const walk = (nodes: TreeNode[], level: number) => {
      for (const n of nodes) {
        if (++count > LIMIT) return;
        if (level <= depth && n.children) { out.add(n); walk(children(n), level + 1); }
      }
    };
    if (depth > 0) walk(roots, 1);
    return out;
  };
  const [open, setOpen] = useState<ReadonlySet<TreeNode>>(opened);
  const seeded = useRef({ roots, depth });
  useEffect(() => {
    if (seeded.current.roots === roots && seeded.current.depth === depth) return;
    seeded.current = { roots, depth };
    setOpen(opened());
  }, [roots, depth]);
  const { limit, more } = useLimit();
  // Walk only what is visible, and stop one row past the limit: a node can have a huge number of children.
  const rows: TreeRow[] = [];
  const walk = (nodes: TreeNode[], level: number, parent: number) => {
    for (const node of nodes) {
      if (rows.length > limit) return;
      rows.push({ node, level, parent });
      if (open.has(node)) walk(children(node), level + 1, rows.length - 1);
    }
  };
  walk(roots, 1, -1);
  const shown = rows.slice(0, limit);
  const roving = useRoving(shown.length, '[role="treeitem"],[role="row"]');
  const toggle = (n: TreeNode, on: boolean) => setOpen(new Set(on ? [...open, n] : [...open].filter((x) => x !== n)));
  const onKey = (e: KeyboardEvent, r: TreeRow) => {
    const expandable = !!r.node.children;
    const items = [...(e.currentTarget as HTMLElement).parentElement!.querySelectorAll<HTMLElement>('[role="treeitem"],[role="row"]')];
    const i = items.indexOf(e.currentTarget as HTMLElement);
    if (e.key === "Enter") onInspect(r.node.value, paneName(r.node));
    else if (e.key === " " && expandable) toggle(r.node, !open.has(r.node));
    else if (e.key === "ArrowRight" && expandable && !open.has(r.node)) toggle(r.node, true);
    else if (e.key === "ArrowRight" && open.has(r.node)) items[i + 1]?.focus();
    else if (e.key === "ArrowLeft" && open.has(r.node)) toggle(r.node, false);
    else if (e.key === "ArrowLeft") items[r.parent]?.focus();
    else return;
    e.preventDefault();
  };
  if (!roots.length) return <p class="mo-note">Nothing to show.</p>;
  return (
    <>
      <div role={grid ? "treegrid" : "tree"} aria-label={grid ? "Properties" : "Tree"} class={`mo-tree${grid ? " grid" : ""}`} onKeyDown={roving.onKeyDown}>
        {shown.map((r, i) => {
          const expandable = !!r.node.children;
          const isOpen = open.has(r.node);
          return (
            <div role={grid ? "row" : "treeitem"} aria-level={r.level} aria-expanded={expandable ? isOpen : undefined} class={`mo-row${toneClass(r.node.tone)}`}
              style={`--level:${r.level - 1}`} {...roving.item(i)} onKeyDown={(e) => onKey(e, r)}
              onClick={(e) => ((e.target as HTMLElement).closest(".mo-chevron") && expandable ? toggle(r.node, !isOpen) : onInspect(r.node.value, paneName(r.node)))}>
              <span role={grid ? "gridcell" : undefined} class="mo-cell mo-name">
                <span class="mo-chevron">{expandable && <Icon name={isOpen ? "down" : "right"} size={12} />}</span>
                {r.node.note && <RowNote tone={r.node.tone} note={r.node.note} />}
                {r.node.label}{!grid && r.node.detail !== undefined && <span class="mo-detail">{r.node.detail}</span>}
              </span>
              {grid && <span role="gridcell" class="mo-cell mo-detail">{r.node.detail}</span>}
              {grid && <span role="gridcell" class="mo-cell mo-detail">{typeName(r.node.value)}</span>}
            </div>
          );
        })}
      </div>
      {more(rows.length)}
    </>
  );
}

const paneName = (n: TreeNode): string => (n.detail === undefined ? n.label : `${n.label}: ${n.detail}`);

/** Name → value pairs (variables, locals) as a list view spec. */
export function namedValues(values: Record<string, unknown>): ViewSpec {
  return { kind: "list", rows: Object.entries(values).map(([label, value]) => ({ label, detail: preview(value), value })) };
}

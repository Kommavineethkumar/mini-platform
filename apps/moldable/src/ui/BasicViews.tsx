// The five views that need no drawing: text, code, list, table and tree. Composite widgets use one tab stop and arrow keys.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { preview, typeName, type Row, type TreeNode, type ViewSpec } from "../core/views";
import { press, useLimit, useRoving } from "./lists";

export type Inspect = (value: unknown, label: string) => void;
type Spec<K extends ViewSpec["kind"]> = Extract<ViewSpec, { kind: K }>;

export function TextView({ text }: Spec<"text">) {
  return <pre class="mo-text" role="region" aria-label="Text" tabIndex={0}>{text}</pre>;
}

export function CodeView({ source, line }: Spec<"code">) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => { ref.current?.querySelector("[aria-current]")?.scrollIntoView?.({ block: "center" }); }, [source, line]);
  return (
    <pre ref={ref} class="mo-code" role="region" aria-label="Code" tabIndex={0}>
      {source.split("\n").map((text, i) => (
        <span class="mo-line" aria-current={i + 1 === line ? "true" : undefined}>
          <span class="mo-gutter" aria-hidden="true">{i + 1 === line && <Icon name="warn" size={12} />}</span>
          {text || " "}
        </span>
      ))}
    </pre>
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
          <div role="option" aria-selected="false" class="mo-row" {...roving.item(i)} {...press(() => onInspect(row.value, row.label))}>
            <span class="mo-cell">{row.label}</span>
            {row.detail && <span class="mo-detail">{row.detail}</span>}
          </div>
        ))}
      </div>
      {more(rows.length)}
    </>
  );
}

export function TableView({ columns, rows, onInspect }: Spec<"table"> & { onInspect: Inspect }) {
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const { limit, more } = useLimit();
  const sorted = useMemo(
    () => (sort ? [...rows].sort((a, b) => sort.dir * (a.cells[sort.col] ?? "").localeCompare(b.cells[sort.col] ?? "", undefined, { numeric: true })) : rows),
    [rows, sort],
  );
  const roving = useRoving(Math.min(limit, rows.length), "tbody tr");
  const cycle = (col: number) => setSort(sort?.col !== col ? { col, dir: 1 } : sort.dir === 1 ? { col, dir: -1 } : null);
  return (
    <>
      <div class="mo-scroll">
        <table class="tbl mo-table" onKeyDown={roving.onKeyDown}>
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th aria-sort={sort?.col !== i ? undefined : sort.dir === 1 ? "ascending" : "descending"}>
                  <button type="button" class="mo-sort" onClick={() => cycle(i)}>{c}</button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, limit).map((row, i) => (
              <tr {...roving.item(i)} class={row.tone ? `mo-tone mo-tone-${row.tone}` : undefined} {...press(() => onInspect(row.value, row.cells[0] ?? ""))}>
                {row.cells.map((cell, k) => <td>{k === 0 && row.note && <RowNote tone={row.tone} note={row.note} />}{cell}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more(rows.length)}
    </>
  );
}

/** The word a marked row carries with its colour (colour is never the only sign). */
export function RowNote({ tone, note }: { tone?: "danger" | "warn" | "ok"; note: string }) {
  return <span class="mo-row-note"><Icon name={tone === "ok" ? "check" : "warn"} size={12} />{note}</span>;
}

interface TreeRow { node: TreeNode; level: number; parent: number }

/** `grid`: the Raw view, drawn as a treegrid with name, value and type columns (its labels read `name: value`). */
export function TreeView({ roots, onInspect, grid }: Spec<"tree"> & { onInspect: Inspect; grid?: boolean }) {
  const [open, setOpen] = useState<ReadonlySet<TreeNode>>(new Set());
  const kids = useRef(new Map<TreeNode, TreeNode[]>());
  const { limit, more } = useLimit();
  const children = (n: TreeNode): TreeNode[] => {
    if (!kids.current.has(n)) {
      try { kids.current.set(n, n.children?.() ?? []); } catch { kids.current.set(n, []); }
    }
    return kids.current.get(n)!;
  };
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
            <div role={grid ? "row" : "treeitem"} aria-level={r.level} aria-expanded={expandable ? isOpen : undefined} class="mo-row"
              style={`--level:${r.level - 1}`} {...roving.item(i)} onKeyDown={(e) => onKey(e, r)}
              onClick={(e) => ((e.target as HTMLElement).closest(".mo-chevron") && expandable ? toggle(r.node, !isOpen) : onInspect(r.node.value, paneName(r.node)))}>
              <span role={grid ? "gridcell" : undefined} class="mo-cell mo-name">
                <span class="mo-chevron">{expandable && <Icon name={isOpen ? "down" : "right"} size={12} />}</span>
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

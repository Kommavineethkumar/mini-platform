// A menu that keeps to its budget (docs/dev/SIMPLE_FIRST.md: about ten rows). Every row stays in the menu; when there are more than
// fit, the rarest wait behind a "More…" row that opens them in its place. Which ones depends on what else applies now, so a short menu
// folds nothing. Rows are written as usual inside <FoldedRows>; one that may wait is wrapped in <Rare n={…}>.
import { type ComponentChildren, isValidElement, type VNode } from "preact";
import { Fragment } from "preact";
import { useRef, useState } from "preact/hooks";
import { MenuItem, MenuSep } from "./components";

/** What a menu shows before "More…", that row included. */
export const MENU_ROWS = 10;

/** Rows that may wait behind More…: the highest `n` goes first. `rows` is how many rows a component inside it draws, when that is not one. */
export function Rare({ children }: { n: number; rows?: number; children?: ComponentChildren }) { return <>{children}</>; }

interface Part { node: VNode; rows: number; n: number; sep: boolean }

/** The rows of `children`, in order: fragments and lists opened, what does not apply left out. */
function parts(children: ComponentChildren, out: Part[] = []): Part[] {
  if (Array.isArray(children)) { for (const c of children) parts(c, out); return out; }
  if (!isValidElement(children)) return out;
  const node = children as VNode<{ children?: ComponentChildren; n?: number; rows?: number }>;
  if (node.type === Fragment) return parts(node.props.children, out);
  if (node.type === MenuSep) { out.push({ node, rows: 0, n: 0, sep: true }); return out; }
  if (node.type === Rare) {
    const inside = parts(node.props.children).filter((p) => !p.sep);
    if (inside.length) out.push({ node, rows: node.props.rows ?? inside.reduce((sum, p) => sum + p.rows, 0), n: node.props.n ?? 1, sep: false });
    return out;
  }
  out.push({ node, rows: 1, n: 0, sep: false });
  return out;
}

/** Which parts wait: the rarest first, only as many as it takes. Of two that are as rare, the lower one. */
function folded(all: readonly Part[], max: number): ReadonlySet<Part> {
  let shown = all.reduce((sum, p) => sum + p.rows, 0);
  const wait = new Set<Part>();
  if (shown <= max) return wait;
  const order = all.map((p, i) => ({ p, i })).filter(({ p }) => p.n > 0).sort((a, b) => b.p.n - a.p.n || b.i - a.i);
  for (const { p } of order) {
    if (shown + 1 <= max) break;
    wait.add(p); shown -= p.rows;
  }
  return wait;
}

/** A line between groups shows only between rows. */
const tidy = (list: readonly Part[]): Part[] => list.filter((p, i) => !p.sep || (list.slice(0, i).some((x) => !x.sep) && list[i + 1]?.sep === false));

export function FoldedRows({ children, max = MENU_ROWS }: { children?: ComponentChildren; max?: number }) {
  const [open, setOpen] = useState(false), list = useRef<HTMLDivElement>(null);
  const all = parts(children), wait = folded(all, max);
  // The row that was pressed is gone: go on from the first one it opened.
  const more = () => { setOpen(true); requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus()); };
  return <>
    {tidy(all.filter((p) => !wait.has(p))).map((p) => p.node)}
    {wait.size > 0 && (open ? <div ref={list} style={{ display: "contents" }}>{all.filter((p) => wait.has(p)).map((p) => p.node)}</div> : <MenuItem icon="more" onClick={more}>More…</MenuItem>)}
  </>;
}

// Look inside a zip (Labs): the list of what is inside, as rows that open in place. Pure.
import { innerPath } from "./here";
import type { Layout } from "./paths";

export interface Row {
  /** The path inside the zip, which is the row's name to everything else. */
  path: string;
  name: string;
  /** While the list is filtered: the folder it is in. */
  sub?: string;
  depth: number;
  folder: boolean;
  /** Its place in the layout's items, for a file. */
  item?: number;
  /** For a folder: every file under it. */
  under: readonly number[];
  size: number;
  open?: boolean;
  at: number; of: number;
}
interface Node { path: string; name: string; item?: number; inside: Map<string, Node>; under: number[]; size: number }

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const sorted = (node: Node): Node[] => [...node.inside.values()].sort((a, b) => Number(a.item !== undefined) - Number(b.item !== undefined) || byName.compare(a.name, b.name));

export type Tree = Node;
/** The folders and files as they lie in each other. The one folder everything is in is left out: it is where the rest goes. */
export function treeOf(layout: Layout): Tree {
  const root: Node = { path: layout.top ?? "", name: "", inside: new Map(), under: [], size: 0 };
  const place = (path: string, item?: number, size = 0) => {
    let node = root;
    const inner = innerPath(path, layout.top);
    if (!inner) return;
    const parts = inner.split("/");
    const way = [root];
    for (const [i, name] of parts.entries()) {
      let next = node.inside.get(name);
      if (!next) { next = { path: node.path ? `${node.path}/${name}` : name, name, inside: new Map(), under: [], size: 0 }; node.inside.set(name, next); }
      node = next;
      if (i < parts.length - 1) way.push(node);
    }
    if (item === undefined) return;
    node.item = item; node.size = size;
    for (const folder of way) { folder.under.push(item); folder.size += size; }
  };
  for (const folder of layout.folders) place(folder);
  for (const [i, item] of layout.items.entries()) place(item.path, i, item.entry.size);
  return root;
}

export function rowsOf(root: Tree, open: ReadonlySet<string>, words: string, layout: Layout): Row[] {
  const rows: Row[] = [], wanted = words.trim().normalize("NFC").toLowerCase().split(/\s+/).filter(Boolean);
  if (wanted.length) {
    for (const [i, item] of layout.items.entries()) {
      const inner = innerPath(item.path, layout.top), low = inner.normalize("NFC").toLowerCase();
      if (!wanted.every((word) => low.includes(word))) continue;
      const cut = inner.lastIndexOf("/");
      rows.push({ path: item.path, name: inner.slice(cut + 1), ...(cut > 0 ? { sub: inner.slice(0, cut) } : {}), depth: 0, folder: false, item: i, under: [], size: item.entry.size, at: 0, of: 0 });
    }
    rows.sort((a, b) => byName.compare(a.name, b.name) || byName.compare(a.path, b.path));
    for (const [i, row] of rows.entries()) { row.at = i + 1; row.of = rows.length; }
    return rows;
  }
  const walk = (node: Node, depth: number) => {
    const all = sorted(node);
    for (const [i, child] of all.entries()) {
      const folder = child.item === undefined, shown = folder && open.has(child.path);
      rows.push({ path: child.path, name: child.name, depth, folder, ...(folder ? { open: shown } : { item: child.item }), under: child.under, size: child.size, at: i + 1, of: all.length });
      if (shown) walk(child, depth + 1);
    }
  };
  walk(root, 0);
  return rows;
}

// The whole folder tree (Labs): the rows a tree of folders shows, top to bottom, and what the arrow keys do on one. Pure.

export interface Branch { path: string; kind: string; blocked?: boolean; hidden?: boolean }
/** Where a row stands in the tree. `open` is left out for anything that cannot be opened. */
export interface Place { depth: number; open?: boolean; at: number; of: number }

export const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const canOpen = (row: Branch) => row.kind === "dir" && !row.blocked;

/**
 * Every row in order: a folder's own rows right under it when it is open and read. `sort` orders each folder on its own,
 * and hidden items stay out inside a folder as they do at the top.
 */
export function treeRows<T extends Branch>(top: readonly T[], open: ReadonlySet<string>, read: ReadonlyMap<string, readonly T[]>, sort: (rows: T[]) => T[]): { rows: T[]; places: Map<string, Place> } {
  const rows: T[] = [], places = new Map<string, Place>();
  const add = (level: readonly T[], depth: number) => {
    for (const [index, row] of level.entries()) {
      const branch = canOpen(row), inside = branch && open.has(row.path) ? read.get(row.path) : undefined;
      rows.push(row);
      places.set(row.path, { depth, at: index + 1, of: level.length, ...(branch ? { open: open.has(row.path) } : {}) });
      if (inside) add(sort(inside.filter((item) => !item.hidden || item.blocked)), depth + 1);
    }
  };
  add(top, 0);
  return { rows, places };
}

/** The folders between `root` and the item at `path`, outermost first; none when it is not inside `root`. */
export function foldersTo(root: string, path: string): string[] {
  if (root && !path.startsWith(`${root}/`)) return [];
  const found: string[] = [];
  for (let up = parentOf(path); up !== root && up; up = parentOf(up)) found.unshift(up);
  return found;
}

export type TreeStep = { open: string } | { close: string } | { go: string } | { stay: true };

/** What a key does on the row at `current`, as in any tree; nothing for a key that is not the tree's. */
export function treeStep(key: string, rows: readonly Branch[], places: ReadonlyMap<string, Place>, current: string | null | undefined): TreeStep | undefined {
  if (key === "Home" || key === "End") { const row = rows[key === "Home" ? 0 : rows.length - 1]; return row ? { go: row.path } : { stay: true }; }
  if (key !== "ArrowRight" && key !== "ArrowLeft") return undefined;
  const index = rows.findIndex((row) => row.path === current), place = places.get(current ?? "");
  if (index < 0 || !place || !current) return { stay: true };
  if (key === "ArrowRight") {
    if (place.open === undefined) return { stay: true };
    if (!place.open) return { open: current };
    const next = rows[index + 1];
    return next && parentOf(next.path) === current ? { go: next.path } : { stay: true };
  }
  if (place.open) return { close: current };
  return place.depth > 0 ? { go: parentOf(current) } : { stay: true };
}

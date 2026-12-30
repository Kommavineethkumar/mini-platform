// Folder views (Labs): how a folder's items stand in groups, how they are laid out in lines, which lines are drawn, and where the arrow
// keys lead. Pure: the clock is handed in.
import { midnight, type Clock } from "../finder/dates";
import { kindOf, KINDS } from "../finder/model";
import type { GroupBy, View } from "./keep";

export * from "./keep";

export interface Item { path: string; kind: string; size: number; mtime?: number | null }
export interface Group { key: string; label: string; count: number; size: number; shut: boolean }
/** The items to show, in order, and the group that begins at each of `at`. A shut group begins where the next one does. */
export interface Arranged<T> { rows: T[]; groups: (Group & { at: number })[] }

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const MB = 1024 * 1024;
const SIZE_GROUPS: readonly { key: string; label: string; over: number }[] = [
  { key: "huge", label: "Over 1 GB", over: 1024 * MB }, { key: "large", label: "100 MB to 1 GB", over: 100 * MB }, { key: "medium", label: "10 to 100 MB", over: 10 * MB },
  { key: "small", label: "1 to 10 MB", over: MB }, { key: "tiny", label: "100 KB to 1 MB", over: 100 * 1024 }, { key: "least", label: "Under 100 KB", over: 1 }, { key: "empty", label: "Empty", over: -1 },
];
const FOLDERS = { key: "folders", label: "Folders" };

/** The group an item is in: its key, its name, and its place among the groups (small first). */
export function groupOf(item: Item, by: GroupBy, clock: Clock): { key: string; label: string; rank: number } {
  if (by === "date") {
    const at = item.mtime ?? 0;
    if (!at) return { key: "none", label: "No date", rank: 1e9 };
    // A camera or a computer whose clock is wrong.
    if (at >= midnight(clock.now, 1)) return { key: "later", label: "After today", rank: 0 };
    if (at >= midnight(clock.now)) return { key: "today", label: "Today", rank: 0.5 };
    if (at >= midnight(clock.now, -1)) return { key: "yesterday", label: "Yesterday", rank: 1 };
    if (at >= midnight(clock.now, -7)) return { key: "week", label: "Last 7 days", rank: 2 };
    if (at >= midnight(clock.now, -30)) return { key: "month", label: "Last 30 days", rank: 3 };
    const day = new Date(at), now = new Date(clock.now), months = (now.getFullYear() - day.getFullYear()) * 12 + now.getMonth() - day.getMonth();
    if (day.getFullYear() === now.getFullYear()) return { key: `m${day.getFullYear()}-${day.getMonth()}`, label: day.toLocaleDateString(clock.locale, { month: "long" }), rank: 4 + months };
    return { key: `y${day.getFullYear()}`, label: String(day.getFullYear()), rank: 100 + now.getFullYear() - day.getFullYear() };
  }
  if (item.kind === "dir") return { ...FOLDERS, rank: -1 };
  if (by === "size") {
    const at = SIZE_GROUPS.findIndex((g) => item.size >= g.over), g = SIZE_GROUPS[at] ?? { key: "empty", label: "Empty" };
    return { key: g.key, label: g.label, rank: at < 0 ? SIZE_GROUPS.length : at };
  }
  const kind = kindOf(leaf(item.path)), at = KINDS.findIndex((k) => k.id === kind);
  return { key: kind, label: KINDS[at]?.label ?? "Other", rank: at < 0 ? KINDS.length : at };
}

/** The items in their groups, each group in the order the items came in. The oldest or the smallest first turns the groups round too. */
export function arrange<T extends Item>(items: readonly T[], view: Pick<View, "group"> & { by?: string; back?: boolean }, shut: ReadonlySet<string>, clock: Clock): Arranged<T> {
  if (view.group === "none") return { rows: [...items], groups: [] };
  const held = new Map<string, { label: string; rank: number; items: T[]; size: number }>();
  for (const item of items) {
    const g = groupOf(item, view.group, clock), had = held.get(g.key) ?? { label: g.label, rank: g.rank, items: [], size: 0 };
    had.items.push(item);
    if (item.kind !== "dir" && item.size > 0) had.size += item.size;
    held.set(g.key, had);
  }
  const turn = view.back && view.by === view.group ? -1 : 1, last = (rank: number) => rank < 0 || rank >= 1e9;
  const rows: T[] = [], groups: Arranged<T>["groups"] = [];
  for (const [key, g] of [...held].sort(([, a], [, b]) => (a.rank - b.rank) * (last(a.rank) || last(b.rank) ? 1 : turn))) {
    const closed = shut.has(key);
    groups.push({ key, label: g.label, count: g.items.length, size: g.size, shut: closed, at: rows.length });
    if (!closed) rows.push(...g.items);
  }
  return { rows, groups };
}

/** One line of the view: a heading, or the items `from` to `to` (not included) beside each other. */
export type Line = { head: Group } | { from: number; to: number };
export function linesOf(count: number, groups: Arranged<unknown>["groups"], across: number): Line[] {
  const lines: Line[] = [], n = Math.max(1, across);
  const fill = (from: number, to: number) => { for (let i = from; i < to; i += n) lines.push({ from: i, to: Math.min(to, i + n) }); };
  if (!groups.length) fill(0, count);
  groups.forEach((g, i) => { lines.push({ head: g }); if (!g.shut) fill(g.at, groups[i + 1]?.at ?? count); });
  return lines;
}
/** Where each line begins, and the end of the last one. */
export function topsOf(lines: readonly Line[], head: number, row: number): number[] {
  const tops = [0];
  for (const line of lines) tops.push((tops.at(-1) ?? 0) + ("head" in line ? head : row));
  return tops;
}
/** The line at `y`. */
export function lineAt(tops: readonly number[], y: number): number {
  let a = 0, b = tops.length - 2;
  while (a < b) { const m = (a + b + 1) >> 1; if ((tops[m] ?? 0) <= y) a = m; else b = m - 1; }
  return Math.max(0, a);
}
/** The lines to draw for what is in sight, about a screen more on each side, rounded so that a small scroll draws nothing new. */
export function drawnLines(tops: readonly number[], top: number, height: number): [from: number, to: number] {
  const step = 6, from = Math.floor(lineAt(tops, top - height) / step) * step, to = Math.ceil((lineAt(tops, top + 2 * height) + 1) / step) * step;
  return [from, Math.min(tops.length - 1, to)];
}

/** Where an arrow key leads among icons, or undefined when it is none of them. Up and down keep the column, past any heading. */
export function iconStep(key: string, at: number, count: number, lines: readonly Line[]): number | undefined {
  if (!count || !/^Arrow(Up|Down|Left|Right)$/.test(key)) return undefined;
  if (at < 0) return 0;
  if (key === "ArrowLeft") return Math.max(0, at - 1);
  if (key === "ArrowRight") return Math.min(count - 1, at + 1);
  const rows = lines.filter((l): l is { from: number; to: number } => "from" in l), n = rows.findIndex((l) => at >= l.from && at < l.to), here = rows[n], next = rows[n + (key === "ArrowUp" ? -1 : 1)];
  if (!here || !next) return at;
  return Math.min(next.to - 1, next.from + at - here.from);
}

/** How many icons of `size` stand beside each other in `width`. */
export const acrossFor = (width: number, size: number, gap: number): number => Math.max(1, Math.floor((width + gap) / (size + gap)));
/** The folders on the way to `folder`, the workspace first, without it. */
export function wayTo(folder: string): string[] {
  const parts = folder.split("/").filter(Boolean);
  return parts.map((_, i) => parts.slice(0, i).join("/"));
}

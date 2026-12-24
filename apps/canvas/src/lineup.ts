// Tidy up: one step from a loose pile of notes to a neat wall, the way a
// facilitator tidies sticky notes after a brainstorm. Select the shapes and choose Tidy up: they glide into a grid in
// the order you read them (rows top to bottom, each row left to right), keeping the spacing you already use. With
// Line up (Labs, `labsLineUp`, off by default) the note that follows offers the other two ways without choosing again: By colour puts each colour in its own column (an
// affinity sort), and By votes, while a dot vote's votes are shown, puts the shapes with the most dots first. Put back
// returns everything to where it was. Each way is one undo step and is shared like any move.
//
// The plan is read once, when you first line up: the order, the top-left corner and the spacing. Switching ways keeps
// it, so Grid, By colour and Grid again lands where it began instead of reshuffling.
import { shiftOps, tidyTargets } from "./align";
import { isLocked } from "./layerFlags";
import { isBox, type DocOp, type Fill, type ShapeId } from "./model";
import type { Layout } from "./spatial";

/** The Canvas app's own Labs switch (manifest setting `labsLineUp`): only an explicit `true` turns it on. */
export const lineUpLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsLineUp === true;

export type LineUpWay = "grid" | "colour" | "votes";

/** The fewest shapes worth lining up. */
export const LINE_UP_MIN = 2;
/** The most shapes one line-up moves; past this it says so instead. */
export const LINE_UP_MAX = 300;
/** The spacing used when the shapes give no hint of their own. */
export const LINE_UP_GAP = 24;
/** The spacing kept is never tighter or looser than this. */
export const LINE_UP_GAP_MIN = 12;
export const LINE_UP_GAP_MAX = 64;

/** What a line-up keeps between ways: the order read at the start, the corner, the spacing, the columns and where each shape was. */
export interface LineUpPlan {
  order: ShapeId[];
  x: number;
  y: number;
  gap: number;
  cols: number;
  /** Each shape's top-left corner on the board before the first line-up, for Put back. */
  from: ReadonlyMap<ShapeId, { x: number; y: number }>;
}

interface Item { id: ShapeId; x: number; y: number; w: number; h: number }

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Rows as a person reads them: shapes sorted by their top, a shape joins the row whose first shape its middle sits
 * beside, and each row reads left to right. Ties fall back to the id, so everyone on the board reads the same order.
 */
export function readRows<T extends Item>(items: readonly T[]): T[][] {
  const byTop = [...items].sort((a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const rows: T[][] = [];
  for (const it of byTop) {
    const mid = it.y + it.h / 2;
    const row = rows[rows.length - 1];
    const head = row?.[0];
    if (row && head && mid >= head.y && mid <= head.y + head.h) row.push(it);
    else rows.push([it]);
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return rows;
}

/** The spacing the shapes already use: the middle of the gaps between neighbours in a row (or a column), kept within bounds. */
export function gapOf(rows: readonly Item[][]): number {
  const across: number[] = [];
  for (const row of rows) for (let i = 1; i < row.length; i++) across.push(row[i].x - (row[i - 1].x + row[i - 1].w));
  const down: number[] = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1][0], b = rows[i][0];
    down.push(b.y - (a.y + a.h));
  }
  const g = median(across.filter((d) => d > 0)) ?? median(down.filter((d) => d > 0)) ?? LINE_UP_GAP;
  return Math.round(Math.min(LINE_UP_GAP_MAX, Math.max(LINE_UP_GAP_MIN, g)));
}

/** How many columns the grid has: one row stays a row, one column stays a column, anything else at least a square's worth. */
export function colsOf(rows: readonly Item[][], n: number): number {
  if (rows.length === 1) return n;
  const widest = Math.max(...rows.map((r) => r.length));
  if (widest === 1) return 1;
  return Math.min(n, Math.max(widest, Math.ceil(Math.sqrt(n))));
}

const itemsOf = (layout: Layout, ids: readonly ShapeId[]): Item[] => {
  const out: Item[] = [];
  for (const id of tidyTargets(layout, ids)) {
    const b = layout.bounds(id);
    if (b && Number.isFinite(b.x) && Number.isFinite(b.y)) out.push({ id, x: b.x, y: b.y, w: b.w, h: b.h });
  }
  return out;
};

/**
 * What Tidy up moves for a selection: its shapes, or, with one frame selected, what is in that frame (a frame alone has
 * nothing to be in a row with). A shape locked in place or hidden stays where it is.
 */
export function tidyScope(layout: Layout, ids: readonly ShapeId[]): { ids: ShapeId[]; frame: ShapeId | null } {
  const free = (list: readonly ShapeId[]) => list.filter((id) => !isLocked(layout.doc.get(id)) && !layout.off.has(id));
  const top = tidyTargets(layout, ids), [one] = top;
  if (top.length === 1 && one && layout.doc.get(one)?.kind === "frame") return { ids: tidyTargets(layout, free(layout.tree.children.get(one) ?? [])), frame: one };
  return { ids: free(top), frame: null };
}

/** The plan with as many columns as the frame is wide enough for, begun so that the grid is inside the frame where it can be. */
function insideFrame(layout: Layout, frame: ShapeId, items: readonly Item[], plan: LineUpPlan): LineUpPlan {
  const s = layout.doc.get(frame), f = layout.bounds(frame);
  if (!f || !isBox(s) || s.rot) return plan;
  const { gap } = plan, list = plan.order.flatMap((id) => items.find((i) => i.id === id) ?? []);
  const size = (cols: number) => {
    const spots = gridSpots(list, cols, gap, 0, 0);
    return { w: Math.max(...list.map((i) => (spots.get(i.id)?.x ?? 0) + i.w)), h: Math.max(...list.map((i) => (spots.get(i.id)?.y ?? 0) + i.h)) };
  };
  let cols = plan.cols;
  while (cols > 1 && size(cols).w > f.w - 2 * gap) cols--;
  const { w, h } = size(cols), into = (at: number, from: number, room: number, len: number) => Math.max(from + gap, Math.min(at, from + room - gap - len));
  return { ...plan, cols, x: into(plan.x, f.x, f.w, w), y: into(plan.y, f.y, f.h, h) };
}

/** Read the selection once: its top-level boxes in reading order, the corner they start from, the spacing and the columns. */
export function planLineUp(layout: Layout, ids: readonly ShapeId[]): LineUpPlan | null {
  const scope = tidyScope(layout, ids), items = itemsOf(layout, scope.ids);
  if (items.length < LINE_UP_MIN || items.length > LINE_UP_MAX) return null;
  const rows = readRows(items);
  const plan: LineUpPlan = {
    order: rows.flat().map((i) => i.id),
    x: Math.min(...items.map((i) => i.x)),
    y: Math.min(...items.map((i) => i.y)),
    gap: gapOf(rows),
    cols: colsOf(rows, items.length),
    from: new Map(items.map((i) => [i.id, { x: i.x, y: i.y }])),
  };
  return scope.frame ? insideFrame(layout, scope.frame, items, plan) : plan;
}

/** Where each shape goes in a grid of `cols` columns: every column as wide as its widest shape, every row as tall as its tallest. */
export function gridSpots(list: readonly Item[], cols: number, gap: number, x0: number, y0: number): Map<ShapeId, { x: number; y: number }> {
  const c = Math.max(1, Math.min(cols, list.length));
  const colW: number[] = [], rowH: number[] = [];
  list.forEach((it, i) => {
    const col = i % c, row = Math.floor(i / c);
    colW[col] = Math.max(colW[col] ?? 0, it.w);
    rowH[row] = Math.max(rowH[row] ?? 0, it.h);
  });
  const left: number[] = [], top: number[] = [];
  for (let i = 0; i < colW.length; i++) left[i] = i ? left[i - 1] + colW[i - 1] + gap : x0;
  for (let i = 0; i < rowH.length; i++) top[i] = i ? top[i - 1] + rowH[i - 1] + gap : y0;
  return new Map(list.map((it, i) => [it.id, { x: left[i % c], y: top[Math.floor(i / c)] }]));
}

/** One column per group, side by side, each stacked from the top with the same spacing. */
export function columnSpots(groups: readonly (readonly Item[])[], gap: number, x0: number, y0: number): Map<ShapeId, { x: number; y: number }> {
  const out = new Map<ShapeId, { x: number; y: number }>();
  let x = x0;
  for (const g of groups) {
    let y = y0;
    for (const it of g) { out.set(it.id, { x, y }); y += it.h + gap; }
    x += Math.max(0, ...g.map((it) => it.w)) + gap;
  }
  return out;
}

/** The colours among the shapes, in the order they are first read, each with its shapes in reading order. */
export function colourGroups<T extends { id: ShapeId }>(list: readonly T[], fillOf: (id: ShapeId) => Fill | undefined): T[][] {
  const by = new Map<string, T[]>();
  for (const it of list) {
    const k = fillOf(it.id) ?? "none";
    const g = by.get(k);
    if (g) g.push(it); else by.set(k, [it]);
  }
  return [...by.values()];
}

/** The plan's shapes still on the board, in its order, at their size now. */
const planItems = (layout: Layout, plan: LineUpPlan): Item[] => {
  const out: Item[] = [];
  for (const id of plan.order) {
    const b = layout.bounds(id);
    if (b) out.push({ id, x: b.x, y: b.y, w: b.w, h: b.h });
  }
  return out;
};

/** How many dots each shape has, most first; shapes with none keep their reading order after the rest. */
export function byVotes<T extends { id: ShapeId }>(list: readonly T[], counts: ReadonlyMap<ShapeId, number>): T[] {
  return list.map((it, i) => ({ it, i, n: counts.get(it.id) ?? 0 })).sort((a, b) => b.n - a.n || a.i - b.i).map((e) => e.it);
}

/** Where each of the plan's shapes goes for one way of lining up. */
export function lineUpSpots(layout: Layout, plan: LineUpPlan, way: LineUpWay, counts?: ReadonlyMap<ShapeId, number>): Map<ShapeId, { x: number; y: number }> {
  const list = planItems(layout, plan);
  if (way === "colour") return columnSpots(colourGroups(list, (id) => fillOf(layout, id)), plan.gap, plan.x, plan.y);
  const ordered = way === "votes" && counts ? byVotes(list, counts) : list;
  return gridSpots(ordered, plan.cols, plan.gap, plan.x, plan.y);
}

const fillOf = (layout: Layout, id: ShapeId): Fill | undefined => {
  const s = layout.doc.get(id);
  return s && "fill" in s ? (s.fill as Fill) : undefined;
};

/** The ops for one way of lining up: one transaction, so one undo step. Empty when everything is already there. */
export function lineUpOps(layout: Layout, plan: LineUpPlan, way: LineUpWay, counts?: ReadonlyMap<ShapeId, number>): DocOp[] {
  const spots = lineUpSpots(layout, plan, way, counts);
  return moveTo(layout, spots);
}

/** The ops that put every shape back where it was before the first line-up. */
export function putBackOps(layout: Layout, plan: LineUpPlan): DocOp[] {
  return moveTo(layout, plan.from);
}

const moveTo = (layout: Layout, spots: ReadonlyMap<ShapeId, { x: number; y: number }>): DocOp[] => {
  const moves: { id: ShapeId; dx: number; dy: number }[] = [];
  for (const [id, to] of spots) {
    const b = layout.bounds(id);
    if (!b) continue;
    const dx = Math.round(to.x - b.x), dy = Math.round(to.y - b.y);
    if (dx || dy) moves.push({ id, dx, dy });
  }
  return shiftOps(layout, moves);
};

/** How many colours the plan's shapes come in: By colour is offered only for two or more. */
export function colourCount(layout: Layout, plan: LineUpPlan): number {
  return new Set(plan.order.filter((id) => layout.doc.has(id)).map((id) => fillOf(layout, id) ?? "none")).size;
}

/** Whether any of the plan's shapes has a dot: By votes is offered only then. */
export const anyVotes = (plan: LineUpPlan, counts: ReadonlyMap<ShapeId, number> | null | undefined): boolean =>
  !!counts && plan.order.some((id) => (counts.get(id) ?? 0) > 0);

/** The note's words after a line-up. */
export function lineUpWords(n: number, way: LineUpWay | "back", colours: number, notes: boolean): string {
  const what = `${n} ${notes ? (n === 1 ? "note" : "notes") : n === 1 ? "shape" : "shapes"}`;
  if (way === "back") return `Put ${what} back`;
  if (way === "colour") return `Lined up ${what} in ${colours} colour columns`;
  if (way === "votes") return `Lined up ${what}, most dots first`;
  return `Lined up ${what} in a grid`;
}

/** The ways the note offers, in order, with the one in use pressed. */
export const LINE_UP_WAYS: readonly { way: LineUpWay; label: string }[] = [
  { way: "grid", label: "Grid" },
  { way: "colour", label: "By colour" },
  { way: "votes", label: "By votes" },
];

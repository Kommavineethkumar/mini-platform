// Layouts to start a board from (docs/dev/SIMPLE_FIRST.md, rule 7): ready-made arrangements a person can drop onto a board instead
// of a blank page. What each one is made of is in starterSet.ts; this file finds them, and puts one on the board from the ordinary
// kinds as plain create ops, so it is one undo step, syncs like anything drawn by hand and can be changed afterwards like any
// shape. Nothing here reads the screen: App.tsx says where the layout goes and commits it.
import type { CopiedShapes } from "./boardClipboard";
import { between } from "./fractional";
import { DEFAULT_FILL } from "./kinds";
import {
  buildTree, CONNECTOR_STROKE, edgePos, type BoxShape, type Connector, type Doc, type DocOp, type ParentId, type Rect, type Shape, type ShapeId, type Tree,
} from "./model";
import { SET, STARTER_GROUPS, type Part, type StarterGroup, type StarterId } from "./starterSet";

export { STARTER_GROUPS, type StarterGroup, type StarterId };

export interface Starter {
  id: StarterId;
  /** What it is called on its card, in the command menu and in what is announced after it is added. */
  label: string;
  /** One short line under the label. */
  blurb: string;
  group: StarterGroup;
  /** Words people may type to find it. */
  keywords: readonly string[];
}

/** The layouts, in the order the gallery shows them. */
export const STARTERS: readonly Starter[] = (Object.keys(SET) as StarterId[]).map((id) => { const { make: _, keywords, ...s } = SET[id]; return { id, ...s, keywords: [...keywords, "template"] }; });
/** The few an empty board shows. */
export const FIRST_STARTERS: readonly StarterId[] = ["brainstorm", "retro", "flow", "journey"];

export const starterById = (id: string): Starter | undefined => STARTERS.find((s) => s.id === id);

const plain = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** The layouts of a group (all without one) that every word of `query` is found in: the name first, then other words for it. */
export function findStarters(query: string, group: StarterGroup | null = null): Starter[] {
  const words = plain(query).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const score = (s: Starter): number => {
    const name = ` ${plain(s.label)}`, rest = ` ${plain([s.blurb, ...s.keywords, STARTER_GROUPS.find(([g]) => g === s.group)?.[1] ?? ""].join(" "))}`;
    let sum = 0;
    for (const w of words) { const at = name.includes(` ${w}`) ? 4 : rest.includes(` ${w}`) ? 2 : name.includes(w) || rest.includes(w) ? 1 : 0; if (!at) return 0; sum += at; }
    return sum;
  };
  const all = STARTERS.filter((s) => !group || s.group === group);
  return words.length ? all.map((s) => ({ s, n: score(s) })).filter((x) => x.n).sort((a, b) => b.n - a.n).map((x) => x.s) : all;
}

/** Where a layout goes: the board as it is now, the point its middle sits on, and the ids to give its shapes. */
export interface StarterTarget {
  doc: Doc;
  tree: Tree;
  /** The canvas point the layout is centred on. */
  anchor: { x: number; y: number };
  nextId: () => ShapeId;
}

export interface StarterResult {
  ops: DocOp[];
  /** The top-level shapes it adds, to select once it is in. */
  top: ShapeId[];
  /** Where it lies on the board, in canvas coordinates. */
  bounds: Rect;
}

/** How many shapes and connectors a layout adds, for the board's limit. */
export function starterSize(id: StarterId): number {
  const { parts, links } = SET[id].make();
  return parts.length + links.length;
}

/** The space kept between a layout and what is already on the board. */
export const STARTER_GAP = 64;

/** How much room a layout takes. */
export function starterRoom(id: StarterId): { w: number; h: number } {
  const { parts } = SET[id].make(), top = parts.filter((p) => p.in === undefined);
  const x0 = Math.min(...top.map((p) => p.x)), y0 = Math.min(...top.map((p) => p.y));
  return { w: Math.max(...top.map((p) => p.x + p.w)) - x0, h: Math.max(...top.map((p) => p.y + p.h)) - y0 };
}

/**
 * Where the middle of something `w` by `h` goes so it covers none of `taken`: at `at` when that is clear, else beside
 * what is in the way, on the side nearest to `at` (right first when two are as near).
 */
export function clearMiddle(at: { x: number; y: number }, { w, h }: { w: number; h: number }, taken: readonly Rect[]): { x: number; y: number } {
  const hits = (c: { x: number; y: number }) => taken.some((r) =>
    c.x - w / 2 < r.x + r.w + STARTER_GAP && c.x + w / 2 > r.x - STARTER_GAP && c.y - h / 2 < r.y + r.h + STARTER_GAP && c.y + h / 2 > r.y - STARTER_GAP);
  if (!hits(at)) return at;
  const x0 = Math.min(...taken.map((r) => r.x)), y0 = Math.min(...taken.map((r) => r.y));
  const x1 = Math.max(...taken.map((r) => r.x + r.w)), y1 = Math.max(...taken.map((r) => r.y + r.h));
  const sides = [
    { x: x1 + STARTER_GAP + w / 2, y: at.y }, { x: at.x, y: y1 + STARTER_GAP + h / 2 },
    { x: x0 - STARTER_GAP - w / 2, y: at.y }, { x: at.x, y: y0 - STARTER_GAP - h / 2 },
  ];
  const far = (c: { x: number; y: number }) => Math.hypot(c.x - at.x, c.y - at.y);
  return sides.reduce((best, c) => (far(c) < far(best) ? c : best));
}

/** What a part says about its words and cells, as a shape keeps it. */
function look({ textSize, textMarks, textAlign, textPlace, textFont, table, corners }: Part): Partial<BoxShape> {
  return { ...(textSize ? { textSize } : {}), ...(textMarks ? { textMarks } : {}), ...(textAlign ? { textAlign } : {}), ...(textPlace ? { textPlace } : {}), ...(textFont ? { textFont } : {}), ...(table ? { table } : {}), ...(corners ? { corners } : {}) };
}

/**
 * The create ops that put a layout on the board, centred on `anchor`, in front of everything at the top level. Frames
 * come before what they hold, and a shape inside a frame is placed relative to it, as anywhere else on the board.
 */
export function starterOps(id: StarterId, target: StarterTarget): StarterResult {
  const { parts, links } = SET[id].make();
  const abs = (p: Part): { x: number; y: number } => {
    const f = p.in === undefined ? undefined : parts[p.in];
    return f ? { x: f.x + p.x, y: f.y + p.y } : { x: p.x, y: p.y };
  };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of parts) { const a = abs(p); x0 = Math.min(x0, a.x); y0 = Math.min(y0, a.y); x1 = Math.max(x1, a.x + p.w); y1 = Math.max(y1, a.y + p.h); }
  const w = x1 - x0, h = y1 - y0;
  const dx = Math.round(target.anchor.x - w / 2 - x0), dy = Math.round(target.anchor.y - h / 2 - y0);

  const items = parts.map((p) => ({ p, id: target.nextId() }));
  const last = new Map<ParentId, string>();
  const pos = (parent: ParentId): string => {
    const prev = last.get(parent);
    const next = prev ? between(prev, null) : parent === "root" ? edgePos(target.doc, target.tree, "root", "front") : between(null, null);
    last.set(parent, next);
    return next;
  };
  const ops: DocOp[] = [];
  const top: ShapeId[] = [];
  // Frames first, so a frame is behind the shapes at the top level that follow it and exists before what it holds.
  const order = [...items].sort((a, b) => Number(b.p.kind === "frame") - Number(a.p.kind === "frame"));
  for (const { p, id } of order) {
    const inside = p.in === undefined ? undefined : items[p.in]?.id;
    const parent: ParentId = inside ?? "root";
    const fills = p.fill ? { fill: p.fill, stroke: p.stroke ?? (p.kind === "sticky" ? DEFAULT_FILL.sticky.stroke : p.fill) } : DEFAULT_FILL[p.kind];
    const shape: BoxShape = {
      ...look(p), kind: p.kind, parent: { id: parent, pos: pos(parent) },
      x: inside ? p.x : p.x + dx, y: inside ? p.y : p.y + dy, w: p.w, h: p.h, rot: 0,
      fill: fills.fill, stroke: fills.stroke,
      ...(p.text ? { text: p.text } : {}),
    };
    ops.push({ op: "create", id, shape });
    if (!inside) top.push(id);
  }
  for (const l of links) {
    const from = items[l.from]?.id, to = items[l.to]?.id;
    if (!from || !to) continue;
    const id = target.nextId();
    const line: Connector = {
      kind: "connector", parent: { id: "root", pos: pos("root") },
      from: { shape: from, side: l.sides[0] }, to: { shape: to, side: l.sides[1] },
      route: "elbow", fromHead: "none", toHead: l.plain ? "none" : "arrow", stroke: CONNECTOR_STROKE,
      ...(l.line ? { line: l.line } : {}),
      ...(l.text ? { text: l.text } : {}),
    };
    ops.push({ op: "create", id, shape: line });
    top.push(id);
  }
  return { ops, top, bounds: { x: x0 + dx, y: y0 + dy, w, h } };
}

const drawn = new Map<StarterId, CopiedShapes>();
/** A layout by itself, as shapes: what its picture is drawn from. */
export function starterDrawing(id: StarterId): CopiedShapes {
  const had = drawn.get(id);
  if (had) return had;
  const none: Doc = new Map(), doc = new Map<ShapeId, Shape>();
  let n = 0;
  const { ops, top } = starterOps(id, { doc: none, tree: buildTree(none), anchor: { x: 0, y: 0 }, nextId: () => `starter:${++n}` as ShapeId });
  for (const op of ops) if (op.op === "create") doc.set(op.id, op.shape);
  const out = { doc, top };
  drawn.set(id, out);
  return out;
}

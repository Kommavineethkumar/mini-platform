// Starter layouts (docs/dev/SIMPLE_FIRST.md, rule 7): a few ready-made arrangements a person can drop onto a board to
// start from, instead of a blank page. Each is built from the ordinary kinds (text, sticky notes, frames, flowchart boxes
// and connectors), written as plain create ops, so it is one undo step, syncs like anything drawn by hand and can be
// changed afterwards like any shape. Nothing here reads the screen: App.tsx says where the layout goes and commits it.
import { between } from "./fractional";
import { DEFAULT_FILL } from "./kinds";
import {
  CONNECTOR_STROKE, edgePos, type BoxKind, type BoxShape, type Connector, type Doc, type DocOp, type Fill, type ParentId, type Rect, type ShapeId, type Side, type Tree,
} from "./model";

export type StarterId = "brainstorm" | "retro" | "flow" | "journey";

export interface Starter {
  id: StarterId;
  /** What it is called on its card, in the command menu and in what is announced after it is added. */
  label: string;
  /** One short line under the label. */
  blurb: string;
  /** Words people may type in the command menu to find it. */
  keywords: readonly string[];
}

/** The layouts, in the order the empty board and the picker show them. */
export const STARTERS: readonly Starter[] = [
  { id: "brainstorm", label: "Brainstorm", blurb: "A title and six sticky notes", keywords: ["ideas", "sticky", "notes", "grid", "template"] },
  { id: "retro", label: "Look back", blurb: "Went well, to improve, next steps", keywords: ["retro", "retrospective", "review", "columns", "template"] },
  { id: "flow", label: "Flow chart", blurb: "A short flowchart to edit", keywords: ["flow", "flowchart", "process", "steps", "diagram", "template"] },
  { id: "journey", label: "User journey", blurb: "Stages across, lanes down", keywords: ["customer", "map", "lanes", "swimlanes", "template"] },
];

export const starterById = (id: string): Starter | undefined => STARTERS.find((s) => s.id === id);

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

/** One box of a layout, in the layout's own space; `in` names the frame (by its index in the list) it sits inside. */
interface Part { kind: BoxKind; x: number; y: number; w: number; h: number; text?: string; fill?: Fill; in?: number }
/** One connector of a layout, between two boxes by index, leaving and entering by the given sides. */
interface Link { from: number; to: number; sides: [Side, Side]; text?: string }

const STICKY = 160;
const GAP = 24;

function brainstorm(): { parts: Part[]; links: Link[] } {
  const parts: Part[] = [{ kind: "text", x: 0, y: 0, w: 3 * STICKY + 2 * GAP, h: 40, text: "Brainstorm" }];
  for (let i = 0; i < 6; i++) parts.push({ kind: "sticky", x: (i % 3) * (STICKY + GAP), y: 64 + Math.floor(i / 3) * (STICKY + GAP), w: STICKY, h: STICKY });
  return { parts, links: [] };
}

function retro(): { parts: Part[]; links: Link[] } {
  const cols: [string, Fill][] = [["Went well", "ok"], ["To improve", "progress"], ["Next steps", "private"]];
  const w = STICKY + 2 * GAP + 40, h = 2 * STICKY + 3 * GAP + 40;
  const parts: Part[] = [];
  cols.forEach(([title], i) => { parts.push({ kind: "frame", x: i * (w + 32), y: 0, w, h, text: title }); });
  cols.forEach(([, fill], i) => {
    for (let r = 0; r < 2; r++) parts.push({ kind: "sticky", x: (w - STICKY) / 2, y: GAP + r * (STICKY + GAP), w: STICKY, h: STICKY, fill, in: i });
  });
  return { parts, links: [] };
}

function flow(): { parts: Part[]; links: Link[] } {
  const row = 140, gap = 72, mid = 50;
  const steps: [BoxKind, string, number][] = [["pill", "Start", 56], ["rect", "First step", 80], ["diamond", "Decision", 100], ["rect", "Next step", 80], ["pill", "Done", 56]];
  const parts: Part[] = steps.map(([kind, text, h], i) => ({ kind, x: i * (row + gap), y: mid - h / 2, w: row, h, text }));
  const links: Link[] = steps.slice(1).map((_, i) => ({ from: i, to: i + 1, sides: ["right", "left"] as [Side, Side] }));
  return { parts, links };
}

function journey(): { parts: Part[]; links: Link[] } {
  const stages = ["Discover", "Try", "Buy", "Use"], lanes = ["Doing", "Thinking", "Feeling"];
  const cell = 140, cellH = 100, laneW = stages.length * (cell + GAP) + GAP, laneH = cellH + 2 * GAP, top = 80;
  const parts: Part[] = stages.map((text, i) => ({ kind: "text" as BoxKind, x: GAP + i * (cell + GAP), y: 0, w: cell, h: 40, text }));
  const first = parts.length;
  lanes.forEach((text, l) => { parts.push({ kind: "frame", x: 0, y: top + l * (laneH + 32), w: laneW, h: laneH, text }); });
  lanes.forEach((_, l) => {
    for (let i = 0; i < stages.length; i++) parts.push({ kind: "sticky", x: GAP + i * (cell + GAP), y: GAP, w: cell, h: cellH, in: first + l });
  });
  return { parts, links: [] };
}

const LAYOUTS: Record<StarterId, () => { parts: Part[]; links: Link[] }> = { brainstorm, retro, flow, journey };

/** How many shapes and connectors a layout adds, for the board's limit. */
export function starterSize(id: StarterId): number {
  const { parts, links } = LAYOUTS[id]();
  return parts.length + links.length;
}

/** The space kept between a layout and what is already on the board. */
export const STARTER_GAP = 64;

/** How much room a layout takes. */
export function starterRoom(id: StarterId): { w: number; h: number } {
  const { parts } = LAYOUTS[id](), top = parts.filter((p) => p.in === undefined);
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

/**
 * The create ops that put a layout on the board, centred on `anchor`, in front of everything at the top level. Frames
 * come before what they hold, and a shape inside a frame is placed relative to it, as anywhere else on the board.
 */
export function starterOps(id: StarterId, target: StarterTarget): StarterResult {
  const { parts, links } = LAYOUTS[id]();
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
    const fills = p.fill ? { fill: p.fill, stroke: p.kind === "sticky" ? DEFAULT_FILL.sticky.stroke : p.fill } : DEFAULT_FILL[p.kind];
    const shape: BoxShape = {
      kind: p.kind, parent: { id: parent, pos: pos(parent) },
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
      route: "elbow", fromHead: "none", toHead: "arrow", stroke: CONNECTOR_STROKE,
      ...(l.text ? { text: l.text } : {}),
    };
    ops.push({ op: "create", id, shape: line });
    top.push(id);
  }
  return { ops, top, bounds: { x: x0 + dx, y: y0 + dy, w, h } };
}

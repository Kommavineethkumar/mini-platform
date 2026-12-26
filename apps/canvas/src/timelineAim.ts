// What the live board shows and does while a thing is in a hand over a timeline (timeline.ts): which columns it would settle on, the date
// in words, and what comes along when the timeline itself is pulled wider. Reads the layout and what the hand holds; changes nothing.
// A board without a timeline is asked about once for each version of it, and only while something is in a hand.
import { boundsOfAll } from "./fit";
import { DEFAULT_SIZE } from "./kinds";
import { frameAt, isBox, moveOps, topLevel, type BoxKind, type BoxShape, type Doc, type DocOp, type Rect, type Shape, type ShapeId } from "./model";
import type { Layout } from "./spatial";
import { canHaveDate, daysOf, daysPhrase, daysSaid, settleOps, ruledTo, spanDays, spanOf, stretched, timelineOf, type Span } from "./timeline";
import type { TimelineAim } from "./timelineDraw";
import type { Mode } from "./tools";

const known = new WeakMap<Doc, boolean>();
/** Whether there is a timeline on this board at all. */
export function anyTimeline(doc: Doc): boolean {
  let any = known.get(doc);
  if (any === undefined) {
    any = false;
    for (const s of doc.values()) if (s.kind === "frame" && timelineOf(s)) { any = true; break; }
    known.set(doc, any);
  }
  return any;
}

/** The columns under what is in the hand, or null when that is nothing, or nothing with a date. `localRect` is the draw loop's own. */
export function aimNow(layout: Layout, m: Mode, localRect: (id: ShapeId, r: Rect) => Rect, today: string): TimelineAim | null {
  if ((m.kind !== "dragging" || !m.moved) && m.kind !== "resizing") return null;
  const { doc, tree } = layout;
  if (!anyTimeline(doc)) return null;
  let on: ShapeId | null = null, span: Span | null = null;
  const add = (frame: ShapeId | "root" | undefined, s: Shape | undefined) => {
    const f = frame && frame !== "root" ? doc.get(frame) : undefined, t = timelineOf(f), at = t && canHaveDate(s) ? spanOf(f as BoxShape, t, s) : null;
    if (!at || !frame || frame === "root" || (on !== null && on !== frame)) return;
    on = frame;
    span = span ? { a: Math.min(span.a, at.a), b: Math.max(span.b, at.b) } : at;
  };
  let box: Rect | null = null;
  if (m.kind === "resizing") {
    const s = doc.get(m.id);
    if (m.group || !isBox(s)) return null;
    add(tree.parents.get(m.id), { ...s, ...localRect(m.id, m.rect) });
    box = m.rect;
  } else {
    const dx = m.copy ? m.dx : m.dx - m.written.x, dy = m.copy ? m.dy : m.dy - m.written.y, ids = topLevel(tree, m.ids.filter((id) => doc.has(id)));
    const by = new Map(moveOps(layout, ids, dx, dy, true).flatMap((op) => (op.op === "update" ? [[op.id, op.patch as Partial<BoxShape>] as const] : [])));
    for (const id of ids) { const p = by.get(id); add(p?.parent?.id ?? tree.parents.get(id), { ...doc.get(id), ...p } as Shape); }
    const b = boundsOfAll({ bounds: (id) => layout.bounds(id) }, ids);
    box = b && { ...b, x: b.x + dx, y: b.y + dy };
  }
  const t = on && timelineOf(doc.get(on));
  return on && span && t && box ? { frame: on, span, words: daysSaid(spanDays(t, span), today), box } : null;
}

/** A timeline in `changes` drawn at another width takes its things along, as letting go will (`stretchOps`). */
export function stretchPreview(layout: Layout, changes: Map<ShapeId, Shape>): void {
  for (const [id, s] of [...changes]) {
    const was = layout.doc.get(id), t = timelineOf(was), w = (s as BoxShape).w;
    if (s.kind !== "frame" || !t || w === (was as BoxShape).w) continue;
    changes.set(id, { ...s, timeline: ruledTo(t, w) } as Shape);
    for (const [c, patch] of stretched(layout.doc, layout.tree, id, w)) { const kid = layout.doc.get(c); if (kid && !changes.has(c)) changes.set(c, { ...kid, ...patch } as Shape); }
  }
}

/** A drop as it is written: what lands on a timeline settles on its days. `from` is where the hand let each of those go, for the glide. */
export function dropOps(layout: Layout, ids: ShapeId[], dx: number, dy: number): { ops: DocOp[]; from: Map<ShapeId, { x: number; y: number }> } {
  const { doc, tree } = layout, moved = moveOps(layout, ids, dx, dy, true), from = new Map<ShapeId, { x: number; y: number }>();
  if (!anyTimeline(doc)) return { ops: moved, from };
  const ops = settleOps(doc, tree, moved, topLevel(tree, ids.filter((id) => doc.has(id))));
  const plain = new Set(moved);
  if (ops !== moved) for (const op of ops) { const b = layout.bounds(op.id); if (b && !plain.has(op)) from.set(op.id, { x: b.x + dx, y: b.y + dy }); }
  return { ops, from };
}

/**
 * A press with a tool puts its shape's corner there. On a timeline the press means the day under it, so the shape goes with its middle
 * there across, and settles on that day.
 */
export function clickedOn(layout: Layout, kind: BoxKind, r: Rect): Rect {
  const d = DEFAULT_SIZE[kind];
  if (kind === "text" || kind === "frame" || r.w !== d.w || r.h !== d.h || !anyTimeline(layout.doc)) return r;
  const f = frameAt(layout, r);
  return f !== "root" && timelineOf(layout.doc.get(f)) ? { ...r, x: r.x - r.w / 2 } : r;
}

/** What the board's status line says of things that were just moved on a timeline: "Sticky note: Launch is on Thu, Jan 14." Null when they are on none. */
export function movedOnWords(layout: Layout, ids: readonly ShapeId[], names: readonly string[], today: string): string | null {
  if (!anyTimeline(layout.doc)) return null;
  const all = ids.flatMap((id) => { const d = daysOf(layout.doc, layout.tree, id); return d ? [d] : []; }), [first] = all;
  if (!first || all.length !== ids.length) return null;
  if (ids.length === 1) return `${names[0] ?? "Shape"} is ${daysPhrase(first, today)}.`;
  const day = all.map((d) => d.day).sort()[0] ?? first.day, until = all.map((d) => d.until).sort().at(-1) ?? first.until;
  return `${ids.length} shapes are ${daysPhrase({ day, until }, today)}.`;
}

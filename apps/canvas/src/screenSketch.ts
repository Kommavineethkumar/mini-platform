// A sketch of the screen (Trail, Labs: Canvas `labsTrail`; docs/design/trail.md "A sketch of the screen"). A Builder app put on a
// board used to arrive as a frame per kind of part (Headings, Buttons, Fields) full of sticky notes: a list, not the app. With
// Trail on in both apps, Builder also sends the parts in page order (`screen`, words only) and Canvas draws one frame named
// "Screen" that looks like the app, lo-fi:
//
//     Screen
//     ┌──────────────────────────┐
//     │ Launch tracker           │   a heading: a text shape
//     │ ┌──────────┐             │
//     │ │ Add task │             │   a button: a box in the accent fill, its label as the box's words
//     │ └──────────┘             │
//     │ ┌──────────────────────┐ │
//     │ │ Due date             │ │   a field: an empty box with a visible line, its label as the box's words
//     │ └──────────────────────┘ │
//     └──────────────────────────┘
//
// Parts stack top to bottom in page order with even gaps, each box as tall as its words need (the board's own text size and
// wrapping rule), so a label never runs out of its box. Fills are token names, so the sketch reads in light and dark.
//
// Keeping it in step (`update` on `work.feedback.canvas`, 1.4 feature `screen`): parts still in the app keep their box as it is;
// new parts go in at their place in page order when the frame holds only the sketch, still stacked as drawn, else at the bottom;
// the frame grows to fit; parts no longer in the app are dimmed exactly as stickies are (`notInApp`), never deleted. People's
// own shapes in the frame, and comments, are never touched. An update without `screen` matches the outline's words against the
// sketch regardless of kind and adds new parts at the bottom.
//
// Pure: nothing here touches the host. handoff.ts `arrivalOps` draws with it; App.tsx plans updates with `sketchInStepPlan`.
import type { WorkScreen, WorkScreenKind } from "@mini/sdk";
import { INSTEP_LIMITS, sameWords, titleStep, type InStepInput, type InStepPlan, type InStepRecord, type SketchRecord } from "./boardInStep";
import { between } from "./fractional";
import { DEFAULT_FILL } from "./kinds";
import { isBox, type BoxShape, type DocOp, type Fill, type ShapeId } from "./model";
import { quoteStickyHeight } from "./seams";
import { LINE, TEXT_SIZE, wrapLines } from "./textLayout";

/** The frame's name: what it is, in a plain word. */
export const SKETCH_NAME = "Screen";
// The sketch's measures, in board units: about a phone's width, comfortable padding, even gaps, a portrait least height.
// style-ok: canvas units of the board's own drawing, not the interface's spacing.
export const SKETCH = { w: 360, padX: 24, top: 32, bottom: 24, gap: 16, minH: 480, boxMinH: 44, buttonMinW: 120 } as const;

/** What each kind of part is drawn as. */
export const SKETCH_LOOK: Record<WorkScreenKind, { kind: "text" | "rect"; fill: Fill; stroke: Fill }> = {
  heading: { kind: "text", fill: DEFAULT_FILL.text.fill, stroke: DEFAULT_FILL.text.stroke },
  button: { kind: "rect", fill: "accent", stroke: "accent" },
  field: { kind: "rect", fill: "none", stroke: "neutral" },
};

/** One part of the sketch, placed inside the frame (x, y from the frame's corner). */
export interface SketchPart { k: WorkScreenKind; kind: "text" | "rect"; x: number; y: number; w: number; h: number; fill: Fill; stroke: Fill; text: string }

/** How tall a text shape must be to hold `text` at `w` wide (as handoff.ts `textHeight`: the board's one text size, 8 under). */
const textHeight = (text: string, w: number): number =>
  Math.ceil(wrapLines(text, w, (s) => s.length * TEXT_SIZE * 0.55).length * TEXT_SIZE * LINE) + 8;

/**
 * The box one part takes inside a frame whose content is `inner` wide. A button is as wide as its label needs (with room to
 * spare, since no font is measured here), at least SKETCH.buttonMinW; a heading and a field take the whole width. Every box is
 * as tall as its words need at that width, so none overflows.
 */
export function partBox(k: WorkScreenKind, text: string, inner: number): { w: number; h: number } {
  if (k === "heading") return { w: inner, h: textHeight(text, inner) };
  const w = k === "button" ? Math.min(inner, Math.max(SKETCH.buttonMinW, Math.ceil(text.length * TEXT_SIZE * 0.55 * 1.15) + 48)) : inner;
  return { w, h: quoteStickyHeight(text, w, SKETCH.boxMinH, TEXT_SIZE) };
}

/** The sketch of `screen`: the frame's size and each part in page order, stacked from the top with even gaps. */
export function screenSketch(screen: WorkScreen): { w: number; h: number; parts: SketchPart[] } {
  const inner = SKETCH.w - 2 * SKETCH.padX;
  const parts: SketchPart[] = [];
  let y = SKETCH.top;
  for (const p of screen) {
    const look = SKETCH_LOOK[p.k], b = partBox(p.k, p.t, inner);
    parts.push({ k: p.k, kind: look.kind, x: SKETCH.padX, y, w: b.w, h: b.h, fill: look.fill, stroke: look.stroke, text: p.t });
    y += b.h + SKETCH.gap;
  }
  const end = parts.length ? y - SKETCH.gap : y;
  return { w: SKETCH.w, h: Math.max(SKETCH.minH, end + SKETCH.bottom), parts };
}

/** How many shapes a sketch adds: the frame and a shape per part. */
export const sketchSize = (screen: WorkScreen): number => 1 + screen.length;

/** "1 frame with 7 parts": what a sketch put on the board. */
export const sketchCount = (parts: number): string => `1 frame with ${parts === 1 ? "1 part" : `${parts} parts`}`;

/** Which kind of part a shape of the sketch is: a text shape a heading, an accent box a button, any other box a field. */
export function kindOfShape(s: Pick<BoxShape, "kind" | "fill">): WorkScreenKind | null {
  if (s.kind === "text") return "heading";
  if (s.kind === "rect") return s.fill === "accent" ? "button" : "field";
  return null;
}

// ------------------------------------------------------------------ keeping the sketch in step

/** The group each kind goes in when an update carries only the outline ("Headings", "Buttons", "Fields"). */
const KIND_OF_GROUP: Record<string, WorkScreenKind> = { Headings: "heading", Buttons: "button", Fields: "field" };

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const words = (s: unknown): string => (typeof s === "string" ? line(s).slice(0, INSTEP_LIMITS.words) : "");

interface Ours { id: ShapeId; k: WorkScreenKind; words: string; marked: boolean; s: BoxShape }
type Want = { k?: WorkScreenKind; add: WorkScreenKind; t: string };

/**
 * The sketch an arrival drew, as recorded, else (an arrival whose record was not kept) its top-level frame named "Screen" whose
 * shapes are all text and boxes. Null when the arrival drew no sketch, or its frame is gone.
 */
function sketchOf(input: InStepInput): { frame: ShapeId; f: BoxShape; ours: Ours[] } | null {
  const { doc, tree, record } = input;
  const box = (id: string): BoxShape | undefined => { const s = doc.get(id as ShapeId); return isBox(s) ? s : undefined; };
  const inFrame = (id: string, frame: string) => tree.parents.get(id as ShapeId) === frame;
  const rec = record?.sketch;
  if (rec) {
    const f = box(rec.frame);
    if (f?.kind !== "frame") return null;
    const ours = rec.parts.flatMap(([id, k, w]): Ours[] => {
      const s = box(id);
      // The recorded part owns its source role; its fill is an editable Canvas style.
      return s && inFrame(id, rec.frame) && s.kind === SKETCH_LOOK[k].kind ? [{ id: id as ShapeId, k, words: w, marked: !!s.notInApp, s }] : [];
    });
    return { frame: rec.frame as ShapeId, f, ours };
  }
  if (record) return null;
  for (const id of input.ids) {
    const f = box(id);
    if (f?.kind !== "frame" || words(f.text) !== SKETCH_NAME) continue;
    const kids = (tree.children.get(id as ShapeId) ?? []).map((c) => ({ c, s: box(c) }));
    if (!kids.length || !kids.every((x) => x.s && kindOfShape(x.s))) continue;
    const ours = kids.flatMap(({ c, s }): Ours[] => (s ? [{ id: c, k: kindOfShape(s) as WorkScreenKind, words: words(s.text), marked: !!s.notInApp, s }] : []));
    return { frame: id as ShapeId, f, ours };
  }
  return null;
}

/**
 * The ops that bring an arrival drawn as a sketch of the screen in step with the app: with `screen` (1.4), in page order; else
 * with the outline's words, whatever their kind. Null when the arrival drew no sketch (the sticky arrival is then planned by
 * boardInStep.ts `inStepPlan`), or nothing of it is left on the board.
 */
export function sketchInStepPlan(input: InStepInput & { screen?: WorkScreen }): InStepPlan | null {
  const sk = sketchOf(input);
  if (!sk) return null;
  const { doc, tree } = input;
  const { frame, f, ours } = sk;
  const wants: Want[] = input.screen
    ? input.screen.map((p) => ({ k: p.k, add: p.k, t: p.t }))
    : input.outline.groups.flatMap((g) => g.items.map((t): Want => ({ add: KIND_OF_GROUP[g.title] ?? "field", t })));

  const ops: DocOp[] = [];
  const used = new Set<ShapeId>();
  const back: ShapeId[] = [], gone: ShapeId[] = [], added: ShapeId[] = [];
  const matched: (Ours | null)[] = wants.map((w) => {
    const fits = (o: Ours) => !used.has(o.id) && (!w.k || o.k === w.k);
    const hit = ours.find((o) => fits(o) && o.words === w.t) ?? ours.find((o) => fits(o) && sameWords(w.t, o.words)) ?? null;
    if (hit) {
      used.add(hit.id);
      if (hit.marked) { back.push(hit.id); ops.push({ op: "update", id: hit.id, patch: { notInApp: undefined } }); }
    }
    return hit;
  });
  for (const o of ours) {
    if (used.has(o.id) || o.marked) continue;
    gone.push(o.id);
    ops.push({ op: "update", id: o.id, patch: { notInApp: { at: Math.max(0, Math.round(input.now)) } } });
  }

  // New parts. In page order when that is cheap: the frame holds only the sketch's own parts, still stacked as a column (none
  // overlapping the next), and the update says the page order. Else at the bottom, below everything in the frame.
  const kids = (tree.children.get(frame) ?? []).flatMap((id) => { const s = doc.get(id); return isBox(s) ? [{ id, s }] : []; });
  const mine = new Set(ours.map((o) => o.id));
  const column = [...ours].sort((a, b) => a.s.y - b.s.y);
  const stacked = column.every((o, i) => i === 0 || o.s.y >= (column[i - 1]?.s.y ?? 0) + (column[i - 1]?.s.h ?? 0));
  const inPlace = !!input.screen && stacked && kids.every((k) => mine.has(k.id));
  const inner = Math.max(SKETCH.buttonMinW, Math.min(SKETCH.w, f.w) - 2 * SKETCH.padX);
  const kept: SketchRecord["parts"] = ours.map((o) => [o.id, o.k, o.words]);
  let pos: string | null = kids.length ? doc.get(kids[kids.length - 1]?.id as ShapeId)?.parent.pos ?? null : null;
  const make = (w: Want, y: number): { id: ShapeId; h: number } => {
    const look = SKETCH_LOOK[w.add], b = partBox(w.add, w.t, inner), id = input.nextId();
    pos = between(pos, null);
    const shape: BoxShape = { kind: look.kind, parent: { id: frame, pos }, x: SKETCH.padX, y: Math.round(y), w: b.w, h: b.h, rot: 0, fill: look.fill, stroke: look.stroke, text: w.t };
    ops.push({ op: "create", id, shape });
    added.push(id);
    kept.push([id, w.add, words(w.t)]);
    return { id, h: b.h };
  };
  let end = 0;
  if (inPlace) {
    // The column as it will read: each new part right after the part before it in page order (or first, with none before).
    const seq: ({ o: Ours } | { w: Want })[] = column.map((o) => ({ o }));
    let after = -1;
    wants.forEach((w, i) => {
      const hit = matched[i];
      if (hit) { after = seq.findIndex((x) => "o" in x && x.o.id === hit.id); return; }
      seq.splice(after + 1, 0, { w });
      after++;
    });
    let y = column[0]?.s.y ?? SKETCH.top;
    for (const x of seq) {
      if ("o" in x) {
        if (Math.round(y) !== x.o.s.y) ops.push({ op: "update", id: x.o.id, patch: { y: Math.round(y) } });
        y += x.o.s.h + SKETCH.gap;
      } else y += make(x.w, y).h + SKETCH.gap;
    }
    end = y - SKETCH.gap;
  } else {
    let y = kids.length ? Math.max(...kids.map((k) => k.s.y + k.s.h)) + SKETCH.gap : SKETCH.top;
    wants.forEach((w, i) => { if (!matched[i]) y += make(w, y).h + SKETCH.gap; });
    end = y - SKETCH.gap;
  }
  if (added.length) {
    const h = Math.max(f.h, Math.round(end + SKETCH.bottom));
    if (h !== f.h) ops.push({ op: "update", id: frame, patch: { h } });
  }

  const title = titleStep(input);
  ops.push(...title.ops);
  const record: InStepRecord = {
    key: input.key,
    ...(title.head ? { head: title.head } : {}),
    frames: input.record?.frames ?? [[frame, SKETCH_NAME]],
    notes: input.record?.notes ?? [],
    sketch: { frame, parts: kept.slice(-INSTEP_LIMITS.sketch) },
  };
  return { ops, added, back, gone, frames: [], creates: added.length, titled: title.titled, record };
}

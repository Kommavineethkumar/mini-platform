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
// new parts go in at their place in page order when the frame holds only the sketch, still stacked as drawn, and nobody moved a
// part (the column then reads in the app's order, so a part the app moved moves too), else at the bottom and nothing moves, so
// Update never undoes a move people made; the frame grows to fit; parts no longer in the app are dimmed exactly as stickies are (`notInApp`), never deleted. People's
// own shapes in the frame, and comments, are never touched. An update without `screen` matches the outline's words against the
// sketch regardless of kind and adds new parts at the bottom. What an update leaves is the baseline that the changes people
// draw on the sketch are measured from (sketchChanges.ts), so they come home to Builder until the app takes them up.
//
// Pure: nothing here touches the host. handoff.ts `arrivalOps` draws with it; App.tsx plans updates with `sketchInStepPlan`.
import type { WorkScreen, WorkScreenKind } from "@mini/sdk";
import { INSTEP_LIMITS, notTakenUp, peopleMoved, sameWords, titleStep, type InStepInput, type InStepPlan, type InStepRecord, type PlacedPart, type SketchRecord } from "./boardInStep";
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

/** One part of the sketch: as recorded (`words`, the app's) and as it reads on the board now (`cur`, people may have changed it). */
interface Ours { id: ShapeId; k: WorkScreenKind; words: string; cur: string; marked: boolean; s: BoxShape }
type Want = { k?: WorkScreenKind; add: WorkScreenKind; t: string };

/**
 * The sketch an arrival drew, as recorded, else (an arrival whose record was not kept) its top-level frame named "Screen" whose
 * shapes are all text and boxes. Null when the arrival drew no sketch, or its frame is gone. `theirs` are the text and boxes
 * with words that people drew in the frame since: an update may take one up as the app's part when the app now has it.
 */
function sketchOf(input: InStepInput): { frame: ShapeId; f: BoxShape; ours: Ours[]; theirs: Ours[] } | null {
  const { doc, tree, record } = input;
  const box = (id: string): BoxShape | undefined => { const s = doc.get(id as ShapeId); return isBox(s) ? s : undefined; };
  const inFrame = (id: string, frame: string) => tree.parents.get(id as ShapeId) === frame;
  const theirsIn = (frame: ShapeId, mine: ReadonlySet<string>): Ours[] => (tree.children.get(frame) ?? []).flatMap((id): Ours[] => {
    const s = box(id), k = s ? kindOfShape(s) : null;
    return s && k && !mine.has(id) && !s.notInApp && words(s.text) ? [{ id, k, words: words(s.text), cur: words(s.text), marked: false, s }] : [];
  });
  const rec = record?.sketch;
  if (rec) {
    const f = box(rec.frame);
    if (f?.kind !== "frame") return null;
    const ours = rec.parts.flatMap(([id, k, w]): Ours[] => {
      const s = box(id);
      // The recorded part owns its source role; its fill is an editable Canvas style.
      return s && inFrame(id, rec.frame) && s.kind === SKETCH_LOOK[k].kind ? [{ id: id as ShapeId, k, words: w, cur: words(s.text), marked: !!s.notInApp, s }] : [];
    });
    return { frame: rec.frame as ShapeId, f, ours, theirs: theirsIn(rec.frame as ShapeId, new Set(rec.parts.map(([id]) => id))) };
  }
  if (record) return null;
  for (const id of input.ids) {
    const f = box(id);
    if (f?.kind !== "frame" || words(f.text) !== SKETCH_NAME) continue;
    const kids = (tree.children.get(id as ShapeId) ?? []).map((c) => ({ c, s: box(c) }));
    if (!kids.length || !kids.every((x) => x.s && kindOfShape(x.s))) continue;
    const ours = kids.flatMap(({ c, s }): Ours[] => (s ? [{ id: c, k: kindOfShape(s) as WorkScreenKind, words: words(s.text), cur: words(s.text), marked: !!s.notInApp, s }] : []));
    return { frame: id as ShapeId, f, ours, theirs: [] };
  }
  return null;
}

/**
 * The ops that bring an arrival drawn as a sketch of the screen in step with the app: with `screen` (1.4), in page order; else
 * with the outline's words, whatever their kind. Null when the arrival drew no sketch (the sticky arrival is then planned by
 * boardInStep.ts `inStepPlan`), or nothing of it is left on the board.
 *
 * The record it returns is the new baseline that changes people draw are measured from (sketchChanges.ts): each part's words
 * are the app's (a part people renamed keeps its old words until the app takes the new ones up), the parts are in the app's page
 * order when the update says it, a part people drew that the app now has (same kind and words, which only an update with the
 * page order can say) becomes one of the app's, the parts dimmed as not in the app now are listed as gone, and, when the column
 * is not laid out in the app's order, the order Update left it in and the moves people made that the app has not taken up are
 * kept. So a change the app has taken up is no longer a difference, and the app's own reorder is never taken for people's.
 */
export function sketchInStepPlan(input: InStepInput & { screen?: WorkScreen; editedAt?: (id: string) => number | undefined }): InStepPlan | null {
  const sk = sketchOf(input);
  if (!sk) return null;
  const { doc, tree } = input;
  const { frame, f, ours, theirs } = sk;
  // The parts people moved since the board was last left in step, or before and not taken up by the app since.
  const when = (id: string) => { const t = input.editedAt?.(id); return typeof t === "number" && Number.isFinite(t) && t >= 0 ? t : 0; };
  const placed = (list: readonly { id: string; y: number; x: number }[]): PlacedPart[] =>
    [...list].map((p, i) => ({ ...p, i })).sort((a, b) => a.y - b.y || a.x - b.x || a.i - b.i).map((p) => ({ id: p.id, at: when(p.id) }));
  const before = placed(ours.filter((o) => !o.marked).map((o) => ({ id: o.id, y: o.s.y, x: o.s.x })));
  const rec = input.record?.sketch;
  const people = rec ? peopleMoved(before, rec.board ?? rec.parts.map(([id]) => id), rec.moved) : new Set<string>();
  const wants: Want[] = input.screen
    ? input.screen.map((p) => ({ k: p.k, add: p.k, t: p.t }))
    : input.outline.groups.flatMap((g) => g.items.map((t): Want => ({ add: KIND_OF_GROUP[g.title] ?? "field", t })));

  const ops: DocOp[] = [];
  const used = new Set<ShapeId>();
  const back: ShapeId[] = [], gone: ShapeId[] = [], added: ShapeId[] = [];
  /** The words the record keeps for a part the app still has: its own, or the board's when the app took people's words up. */
  const keepWords = new Map<ShapeId, string>();
  const adopted: Ours[] = [];
  const matched: (Ours | null)[] = wants.map((w) => {
    const fits = (o: Ours) => !used.has(o.id) && (!w.k || o.k === w.k);
    const find = (pool: readonly Ours[], by: (o: Ours) => boolean) => pool.find((o) => fits(o) && by(o));
    const ownHit = find(ours, (o) => o.words === w.t) ?? find(ours, (o) => sameWords(w.t, o.words));
    const curHit = ownHit ? undefined : find(ours, (o) => o.cur === w.t) ?? find(ours, (o) => !!o.cur && sameWords(w.t, o.cur));
    const theirHit = ownHit || curHit || !w.k ? undefined : find(theirs, (o) => o.cur === w.t) ?? find(theirs, (o) => sameWords(w.t, o.cur));
    const hit = ownHit ?? curHit ?? theirHit ?? null;
    if (hit) {
      used.add(hit.id);
      keepWords.set(hit.id, ownHit ? hit.words : hit.cur);
      if (theirHit) adopted.push(theirHit);
      if (hit.marked) { back.push(hit.id); ops.push({ op: "update", id: hit.id, patch: { notInApp: undefined } }); }
    }
    return hit;
  });
  for (const o of ours) {
    if (used.has(o.id) || o.marked) continue;
    gone.push(o.id);
    ops.push({ op: "update", id: o.id, patch: { notInApp: { at: Math.max(0, Math.round(input.now)) } } });
  }

  // New parts. In page order when that is cheap: the frame holds only the sketch's own parts (and any the app took up), still
  // stacked as a column (none overlapping the next), and the update says the page order; the column then reads in that order.
  // Else at the bottom, below everything in the frame, and nothing of the sketch moves.
  const kids = (tree.children.get(frame) ?? []).flatMap((id) => { const s = doc.get(id); return isBox(s) ? [{ id, s }] : []; });
  const mine = new Set([...ours, ...adopted].map((o) => o.id));
  const column = [...ours, ...adopted].sort((a, b) => a.s.y - b.s.y);
  const stacked = column.every((o, i) => i === 0 || o.s.y >= (column[i - 1]?.s.y ?? 0) + (column[i - 1]?.s.h ?? 0));
  // Never when people moved a part: laying the column out in the app's order would undo their move.
  const inPlace = !!input.screen && stacked && !people.size && kids.every((k) => mine.has(k.id));
  const inner = Math.max(SKETCH.buttonMinW, Math.min(SKETCH.w, f.w) - 2 * SKETCH.padX);
  const fresh = new Map<number, [string, WorkScreenKind, string]>();
  /** Where each part of the sketch is once the ops are in. */
  const where = new Map<string, { y: number; x: number }>([...ours, ...adopted].map((o) => [o.id, { y: o.s.y, x: o.s.x }]));
  let pos: string | null = kids.length ? doc.get(kids[kids.length - 1]?.id as ShapeId)?.parent.pos ?? null : null;
  const make = (w: Want, y: number, i: number): { id: ShapeId; h: number } => {
    const look = SKETCH_LOOK[w.add], b = partBox(w.add, w.t, inner), id = input.nextId();
    pos = between(pos, null);
    const shape: BoxShape = { kind: look.kind, parent: { id: frame, pos }, x: SKETCH.padX, y: Math.round(y), w: b.w, h: b.h, rot: 0, fill: look.fill, stroke: look.stroke, text: w.t };
    ops.push({ op: "create", id, shape });
    where.set(id, { y: shape.y, x: shape.x });
    added.push(id);
    fresh.set(i, [id, w.add, words(w.t)]);
    return { id, h: b.h };
  };
  let end = 0;
  if (inPlace) {
    // The column as the app reads now: its parts in page order, a new one where it sits on the page; a dimmed part stays just
    // below the part it was under (after any new parts there), so nothing jumps far.
    const seq: ({ o: Ours } | { w: Want; i: number })[] = wants.map((w, i) => { const hit = matched[i]; return hit ? { o: hit } : { w, i }; });
    column.forEach((o, ci) => {
      if (used.has(o.id)) return;
      const above = column.slice(0, ci).reverse().find((p) => seq.some((x) => "o" in x && x.o.id === p.id));
      let at = above ? seq.findIndex((x) => "o" in x && x.o.id === above.id) + 1 : 0;
      while (above && at < seq.length && !("o" in (seq[at] as object))) at++;
      seq.splice(at, 0, { o });
    });
    let y = column[0]?.s.y ?? SKETCH.top;
    for (const x of seq) {
      if ("o" in x) {
        if (Math.round(y) !== x.o.s.y) { ops.push({ op: "update", id: x.o.id, patch: { y: Math.round(y) } }); where.set(x.o.id, { y: Math.round(y), x: x.o.s.x }); }
        y += x.o.s.h + SKETCH.gap;
      } else y += make(x.w, y, x.i).h + SKETCH.gap;
    }
    end = y - SKETCH.gap;
  } else {
    let y = kids.length ? Math.max(...kids.map((k) => k.s.y + k.s.h)) + SKETCH.gap : SKETCH.top;
    wants.forEach((w, i) => { if (!matched[i]) y += make(w, y, i).h + SKETCH.gap; });
    end = y - SKETCH.gap;
  }
  if (added.length) {
    const h = Math.max(f.h, Math.round(end + SKETCH.bottom));
    if (h !== f.h) ops.push({ op: "update", id: frame, patch: { h } });
  }

  // The new baseline. With the page order: the app's parts in that order, then the dimmed ones. Without it: as recorded, then
  // what the app took up and what is new.
  const part = (o: Ours): [string, WorkScreenKind, string] => [o.id, o.k, keepWords.get(o.id) ?? o.words];
  const unmatched = ours.filter((o) => !used.has(o.id));
  const kept: SketchRecord["parts"] = input.screen
    ? [...wants.flatMap((_, i) => { const hit = matched[i], nu = fresh.get(i); return hit ? [part(hit)] : nu ? [nu] : []; }), ...unmatched.map(part)]
    : [...ours.map(part), ...adopted.map(part), ...[...fresh.values()]];
  const title = titleStep(input);
  ops.push(...title.ops);
  const parts = kept.slice(-INSTEP_LIMITS.sketch);
  const app = parts.map(([id]) => id);
  const goneIds = unmatched.map((o) => o.id as string).filter((id) => app.includes(id));
  // The order Update leaves on the board, and the moves people made that the app has not taken up: measured from these, a part
  // the board kept in place while the app moved others is not people's news, and a move of theirs stays news until the app has it.
  const after = placed(app.flatMap((id) => { const p = where.get(id); return p ? [{ id, ...p }] : []; }));
  const board = after.map((p) => p.id);
  const moved = notTakenUp(after.filter((p) => !goneIds.includes(p.id)), app, people);
  const own = board.length === app.length && board.some((id, i) => id !== app[i]);
  const record: InStepRecord = {
    key: input.key,
    ...(title.head ? { head: title.head } : {}),
    frames: input.record?.frames ?? [[frame, SKETCH_NAME]],
    notes: input.record?.notes ?? [],
    sketch: { frame, parts, ...(goneIds.length ? { gone: goneIds } : {}), ...(own ? { board } : {}), ...(moved.length ? { moved } : {}) },
  };
  return { ops, added, back, gone, frames: [], creates: added.length, titled: title.titled, record };
}

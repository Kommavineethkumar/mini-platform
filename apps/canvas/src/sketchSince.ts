// The board's sketch since you looked (Trail, Labs: Canvas `labsTrail`; docs/design/trail.md "The board's sketch since you
// looked"). Builder's Update keeps a sketch of an app's screen on a board in step (screenSketch.ts `sketchInStepPlan`): new parts
// are added, parts no longer in the app are dimmed (`notInApp`). When that happens while the person is away (Canvas hidden, or
// on another app), nothing told them what Builder changed. Now Canvas keeps, per board on this device, the sketch parts this
// person last saw for each sketch frame, and on their return says "Builder changed 3 parts of “Screen” since you looked".
//
// Only Builder's changes count, and Builder changes a sketch in three ways only: it adds a shape, dims one (taken off) or lifts
// the dim (back in the app). It never rewrites a part's words or deletes a shape. So the parts are compared by the board's own ids,
// against the in-step record (boardInStep.ts, `sketch`), which knows which shapes are the app's and the app's words for them:
// - a part people wrote over keeps the app's words here, so their edit is never news;
// - a part people deleted, moved out of the frame or drew themselves is not the app's doing and is left out;
// - a part people drew that the app later took up (same kind and words) is not news when it was already in the frame then.
// Of what is left, the Creative rule (apps/creative/src/peekSince.ts) reads it: an added and a taken-off part of the same kind and
// words are the same part; of the rest, an added part and a taken-off part of the same kind at the same place among the parts of
// that kind (the second button then and now) were renamed; the rest were added or taken off. First look: nothing marked.
//
// Kept on this device only (`mini.canvas.sketchseen.v1`, ids and the app's words, newest 40 frames); nothing is sent, and the
// halos Show me draws are an overlay on the board's picture, never written into the board.
//
// Pure: nothing here touches the host. SketchSinceLine.tsx reads and keeps; App.tsx draws the halos and moves the view.
import { WORK_SCREEN_KINDS, type WorkScreenKind } from "@mini/sdk";
import type { InStepRecord, SketchRecord } from "./boardInStep";
import { isBox, type BoxShape, type Doc, type ShapeId } from "./model";
import { kindOfShape } from "./screenSketch";

/** Where this device keeps what this person last saw of each sketch, per board and frame. */
export const SKETCH_SEEN_KEY = "mini.canvas.sketchseen.v1";
/** The newest this many frames are kept, each with at most this many parts (as the in-step record) and other shapes. */
export const SEEN_LIMITS = { frames: 40, parts: 120, here: 120, board: 300, words: 600 } as const;
/** How long a sketch frame must be on screen, with the board shown, before it counts as seen (as the Creative sketch). */
export const SEEN_AFTER_MS = 1500;
/** Show me's halo: it comes up, holds a few seconds, then fades. With reduced motion it stays still until the next touch. */
export const HALO = { inMs: 280, holdMs: 3000, outMs: 1000 } as const;

/** One of the app's parts as seen: the shape's id, the app's kind and the app's words. */
export type SeenPart = [id: string, k: WorkScreenKind, words: string];

/** What this person last saw of one sketch frame on one board. `here`: other shapes with words in the frame then (people's). */
export interface SeenSketch { board: string; frame: string; parts: SeenPart[]; here?: string[] }

const ID = /^[a-z0-9]{1,16}:\d{1,9}$/;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const screenKind = (k: unknown): k is WorkScreenKind => typeof k === "string" && (WORK_SCREEN_KINDS as readonly string[]).includes(k);
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const words = (s: unknown): string => (typeof s === "string" ? line(s).slice(0, SEEN_LIMITS.words) : "");
const box = (doc: Doc, id: string): BoxShape | undefined => { const s = doc.get(id as ShapeId); return isBox(s) ? s : undefined; };

/** One kept frame, read strictly: any key, id, kind or word off the rules drops the whole entry. */
function readOne(v: unknown): SeenSketch | null {
  const o = rec(v);
  if (!o || Object.keys(o).some((k) => !["board", "frame", "parts", "here"].includes(k))) return null;
  if (typeof o.board !== "string" || !o.board || o.board.length > SEEN_LIMITS.board) return null;
  if (typeof o.frame !== "string" || !ID.test(o.frame) || !Array.isArray(o.parts) || o.parts.length > SEEN_LIMITS.parts) return null;
  const parts: SeenPart[] = [];
  for (const p of o.parts) {
    if (!Array.isArray(p) || p.length !== 3 || typeof p[0] !== "string" || !ID.test(p[0]) || !screenKind(p[1]) || typeof p[2] !== "string" || p[2].length > SEEN_LIMITS.words) return null;
    parts.push([p[0], p[1], p[2]]);
  }
  if (new Set(parts.map(([id]) => id)).size !== parts.length) return null;
  if (o.here === undefined) return { board: o.board, frame: o.frame, parts };
  if (!Array.isArray(o.here) || o.here.length > SEEN_LIMITS.here || o.here.some((id) => typeof id !== "string" || !ID.test(id))) return null;
  return { board: o.board, frame: o.frame, parts, ...(o.here.length ? { here: [...new Set(o.here as string[])] } : {}) };
}

/** What this device kept, read strictly: version 1 only, well-formed entries only, each board and frame once (the last kept). */
export function readSeen(stored: unknown): SeenSketch[] {
  const o = rec(stored), frames = o?.v === 1 ? o.frames : null;
  if (!Array.isArray(frames)) return [];
  const by = new Map<string, SeenSketch>();
  for (const raw of frames) {
    const s = readOne(raw);
    if (!s) continue;
    const k = `${s.board}\n${s.frame}`;
    by.delete(k);
    by.set(k, s);
  }
  return [...by.values()].slice(-SEEN_LIMITS.frames);
}

/** The kept list with `s` in it (replacing the same board and frame), newest last, as stored. */
export const keepSeen = (list: readonly SeenSketch[], s: SeenSketch) =>
  ({ v: 1, frames: [...list.filter((x) => x.board !== s.board || x.frame !== s.frame), s].slice(-SEEN_LIMITS.frames) });

/** The one kept for this board and frame, if any. */
export const seenOf = (list: readonly SeenSketch[], board: string, frame: string): SeenSketch | null =>
  list.find((x) => x.board === board && x.frame === frame) ?? null;

/** A sketch this device keeps in step on `board`: its frame, the record's sketch, and the record's key. */
export interface HeldSketch { frame: ShapeId; sketch: SketchRecord; key: string }

/**
 * The sketches this device keeps on `board` (records filed under `<board>#…`: arrivals and frames made into apps) whose frame is
 * still a frame on the board, each frame once, the newest record first.
 */
export function heldSketches(records: readonly InStepRecord[], board: string, doc: Doc): HeldSketch[] {
  const out: HeldSketch[] = [], frames = new Set<string>();
  for (const r of [...records].reverse()) {
    const s = r.sketch;
    if (!s || !r.key.startsWith(`${board}#`) || frames.has(s.frame) || box(doc, s.frame)?.kind !== "frame") continue;
    frames.add(s.frame);
    out.push({ frame: s.frame as ShapeId, sketch: s, key: r.key });
  }
  return out;
}

/** The sketch as the app has it on the board now: the app's parts still there and not dimmed; and people's shapes with words. */
export interface SketchView { parts: SeenPart[]; here: string[] }

/** What the board shows of the app's sketch now (in the app's page order), and the other shapes with words in its frame. */
export function appView(sketch: SketchRecord, doc: Doc): SketchView {
  const gone = new Set(sketch.gone ?? []);
  const parts = sketch.parts.filter(([id]) => { const s = box(doc, id); return !!s && !gone.has(id) && !s.notInApp; }).map(([id, k, w]): SeenPart => [id, k, w]);
  const ours = new Set(sketch.parts.map(([id]) => id));
  const here: string[] = [];
  for (const [id, s] of doc) {
    if (!isBox(s) || s.parent.id !== sketch.frame || ours.has(id) || s.notInApp || !kindOfShape(s) || !words(s.text)) continue;
    here.push(id);
  }
  return { parts: parts.slice(0, SEEN_LIMITS.parts), here: here.slice(0, SEEN_LIMITS.here) };
}

/** What `view` keeps as seen for `frame` on `board`. */
export const seenFrom = (board: string, frame: string, view: SketchView): SeenSketch =>
  ({ board, frame, parts: view.parts.map(([id, k, w]): SeenPart => [id, k, w]), ...(view.here.length ? { here: [...view.here] } : {}) });

/** One change Builder made since the person looked: a part added, renamed (from `was`, its old shape `wasId`), or taken off. */
export type SketchChange =
  | { change: "added"; id: string; k: WorkScreenKind; t: string }
  | { change: "renamed"; id: string; k: WorkScreenKind; t: string; was: string; wasId: string }
  | { change: "gone"; id: string; k: WorkScreenKind; t: string };

export interface SketchSince {
  /** In the app's page order: added and renamed parts as they are now, then the parts taken off in the order they had. */
  changes: SketchChange[];
  /** A rename is one change. */
  count: number;
  /** The shapes to halo: every part added or renamed, the dimmed part a rename replaced, and every part taken off. */
  halo: string[];
}

const NOTHING: SketchSince = { changes: [], count: 0, halo: [] };

/**
 * What Builder changed on the sketch since `seen`, measured on the board `doc` against the app's view of it now (`now`, from
 * `appView`). Without anything seen (the first look): nothing.
 */
export function sinceSeen(seen: SeenSketch | null, now: SketchView, doc: Doc, sketch: SketchRecord): SketchSince {
  if (!seen) return NOTHING;
  const was = new Set(seen.parts.map(([id]) => id)), here = new Set(seen.here ?? []), nowIds = new Set(now.parts.map(([id]) => id));
  const gone = new Set(sketch.gone ?? []);
  // Added by Builder: one of the app's parts now that was not on the board then (new, or back in the app). A shape people had
  // in the frame then is not news, even when the app has since taken it up.
  let added = now.parts.filter(([id]) => !was.has(id) && !here.has(id));
  // Taken off by Builder: a part seen then that is still on the board, dimmed as not in the app now. One people deleted, or one
  // the record no longer counts as the app's, is not Builder's doing.
  let off = seen.parts.filter(([id]) => { const s = box(doc, id); return !!s && !nowIds.has(id) && (!!s.notInApp || gone.has(id)); });
  // 1. The same kind and words is the same part, wherever it is.
  const same = new Set<string>();
  for (const a of added) {
    const t = off.find((o) => !same.has(o[0]) && o[1] === a[1] && o[2] === a[2]);
    if (t) { same.add(t[0]); same.add(a[0]); }
  }
  added = added.filter(([id]) => !same.has(id));
  off = off.filter(([id]) => !same.has(id));
  // 2. The same kind at the same place among the parts of that kind, then and now: renamed.
  const placeOf = (list: readonly SeenPart[], id: string, k: WorkScreenKind) => list.filter((p) => p[1] === k).findIndex((p) => p[0] === id);
  const pairedOff = new Set<string>();
  const changes: SketchChange[] = [];
  for (const [id, k, t] of now.parts) {
    if (!added.some((a) => a[0] === id)) continue;
    const at = placeOf(now.parts, id, k);
    const o = off.find((x) => !pairedOff.has(x[0]) && x[1] === k && placeOf(seen.parts, x[0], k) === at);
    if (o) { pairedOff.add(o[0]); changes.push({ change: "renamed", id, k, t, was: o[2], wasId: o[0] }); }
    else changes.push({ change: "added", id, k, t });
  }
  for (const [id, k, t] of off) if (!pairedOff.has(id)) changes.push({ change: "gone", id, k, t });
  const halo = changes.flatMap((c) => (c.change === "renamed" ? [c.id, c.wasId] : [c.id]));
  return { changes, count: changes.length, halo };
}

/** The frame's name for the line: its own words, else "the sketch". */
export const sketchName = (doc: Doc, frame: string): string => { const w = words(box(doc, frame)?.text); return w ? `“${w.length > 40 ? `${w.slice(0, 39).trimEnd()}…` : w}”` : "the sketch"; };

/** "Builder changed 3 parts of “Screen” since you looked"; empty with none. */
export function sinceText(count: number, name: string): string {
  return count <= 0 ? "" : `Builder changed ${count === 1 ? "1 part" : `${count} parts`} of ${name} since you looked`;
}

const KIND_WORD: Record<WorkScreenKind, string> = { heading: "Heading", button: "Button", field: "Field" };

/** What Show me says to a screen reader, part by part: "Button “Export”, new. Button “Sign in”, renamed from “Log in”." */
export function sinceSpoken(changes: readonly SketchChange[]): string {
  return changes.map((c) => `${KIND_WORD[c.k]} “${c.t}”, ${c.change === "added" ? "new" : c.change === "renamed" ? `renamed from “${c.was}”` : "taken off"}.`).join(" ");
}

/** How strongly Show me's halo shows `ms` after it began: up over HALO.inMs, held, then faded out; 0 once gone. */
export function haloAlpha(ms: number): number {
  if (!(ms >= 0)) return 0;
  if (ms < HALO.inMs) return Math.max(0.05, ms / HALO.inMs);
  const k = (ms - HALO.inMs - HALO.holdMs) / HALO.outMs;
  if (k <= 0) return 1;
  return k >= 1 ? 0 : 1 - k * k;
}

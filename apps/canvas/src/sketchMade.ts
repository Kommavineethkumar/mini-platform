// The sketch knows its app (Trail, Labs: Canvas `labsTrail`; docs/design/trail.md "The sketch knows its app"). A person drew a
// screen on a board, chose "Make an app from this", and Builder made the app. Builder then says which frame became which app
// (`made` on `work.feedback.canvas`, 1.5), and Canvas keeps that frame as the app's sketch, on this device, exactly as it keeps a
// "Screen" frame Builder drew itself:
//
// - an entry in Trail's book (`mini.canvas.trails.v1`) whose last stop is the Builder app (its name and way back), against the
//   frame, so the frame's comments come home to that app and a later Update finds it as that app's newest arrival;
// - an in-step record (`mini.canvas.instep.v1`) with a `sketch`: the frame and each text or box in it, with its kind (a text a
//   heading, an accent box a button, any other box a field: `kindOfShape`) and words, in the order they sit top to bottom, the
//   same shape a Builder-made sketch has. So the changes people draw come home (sketchChanges.ts) and Update keeps the frame in
//   step (screenSketch.ts `sketchInStepPlan`) unchanged, never undoing a move people made.
//
// The frame itself then says so on the board (`madeIn`, madeIn.ts: the app's name and when, never its project), so everyone on the
// board sees a quiet mark below it, "Made in Builder · <app>" (MadeMark.tsx); on this device it opens the app in Builder. And when
// Builder later puts that app on the board (Put on a board), the frame it already has is brought in step instead of a second
// "Screen" being drawn (`heldSketch`).
//
// Only the app's own words and ids travel or are kept: never who drew the frame, a cursor, a vote or a comment.
//
// Pure, but for `keepMade`, which reads the board, writes the two records and marks the frame.
import { extendTrail, keepTrail, type TrailEntry, type TrailStop } from "@mini/kit";
import type { Kv, MiniCollab, WorkMade } from "@mini/sdk";
import { INSTEP_KEY, INSTEP_LIMITS, keepInStep, readInStep, type InStepRecord, type SketchRecord } from "./boardInStep";
import { readBoardShapes } from "./boardRead";
import type { BoardFeedbackPane } from "./feedbackLink";
import { BOARD_LIMITS } from "./handoff";
import { isBox, readSketched, SKETCHED_LIMITS, type BoxShape, type Doc, type ShapeId, type SketchedPart } from "./model";
import { madeInOf, markMadeOnce } from "./madeIn";
import { kindOfShape } from "./screenSketch";
import { readBook, TRAIL_BOOK_KEY } from "./trail";

/** What follows the board's key in the key of a frame a Builder app was made from (a hand-off's key is `<board>#<id>`). */
const MADE = "#made.";
/** The key a frame made into app `project` is kept under on `board`: one frame per app and board. */
export const madeKey = (board: string, project: string): string => `${board}${MADE}${project}`;
/** Whether an entry of Trail's book is a frame an app was made from, on `board`. */
export const isMadeKey = (key: string, board: string): boolean => key.startsWith(`${board}${MADE}`);

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const words = (s: unknown): string => (typeof s === "string" ? line(s).slice(0, INSTEP_LIMITS.words) : "");
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const box = (doc: Doc, id: string): BoxShape | undefined => { const s = doc.get(id as ShapeId); return isBox(s) ? s : undefined; };

/** Why Canvas would not keep a frame: none such on that board, a shape that is not a frame, or a frame with nothing to keep. */
export type MadeRefusal = "missing" | "not-frame" | "empty";
export type MadePlan = { ok: true; entry: TrailEntry; record: InStepRecord } | { ok: false; reason: MadeRefusal };

export interface MadeInput {
  doc: Doc;
  /** The board's key, as Trail's book files arrivals under it. */
  board: string;
  book: readonly TrailEntry[];
  records: readonly InStepRecord[];
  made: WorkMade;
  now: number;
}

/**
 * The sketch's parts as they sit in the frame now: each text or box directly in it with words, its kind and words, top to bottom
 * (then left to right, as sketchChanges.ts reads the board), so nothing reads as moved at first. A part dimmed as not in an app
 * is left out.
 */
export function framedParts(doc: Doc, frame: string): SketchRecord["parts"] {
  const out: { id: string; k: SketchRecord["parts"][number][1]; w: string; x: number; y: number; i: number }[] = [];
  let i = 0;
  for (const [id, s] of doc) {
    if (!isBox(s) || s.parent.id !== frame || s.notInApp) continue;
    const k = kindOfShape(s), w = words(s.text);
    if (k && w) out.push({ id, k, w, x: s.x, y: s.y, i: i++ });
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x || a.i - b.i).slice(0, INSTEP_LIMITS.sketch).map((p): SketchRecord["parts"][number] => [p.id, p.k, p.w]);
}

/**
 * The parts the frame keeps on the board as the sketch had them when it was made (The board remembers the sketch, sketchKept.ts):
 * `framedParts` by kind and words, at most 40, each cut to 60 characters, as Make an app from this sends them. None when the frame
 * holds no part with words.
 */
export function sketchedFrom(doc: Doc, frame: string): SketchedPart[] | undefined {
  return readSketched(framedParts(doc, frame).slice(0, SKETCHED_LIMITS.parts).map(([, k, w]) => ({ k, t: cut(w, SKETCHED_LIMITS.text) })));
}

/**
 * What keeping `made.frame` as the sketch of app `made.project` writes: the book's entry and the in-step record. Refused when the
 * frame is not one shape on this board, is not a frame, or holds no text or box with words. When this device already keeps that
 * frame for that app, its record is kept as it is (the changes people drew since are still measured from it), and only the name
 * on the entry follows the app's.
 */
export function madePlan(input: MadeInput): MadePlan {
  const { doc, board, made } = input;
  const ids = made.frame.split(",");
  const id = ids[0];
  if (ids.length !== 1 || !id || !doc.has(id as ShapeId)) return { ok: false, reason: "missing" };
  const f = box(doc, id);
  if (f?.kind !== "frame") return { ok: false, reason: "not-frame" };
  const key = madeKey(board, made.project);
  const had = input.records.find((r) => r.key === key && r.sketch?.frame === id);
  const parts = had?.sketch ? had.sketch.parts : framedParts(doc, id);
  if (!parts.length) return { ok: false, reason: "empty" };
  // The path the frame came by (an arrival it sits in, or that put it down), then the app it became.
  const before = [...input.book].reverse().find((e) => e.key.startsWith(`${board}#`) && !isMadeKey(e.key, board) && e.ids?.includes(id))?.trail ?? [];
  const stop: TrailStop = { from: "builder", title: cut(line(made.name), BOARD_LIMITS.title), at: Math.max(0, Math.round(input.now)), back: { project: made.project } };
  const entry: TrailEntry = { key, trail: extendTrail(before, stop), ids: [id] };
  const record: InStepRecord = had ?? { key, frames: [[id, words(f.text)]], notes: [], sketch: { frame: id, parts } };
  return { ok: true, entry, record };
}

/** The newest arrival on `board` from Builder app `project`, oldest-first book. */
const newestFrom = (book: readonly TrailEntry[], board: string, project: string): TrailEntry | undefined =>
  [...book].reverse().find((e) => e.key.startsWith(`${board}#`) && !!e.ids?.length && e.trail.at(-1)?.from === "builder" && e.trail.at(-1)?.back?.project === project);

/**
 * The sketch this board already keeps for Builder app `project`, made from a frame here or drawn by Builder: the newest arrival
 * from that app, when it has a sketch whose frame is still a frame on the board. Put on a board from that app then brings that
 * frame in step rather than drawing a second one. Null otherwise (the app's stickies, or a sketch someone deleted, are drawn anew).
 */
export function heldSketch(book: readonly TrailEntry[], records: readonly InStepRecord[], doc: Doc, board: string, project: string): { entry: TrailEntry; frame: ShapeId } | null {
  const entry = newestFrom(book, board, project);
  const frame = entry && records.find((r) => r.key === entry.key)?.sketch?.frame;
  return entry && frame && box(doc, frame)?.kind === "frame" ? { entry, frame: frame as ShapeId } : null;
}

/**
 * A frame shown as made into an app: the frame, the app's name and when, as the frame itself says (`madeIn`, madeIn.ts); and the
 * app's project when this device knows it (Trail's book), which makes the mark a way to open the app.
 */
export interface MadeMark { frame: ShapeId; app: string; at: number; project?: string }

/**
 * The frames on the board that say an app was made from them (`madeIn`, the board's, so everyone sees it), each once. Where this
 * device keeps that frame as an app's sketch on `board` (the newest such app), the mark knows the app's project too.
 */
export function madeMarks(book: readonly TrailEntry[], board: string | null, doc: Doc): MadeMark[] {
  const known = new Map<ShapeId, { project: string; at: number }>();
  for (const e of board ? book : []) {
    if (!board || !isMadeKey(e.key, board)) continue;
    const frame = e.ids?.[0] as ShapeId | undefined, last = e.trail.at(-1), project = last?.back?.project;
    if (!frame || last?.from !== "builder" || typeof project !== "string") continue;
    const seen = known.get(frame);
    if (!seen || seen.at <= last.at) known.set(frame, { project, at: last.at });
  }
  const out: MadeMark[] = [];
  for (const [frame, s] of doc) {
    const m = madeInOf(s);
    if (!m) continue;
    const project = known.get(frame)?.project;
    out.push({ frame, app: m.name, at: m.at, ...(project ? { project } : {}) });
  }
  return out;
}

// ------------------------------------------------------------------ keeping it (`made`)

// Whoever shows the marks hears when one was kept, so it reads the book again.
const listeners = new Set<() => void>();
/** Hear when a frame was kept as an app's sketch on this device. Returns the way to stop. */
export function onMade(f: () => void): () => void { listeners.add(f); return () => { listeners.delete(f); }; }

// One read-modify-write of the two records at a time, so two quick calls both hold.
let queue: Promise<unknown> = Promise.resolve();

/** What `keepMade` reads of the pane: the host's kv and rooms, the shared board when open here, and a copy board open here. */
export type MadePane = Pick<BoardFeedbackPane, "collab" | "kv" | "doc" | "mark"> & { copy?: { board: string; doc: Doc } | null };

/**
 * `made` on `work.feedback.canvas`: keep frame `m.frame` as the sketch of app `m.project`. On the shared board of the current
 * workspace (no `board`): from the board open here, else read once with presence off (boardRead.ts). On a copy board: only when
 * it is the board open here, since it lives in this pane alone. True when it was kept (or already was); false otherwise, and
 * nothing is written once `until` has passed.
 */
export async function keepMade(m: WorkMade, pane: MadePane, until: number, now: () => number = Date.now): Promise<boolean> {
  const { collab, kv } = pane;
  if (!collab || !kv) return false;
  let scope: string;
  try { scope = collab.scope().key; } catch { return false; }
  // The board's key as App.tsx `boardKey` makes it: the scope, then the copy board's name or nothing for the shared board.
  const board = `${scope}|${m.board ?? ""}`;
  let doc: Doc | null;
  if (m.board !== undefined) doc = pane.copy && pane.copy.board === m.board ? pane.copy.doc : null;
  else doc = pane.doc ?? (await readBoardShapes(collab as MiniCollab, scope).catch(() => null))?.doc ?? null;
  if (!doc) return false;
  const run = queue.then(async () => {
    const [book, records] = [readBook(await kv.get(TRAIL_BOOK_KEY)), readInStep(await kv.get(INSTEP_KEY))];
    const plan = madePlan({ doc, board, book, records, made: m, now: now() });
    if (!plan.ok || now() > until) return false;
    await writeMade(kv, book, records, plan);
    return true;
  });
  queue = run.catch(() => false);
  const ok = await run.catch(() => false);
  // Everyone sees the made mark (madeIn.ts): the frame itself says which app it became, on the board open here, else (the shared
  // board only) through its room opened once with presence off. The device's records stand whether or not that could be written.
  // With the first mark the frame also keeps its parts as drawn (sketchKept.ts), before any Update brings it in step.
  if (ok) {
    const sketched = sketchedFrom(doc, m.frame);
    const here = pane.mark?.(m.frame as ShapeId, m.name, m.board, sketched) ?? null;
    if (here) await here.catch(() => false);
    else if (m.board === undefined) await markMadeOnce(collab as MiniCollab, scope, m.frame as ShapeId, m.name, now(), sketched);
  }
  if (ok) for (const f of [...listeners]) { try { f(); } catch { /* one listener's trouble is its own */ } }
  return ok;
}

async function writeMade(kv: Kv, book: readonly TrailEntry[], records: readonly InStepRecord[], plan: Extract<MadePlan, { ok: true }>): Promise<void> {
  // The frame becomes that app's newest arrival on this board: Update and the comments find it there.
  await kv.set(TRAIL_BOOK_KEY, keepTrail(book, plan.entry));
  await kv.set(INSTEP_KEY, keepInStep(records, plan.record));
}

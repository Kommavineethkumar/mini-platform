// Keeping the board in step (Trail, Labs: Canvas `labsTrail`; docs/design/trail.md "Keeping the board in step"). A Builder app put
// on this board ("Send to… › Put on a board") keeps changing in Builder. When the person there presses "Update the board",
// Builder sends the app as it is now (`work.feedback.canvas`, call `update`) and Canvas brings that arrival up to date in place,
// as one step of the board's Undo, without ever deleting what people made:
//
// - a part whose words match a sticky the app put in its group's frame keeps that sticky exactly as it is (where it is, its
//   colour, its comments, and any edit made to it since);
// - a new part becomes a sticky at the end of its group's frame, laid out as the arrival laid them out (one column, two once the
//   frame is that wide), the frame growing to hold it; a group with no frame yet gets one beside the others;
// - a sticky whose part is no longer in the app is dimmed and marked "Not in the app now" (`notInApp`, one field: when, never
//   who), and the mark comes off when the part comes back;
// - the app's name at the top is changed when it changed, unless someone already wrote over it.
//
// Which stickies and frames the app put down is kept on this device beside Trail's book (`mini.canvas.instep.v1`), with the
// words each sticky was put down with, so a sticky someone moved into the frame by hand, or wrote over, is never taken for one
// of the app's. Arrivals from before this was kept fall back to what the frames hold now.
//
// An arrival drawn as a sketch of the screen (screenSketch.ts) is kept in step by `sketchInStepPlan` there; its record here
// carries one more optional field, `sketch`, so records kept before it still read.
//
// Pure: nothing here touches the host. App.tsx reads the board, commits the ops and keeps the record.
import { WORK_SCREEN_KINDS, type WorkOutline, type WorkScreenKind } from "@mini/sdk";
import { between } from "./fractional";
import { DEFAULT_FILL } from "./kinds";
import { edgePos, isBox, type BoxShape, type Doc, type DocOp, type Rect, type ShapeId, type Tree } from "./model";
import { quoteStickyHeight } from "./seams";
import { TEXT_SIZE } from "./textLayout";

/** Where this device keeps what each Builder arrival put down, by the arrival's key in Trail's book. */
export const INSTEP_KEY = "mini.canvas.instep.v1";
/** The newest this many arrivals are kept, each with at most this many stickies, frames and names. */
export const INSTEP_LIMITS = { arrivals: 20, notes: 200, frames: 16, heads: 8, words: 600, sketch: 120 } as const;

/**
 * A sketch of the screen (screenSketch.ts): its frame, and each part Canvas put in it with its kind and words, in the app's page
 * order as drawn (or as the last update said it). `gone` holds the parts Update dimmed as not in the app now, so a change people
 * draw on one is not news (sketchChanges.ts). `board` is the order, top to bottom, that Update last left the parts in on the
 * board, kept only when it is not the app's (Update does not reorder a column people moved, or one with their shapes in it);
 * `moved` the parts people had moved then that the app had not taken up, so their move stays news. All are the app's own words
 * and ids, never a person.
 */
export interface SketchRecord { frame: string; parts: [id: string, k: WorkScreenKind, words: string][]; gone?: string[]; board?: string[]; moved?: string[] }

/**
 * What one arrival from Builder put down: its name's text shape (with every name Canvas put there), its frames by group, and its
 * stickies with their words; or, for an arrival drawn as a sketch of the screen, the sketch's frame and parts.
 */
export interface InStepRecord {
  key: string;
  head?: { id: string; words: string[] };
  frames: [id: string, group: string][];
  notes: [id: string, words: string][];
  sketch?: SketchRecord;
}

const ID = /^[a-z0-9]{1,16}:\d{1,9}$/;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** One line of words, spaces folded, as the hand-off's parsers read them. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const words = (s: unknown): string => (typeof s === "string" ? line(s).slice(0, INSTEP_LIMITS.words) : "");
const pairs = (v: unknown, max: number): [string, string][] =>
  (Array.isArray(v) ? v : []).flatMap((p): [string, string][] => (Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && ID.test(p[0]) && typeof p[1] === "string" ? [[p[0], words(p[1])]] : [])).slice(-max);
const screenKind = (k: unknown): k is WorkScreenKind => typeof k === "string" && (WORK_SCREEN_KINDS as readonly string[]).includes(k);
/** A sketch as stored: its frame and well-formed parts only; none when there is no frame or no part. */
function readSketch(v: unknown): SketchRecord | undefined {
  const o = rec(v);
  if (!o || typeof o.frame !== "string" || !ID.test(o.frame) || !Array.isArray(o.parts)) return undefined;
  const parts = o.parts.flatMap((p): SketchRecord["parts"] =>
    (Array.isArray(p) && p.length === 3 && typeof p[0] === "string" && ID.test(p[0]) && screenKind(p[1]) && typeof p[2] === "string" ? [[p[0], p[1], words(p[2])]] : [])).slice(-INSTEP_LIMITS.sketch);
  if (!parts.length) return undefined;
  const ids = new Set(parts.map(([id]) => id));
  const some = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((id): id is string => typeof id === "string" && ids.has(id)))] : []);
  const gone = some(o.gone), moved = some(o.moved), board = some(o.board);
  // The board's order is every part once, or nothing (the app's order then stands for it).
  const order = board.length === parts.length && Array.isArray(o.board) && o.board.length === board.length && board.some((id, i) => id !== parts[i]?.[0]);
  return { frame: o.frame, parts, ...(gone.length ? { gone } : {}), ...(order ? { board } : {}), ...(moved.length ? { moved } : {}) };
}

// ------------------------------------------------------------------ the order of a sketch's parts

/** One of a sketch's parts where it sits on the board now (in a list read top to bottom) and when people last edited it. */
export interface PlacedPart { id: string; at: number }

/**
 * The parts to keep in place: the longest run of `cur` (the board's order) still in the order `rank` gives. Of runs as long, the
 * one that keeps fewest of `lean` (parts known to have moved), then the one edited longest ago, so the parts edited last move.
 */
function keptRun(cur: readonly PlacedPart[], rank: ReadonlyMap<string, number>, lean: ReadonlySet<string> = new Set()): Set<string> {
  const list = cur.flatMap((p) => { const i = rank.get(p.id); return i === undefined ? [] : [{ ...p, i, l: lean.has(p.id) ? 1 : 0 }]; });
  type Best = { len: number; l: number; sum: number; prev: number };
  const better = (a: Best, b: Best | undefined) => !b || a.len > b.len || (a.len === b.len && (a.l < b.l || (a.l === b.l && a.sum < b.sum)));
  const best: Best[] = list.map((p) => ({ len: 1, l: p.l, sum: p.at, prev: -1 }));
  list.forEach((p, i) => {
    for (let j = 0; j < i; j++) {
      const o = list[j], b = best[j];
      if (!o || !b || o.i >= p.i) continue;
      const c = { len: b.len + 1, l: b.l + p.l, sum: b.sum + p.at, prev: j };
      if (better(c, best[i])) best[i] = c;
    }
  });
  let end = -1;
  best.forEach((b, i) => { if (better(b, best[end])) end = i; });
  const keep = new Set<string>();
  for (let i = end; i >= 0; i = best[i]?.prev ?? -1) { const p = list[i]; if (p) keep.add(p.id); }
  return keep;
}

/**
 * The parts people moved: those of `cur` (the board's order now) outside the longest run still in `board` (the order the board
 * was last left in, by Canvas or Update), and those `moved` says people had moved before then.
 */
export function peopleMoved(cur: readonly PlacedPart[], board: readonly string[], moved: readonly string[] = []): Set<string> {
  const rank = new Map(board.map((id, i) => [id, i]));
  const keep = keptRun(cur, rank);
  const here = new Set(cur.map((p) => p.id));
  return new Set([...cur.filter((p) => rank.has(p.id) && !keep.has(p.id)).map((p) => p.id), ...moved.filter((id) => here.has(id))]);
}

/**
 * Of the parts `people` moved, those the app has not taken up: outside the longest run of `cur` still in `app` (the app's page
 * order), the parts people moved being the ones that leave it first. A part out of the app's order only because the board did
 * not follow the app is not one; nor is a part people moved to where the app now has it. In the board's order.
 */
export function notTakenUp(cur: readonly PlacedPart[], app: readonly string[], people: ReadonlySet<string>): string[] {
  if (!people.size) return [];
  const keep = keptRun(cur, new Map(app.map((id, i) => [id, i])), people);
  return cur.filter((p) => people.has(p.id) && app.includes(p.id) && !keep.has(p.id)).map((p) => p.id);
}

/** The records as stored, read strictly: well-formed entries only, each key once (the last kept), the newest last. */
export function readInStep(stored: unknown): InStepRecord[] {
  const list = Array.isArray(rec(stored)?.arrivals) ? (rec(stored)?.arrivals as unknown[]) : [];
  const by = new Map<string, InStepRecord>();
  for (const raw of list) {
    const o = rec(raw);
    if (!o || typeof o.key !== "string" || !o.key || o.key.length > 200) continue;
    const h = rec(o.head);
    const head = h && typeof h.id === "string" && ID.test(h.id) && Array.isArray(h.words)
      ? { id: h.id, words: h.words.filter((w): w is string => typeof w === "string").map(words).slice(-INSTEP_LIMITS.heads) } : undefined;
    const sketch = readSketch(o.sketch);
    by.delete(o.key);
    by.set(o.key, { key: o.key, ...(head ? { head } : {}), frames: pairs(o.frames, INSTEP_LIMITS.frames), notes: pairs(o.notes, INSTEP_LIMITS.notes), ...(sketch ? { sketch } : {}) });
  }
  return [...by.values()].slice(-INSTEP_LIMITS.arrivals);
}

/** The records with this one kept (replacing one with the same key), newest last, as stored. */
export const keepInStep = (list: readonly InStepRecord[], r: InStepRecord) =>
  ({ v: 1, arrivals: [...list.filter((x) => x.key !== r.key), r].slice(-INSTEP_LIMITS.arrivals) });

/**
 * What a "Put on a board" from Builder put down, read from its create ops: the name, the frames and the stickies; for a sketch
 * of the screen, the text and boxes inside its frame (a text a heading, an accent box a button, any other box a field).
 */
export function arrivalRecord(key: string, ops: readonly DocOp[], title: string): InStepRecord {
  const frames: [string, string][] = [], notes: [string, string][] = [];
  const top = new Set<string>(), sketch: SketchRecord["parts"] = [];
  let head: InStepRecord["head"], sketchFrame: string | undefined;
  for (const op of ops) {
    if (op.op !== "create" || !isBox(op.shape)) continue;
    const s = op.shape;
    if (s.kind === "frame" && s.parent.id === "root") { frames.push([op.id, words(s.text)]); top.add(op.id); }
    else if (s.kind === "sticky") notes.push([op.id, words(s.text)]);
    else if ((s.kind === "text" || s.kind === "rect") && top.has(s.parent.id) && (sketchFrame ?? s.parent.id) === s.parent.id) {
      sketchFrame = s.parent.id;
      sketch.push([op.id, s.kind === "text" ? "heading" : s.fill === "accent" ? "button" : "field", words(s.text)]);
    } else if (s.kind === "text" && s.parent.id === "root" && !head && words(s.text) === line(title)) head = { id: op.id, words: [words(s.text)] };
  }
  return {
    key, ...(head ? { head } : {}), frames: frames.slice(-INSTEP_LIMITS.frames), notes: notes.slice(-INSTEP_LIMITS.notes),
    ...(sketchFrame && sketch.length ? { sketch: { frame: sketchFrame, parts: sketch.slice(-INSTEP_LIMITS.sketch) } } : {}),
  };
}

/** The same layout as an arrival (handoff.ts `arrivalOps`): sticky width, its least height, the gaps. */
const NOTE_W = 200;
const NOTE_MIN = 120;
const GAP = 24;
const FRAME_GAP = 40;
const HEAD_GAP = 48;
/** The line the arrival writes under the name: "From Builder · <day>". */
const SOURCE_LINE = /^From (Creative|Builder) · /;

/** Whether an item matches a sticky's words: the same words, or (an item cut to fit the link) the start of them. */
export function sameWords(item: string, of: string): boolean {
  if (item === of) return true;
  if (!item.endsWith("…")) return false;
  const start = item.slice(0, -1).trimEnd();
  return start.length > 0 && of.startsWith(start);
}

export interface InStepInput {
  doc: Doc;
  tree: Tree;
  /** Where a shape is on the board (Layout `bounds`), for placing a new frame. */
  bounds(id: ShapeId): Rect | undefined;
  /** The arrival's top-level shapes, as Trail's book kept them. */
  ids: readonly string[];
  key: string;
  record: InStepRecord | null;
  outline: WorkOutline;
  nextId: () => ShapeId;
  now: number;
}

export interface InStepPlan {
  /** One list of ops: one step of the board's Undo. Empty when the board already says what the app says. */
  ops: DocOp[];
  /** New stickies. */
  added: ShapeId[];
  /** Stickies whose part came back: their mark comes off. */
  back: ShapeId[];
  /** Stickies whose part is no longer in the app: marked, never deleted. */
  gone: ShapeId[];
  /** Frames made for a group the arrival had none for. */
  frames: ShapeId[];
  /** How many shapes the ops create. */
  creates: number;
  /** Whether the name at the top changes. */
  titled: boolean;
  /** What the arrival has put down, once the ops are in. */
  record: InStepRecord;
}

interface AppNote { id: ShapeId; words: string; frame: ShapeId; marked: boolean }

/**
 * The app's name at the top of an arrival: the recorded text shape, else the top-level text that is not the "From Builder"
 * line, highest first; and the op that changes it to the outline's name, unless someone wrote over it (its words are none
 * Canvas put there). Shared by the sticky arrival and the sketch of the screen (screenSketch.ts).
 */
export function titleStep(input: Pick<InStepInput, "doc" | "ids" | "record" | "outline">): { headId?: ShapeId; ops: DocOp[]; titled: boolean; head?: InStepRecord["head"] } {
  const { doc, record, outline } = input;
  const box = (id: string): BoxShape | undefined => { const s = doc.get(id as ShapeId); return isBox(s) ? s : undefined; };
  const top = input.ids.filter((id) => box(id));
  const headId = record?.head && box(record.head.id)?.kind === "text" ? (record.head.id as ShapeId)
    : top.filter((id) => box(id)?.kind === "text" && !SOURCE_LINE.test(words(box(id)?.text))).sort((a, b) => (box(a)?.y ?? 0) - (box(b)?.y ?? 0))[0] as ShapeId | undefined;
  const ops: DocOp[] = [];
  let titled = false;
  const heads = [...(record?.head?.words ?? [])];
  const h = headId ? box(headId) : undefined;
  if (headId && h) {
    const now = words(h.text);
    const ours = !record?.head || heads.includes(now);
    if (ours && now !== outline.title) { ops.push({ op: "update", id: headId, patch: { text: outline.title } }); titled = true; }
    if (!heads.includes(now) && !record?.head) heads.push(now);
    if (titled) heads.push(outline.title);
  }
  return { ...(headId ? { headId, head: { id: headId, words: [...new Set(heads)].slice(-INSTEP_LIMITS.heads) } } : {}), ops, titled };
}

/**
 * The ops that bring an arrival from Builder in step with `outline`, or null when nothing of the arrival is left on the board
 * to update (it was undone or deleted).
 */
export function inStepPlan(input: InStepInput): InStepPlan | null {
  const { doc, tree, record, outline } = input;
  const box = (id: string): BoxShape | undefined => { const s = doc.get(id as ShapeId); return isBox(s) ? s : undefined; };
  const top = input.ids.filter((id) => box(id));
  // The group frames: as recorded when the arrival (or a later update) put them down, else as they are named now.
  const frameOf = new Map<string, ShapeId>();
  const frameIds = new Set<ShapeId>();
  const known = record ? record.frames : top.flatMap((id): [string, string][] => (box(id)?.kind === "frame" ? [[id, words(box(id)?.text)]] : []));
  for (const [id, group] of known) {
    if (box(id)?.kind !== "frame" || frameOf.has(group)) continue;
    frameOf.set(group, id as ShapeId);
    frameIds.add(id as ShapeId);
  }
  // The app's stickies, in their group's frame now: a recorded one by the words it was put down with; without a record, every
  // sticky the frames hold. One moved out of every such frame is left alone.
  const notes: AppNote[] = [];
  const noteAt = (id: string, w: string) => {
    const s = box(id), frame = tree.parents.get(id as ShapeId);
    if (s?.kind !== "sticky" || !frame || frame === "root" || !frameIds.has(frame)) return;
    notes.push({ id: id as ShapeId, words: w, frame, marked: !!s.notInApp });
  };
  if (record) for (const [id, w] of record.notes) noteAt(id, w);
  else for (const f of frameIds) for (const c of tree.children.get(f) ?? []) noteAt(c, words(box(c)?.text));
  const title = titleStep(input);
  const headId = title.headId;
  if (!top.length && !notes.length && !headId) return null;

  const ops: DocOp[] = [];
  const used = new Set<ShapeId>();
  const back: ShapeId[] = [], gone: ShapeId[] = [], added: ShapeId[] = [], frames: ShapeId[] = [];
  const fresh = new Map<string, string[]>();
  for (const g of outline.groups) {
    const frame = frameOf.get(g.title);
    const pool = frame ? notes.filter((n) => n.frame === frame) : [];
    for (const item of g.items) {
      const hit = pool.find((n) => !used.has(n.id) && n.words === item) ?? pool.find((n) => !used.has(n.id) && sameWords(item, n.words));
      if (!hit) { fresh.set(g.title, [...(fresh.get(g.title) ?? []), item]); continue; }
      used.add(hit.id);
      if (hit.marked) { back.push(hit.id); ops.push({ op: "update", id: hit.id, patch: { notInApp: undefined } }); }
    }
  }
  for (const n of notes) {
    if (used.has(n.id) || n.marked) continue;
    gone.push(n.id);
    ops.push({ op: "update", id: n.id, patch: { notInApp: { at: Math.max(0, Math.round(input.now)) } } });
  }

  // New parts: at the end of their frame, or in a new frame beside the others.
  const kept: [string, string][] = [...(record?.notes ?? notes.map((n): [string, string] => [n.id, n.words]))];
  const keptFrames: [string, string][] = [...frameOf].map(([group, id]) => [id, group]);
  const sticky = (parent: ShapeId, pos: string, x: number, y: number, h: number, text: string): ShapeId => {
    const id = input.nextId();
    const shape: BoxShape = { kind: "sticky", parent: { id: parent, pos }, x, y, w: NOTE_W, h, rot: 0, ...DEFAULT_FILL.sticky, text };
    ops.push({ op: "create", id, shape });
    added.push(id);
    kept.push([id, words(text)]);
    return id;
  };
  /** Lays `items` out in rows of `cols` from `y`, after the child at `lastPos`; returns the bottom of the last row. */
  const lay = (frame: ShapeId, items: readonly string[], cols: number, y: number, lastPos: string | null): number => {
    let pos = lastPos, ry = y;
    for (let r = 0; r * cols < items.length; r++) {
      const row = items.slice(r * cols, r * cols + cols);
      const hs = row.map((t) => quoteStickyHeight(t, NOTE_W, NOTE_MIN, TEXT_SIZE));
      row.forEach((t, c) => { pos = between(pos, null); sticky(frame, pos, GAP + c * (NOTE_W + GAP), ry, hs[c] ?? NOTE_MIN, t); });
      ry += Math.max(...hs) + GAP;
    }
    return ry;
  };
  const frameRects = [...frameIds].map((id) => input.bounds(id)).filter((b): b is Rect => !!b);
  const headRects = top.filter((id) => box(id)?.kind === "text").map((id) => input.bounds(id as ShapeId)).filter((b): b is Rect => !!b);
  let nextX = frameRects.length ? Math.max(...frameRects.map((b) => b.x + b.w)) + FRAME_GAP : headRects.length ? Math.min(...headRects.map((b) => b.x)) : 0;
  const nextY = frameRects.length ? Math.min(...frameRects.map((b) => b.y)) : headRects.length ? Math.max(...headRects.map((b) => b.y + b.h)) + HEAD_GAP : 0;
  let rootPos: string | null = null;
  for (const g of outline.groups) {
    const items = fresh.get(g.title);
    if (!items?.length) continue;
    const at = frameOf.get(g.title);
    const f = at ? box(at) : undefined;
    if (at && f) {
      const kids = (tree.children.get(at) ?? []).map((id) => ({ id, s: box(id) })).filter((k): k is { id: ShapeId; s: BoxShape } => !!k.s);
      const bottom = kids.length ? Math.max(...kids.map((k) => k.s.y + k.s.h)) + GAP : GAP + 8;
      const cols = f.w >= 2 * NOTE_W + 3 * GAP ? 2 : 1;
      const last = tree.children.get(at)?.at(-1);
      const end = lay(at, items, cols, bottom, last ? doc.get(last)?.parent.pos ?? null : null);
      const w = Math.max(f.w, cols * NOTE_W + (cols + 1) * GAP), h = Math.max(f.h, Math.round(end));
      if (w !== f.w || h !== f.h) ops.push({ op: "update", id: at, patch: { w, h } });
      continue;
    }
    // A group the arrival had no frame for: a new frame beside the others, as the arrival would have drawn it.
    if (!top.length) continue;
    if (frameOf.has(g.title)) continue;
    const id = input.nextId();
    const cols = items.length > 6 ? 2 : 1;
    rootPos = rootPos ? between(rootPos, null) : edgePos(doc, tree, "root", "front");
    const shape: BoxShape = { kind: "frame", parent: { id: "root", pos: rootPos }, x: Math.round(nextX), y: Math.round(nextY), w: cols * NOTE_W + (cols + 1) * GAP, h: NOTE_MIN + 2 * GAP, rot: 0, ...DEFAULT_FILL.frame, text: g.title };
    ops.push({ op: "create", id, shape });
    frames.push(id);
    keptFrames.push([id, g.title]);
    const end = lay(id, items, cols, GAP + 8, null);
    shape.h = Math.max(shape.h, Math.round(end));
    nextX += shape.w + FRAME_GAP;
  }

  ops.push(...title.ops);
  // Frames' new heights were set on their create op's shape after it went in; the op holds the same object.
  return {
    ops, added, back, gone, frames, titled: title.titled,
    creates: added.length + frames.length,
    record: {
      key: input.key,
      ...(title.head ? { head: title.head } : {}),
      frames: keptFrames.slice(-INSTEP_LIMITS.frames),
      notes: kept.slice(-INSTEP_LIMITS.notes),
    },
  };
}

/** "3 new, 1 not in the app now": what changed, in plain words; "the name" when only that did. */
export function inStepWords(added: number, gone: number, titled = false): string {
  const parts = [...(added ? [`${added} new`] : []), ...(gone ? [`${gone} not in the app now`] : [])];
  return parts.length ? parts.join(", ") : titled ? "the name" : "nothing changed";
}

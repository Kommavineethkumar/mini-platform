// The board's side of what it became elsewhere (Labs, `labsOutAndBack`; docs/design/boards-out-and-back.md): a frame, or the whole board,
// read as the lines inStep.ts compares, and the changes that come from the other side put on the board as one step of its Undo.
//
// - Read in the order a person reads: what stands outside the frames first, then each frame with what it holds, as boardWords.ts does.
//   A quote's words are its own, without the last line that names where they came from. A card's words are its title.
// - A new line becomes a sticky at the end of its frame, laid out as an arrival (stickyRows.ts); the frame grows down to hold it, or
//   to the right when a shape is in the way below. A heading no frame has becomes a frame beside the others.
//
// Pure: no DOM, no host.
import { sourceLabel } from "@mini/sdk";
import { ownWords, type WordsBoard } from "./boardWords";
import { cardOf, editCard } from "./cards";
import { overWords, type NoteGroup, type NoteItem } from "./copyNote";
import type { CopyLine } from "./copies";
import { between } from "./fractional";
import { line, readingOrder } from "./handoff";
import type { BoardEdit, Made, Place } from "./inStep";
import { DEFAULT_FILL } from "./kinds";
import { siteOf } from "./linkCards";
import { connectorsOf, descendants, edgePos, isBox, MAX_TEXT, removeOps, type BoxShape, type Doc, type DocOp, type ParentId, type Rect, type ShapeId, type Tree } from "./model";
import { FRAME_GAP, GAP, layStickies, NOTE_MIN, NOTE_W } from "./stickyRows";
import { heightFor } from "./textFit";
import { TEXT_SIZE, cutText } from "./textLayout";
import { settledMarks, wordLook } from "./wordStyle";

export interface BoardRead {
  /** What it is called: the frame's name, or null for a whole board, whose name is not on it. */
  title: string | null;
  groups: NoteGroup[];
  /** Every line and frame, in reading order (`shape === frame` for a frame). */
  lines: CopyLine[];
  items: ReadonlyMap<ShapeId, NoteItem>;
}

const plainLabel = (s: string): string => line(s).replace(/\[/g, "(").replace(/\]/g, ")");

/** One shape's words as they leave, or null when it has none. */
export function itemOf(b: Pick<WordsBoard, "doc" | "sourceOf">, id: ShapeId, frame: ShapeId | null): NoteItem | null {
  const s = b.doc.get(id);
  if (!isBox(s) || s.kind === "frame") return null;
  const card = cardOf(s), text = (card?.title ?? s.text ?? "").trim(), source = card ? null : b.sourceOf(id);
  const words = ownWords(text, source), at = { shape: id, frame, ...(source ? { source } : {}) };
  if (words) return { ...at, words, ...(s.kind === "text" ? { text: true } : {}) };
  if (!source) return null;
  return { ...at, words: plainLabel(source.kind === "page" ? source.title || siteOf(source.url) : sourceLabel(source)), bare: true };
}

/**
 * One frame, or with null the whole board. `was` is what both sides had last: a frame with no name of its own is called what it was
 * called then, since "Frame 2" is the board counting and not a person naming it.
 */
export function readBoardWords(b: WordsBoard, scope: ShapeId | null, was: readonly CopyLine[] = []): BoardRead {
  const at = (id: ShapeId) => b.bounds(id) ?? { x: 0, y: 0 }, inOrder = (ids: readonly ShapeId[]) => [...ids].sort((p, q) => readingOrder(at(p), at(q)));
  const isFrame = (id: ShapeId) => b.doc.get(id)?.kind === "frame", called = new Map(was.filter((l) => l.shape === l.frame).map((l) => [l.shape, l.words]));
  const own = (id: ShapeId): string => { const s = b.doc.get(id); return isBox(s) ? line(s.text ?? "") : ""; };
  const name = (id: ShapeId) => own(id) || called.get(id) || b.frameName(id);
  const groups: NoteGroup[] = [], lines: CopyLine[] = [], items = new Map<ShapeId, NoteItem>();
  const read = (frame: ShapeId | null, within: readonly ShapeId[], level: number) => {
    const found: NoteItem[] = [], frames: ShapeId[] = [];
    const walk = (ids: readonly ShapeId[]) => {
      for (const id of inOrder(ids)) {
        if (isFrame(id)) { frames.push(id); continue; }
        const item = itemOf(b, id, frame);
        if (item) { found.push(item); items.set(id, item); }
        walk(b.tree.children.get(id) ?? []);
      }
    };
    walk(within);
    // A frame with no name and nothing written in it is not a heading over nothing.
    if (frame === null || frame === scope || found.length || own(frame) || called.has(frame)) groups.push({ frame, title: frame ? name(frame) : "", level, items: found });
    if (frame) lines.push({ shape: frame, frame, words: name(frame) });
    lines.push(...found.map((f) => ({ shape: f.shape, frame, words: f.words })));
    for (const f of inOrder(frames)) read(f, b.tree.children.get(f) ?? [], level + 1);
  };
  read(scope, scope ? b.tree.children.get(scope) ?? [] : b.tree.children.get("root") ?? [], 1);
  return { title: scope ? name(scope) : null, groups, lines, items };
}

/** How many things in a frame carry no words, or stand in a frame inside it: with any, the frame is not offered to be removed. */
export function holdsBesides(doc: Doc, tree: Tree, items: ReadonlyMap<ShapeId, unknown>, frame: ShapeId): number {
  return descendants(tree, frame).filter((id) => !items.has(id) && isBox(doc.get(id))).length;
}

export interface BoardOpsInput {
  doc: Doc; tree: Tree;
  bounds(id: ShapeId): Rect | undefined;
  sourceOf: WordsBoard["sourceOf"];
  /** The frame this is about, or null for the whole board. */
  scope: ShapeId | null;
  edits: readonly BoardEdit[];
  nextId(): ShapeId;
  /** How new words go over a shape's own; as a note's do without it (copyNote.ts `overWords`). */
  over?: (was: string, next: string) => string;
  /** How wide the board's words are; near enough without it. */
  measure?: (text: string) => number;
}
export interface BoardOps {
  /** One list, one step of the board's Undo. */
  ops: DocOp[];
  made: Made;
  /** The new stickies. */
  added: ShapeId[];
  /** How many shapes the ops create. */
  creates: number;
}

const nearly = (text: string): number => text.length * TEXT_SIZE * 0.55;
const overlap = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const NEW_FRAME_MIN = NOTE_MIN + 2 * GAP;
/** Room for a frame's name, drawn above its box. */
const TOP = GAP + 8;
const OUTSIDE_COLS = 4;
/** What stays between two frames, one over the other, when the upper one grows: room for the lower one's name. */
const ROOM = 2 * GAP;

/** The words a shape is given: its rows that say the same stay as they are, and a last line that names where it came from stays the last. */
function newText(s: BoxShape, words: string, source: ReturnType<WordsBoard["sourceOf"]>, over = overWords): string {
  const text = s.text ?? "", own = ownWords(text, source), rows = text.trim().split(/\r\n?|\n/);
  const plain = over(own === text.replace(/\r\n?/g, "\n").trim() ? text : own, words);
  if (!source || own === rows.join("\n")) return cutText(plain, MAX_TEXT);
  const tail = own ? rows.slice(-1) : rows.slice(1), whole = [plain, ...tail].join("\n");
  return whole.length <= MAX_TEXT && ownWords(whole, source) === plain ? whole : cutText(plain, MAX_TEXT);
}

export function boardOps(input: BoardOpsInput): BoardOps {
  const { doc, tree, edits } = input, measure = input.measure ?? nearly, ops: DocOp[] = [], added: ShapeId[] = [];
  const lines = new Map<string, ShapeId>(), frames = new Map<string, ShapeId>();
  const box = (id: ShapeId): BoxShape | undefined => { const s = doc.get(id); return isBox(s) ? s : undefined; };
  const moved = new Set(edits.flatMap((e) => (e.do === "move" ? [e.shape] : []))), removed = new Set(edits.flatMap((e) => (e.do === "remove" ? [e.shape] : [])));

  for (const e of edits) {
    if (e.do === "name") { ops.push({ op: "update", id: e.frame, patch: { text: cutText(line(e.words), MAX_TEXT) } }); continue; }
    const s = e.do === "words" ? box(e.shape) : undefined;
    if (e.do !== "words" || !s) continue;
    if (cardOf(s)) { ops.push({ op: "update", id: e.shape, patch: editCard(s, { title: line(e.words) }) }); continue; }
    const text = newText(s, e.words, input.sourceOf(e.shape), input.over), marks = settledMarks({ text, textMarks: s.textMarks }), h = heightFor(s.kind, text, s.w, s.h, measure, TEXT_SIZE, wordLook(s, text));
    ops.push({ op: "update", id: e.shape, patch: { text, ...(s.textMarks === undefined ? {} : { textMarks: marks }), ...(h > s.h ? { h } : {}) } });
  }

  // What comes into each place, all at once, so a frame grows once.
  const into = new Map<string, { to: Place; adds: { key: string; words: string }[]; moves: ShapeId[] }>();
  for (const e of edits) {
    if (e.do !== "add" && e.do !== "move") continue;
    const at = into.get(e.to.id) ?? { to: e.to, adds: [], moves: [] };
    into.set(e.to.id, at);
    if (e.do === "add") at.adds.push(e); else at.moves.push(e.shape);
  }
  const roots = (tree.children.get("root") ?? []).filter((id) => box(id)), rects = new Map(roots.flatMap((id) => { const b = input.bounds(id); return b ? [[id, b] as const] : []; }));
  const all = [...rects.values()], left = all.length ? Math.min(...all.map((b) => b.x)) : 0;
  let right = all.length ? Math.max(...all.map((b) => b.x + b.w)) + FRAME_GAP : 0, low = all.length ? Math.max(...all.map((b) => b.y + b.h)) + 2 * GAP : 0;
  const topOf = roots.filter((id) => box(id)?.kind === "frame").flatMap((id) => rects.get(id)?.y ?? []), top = topOf.length ? Math.min(...topOf) : all.length ? Math.min(...all.map((b) => b.y)) : 0;
  let front: string | null = null;
  const atFront = (): string => { front = front ? between(front, null) : edgePos(doc, tree, "root", "front"); return front; };

  /** The look of a new note: that of the last note of the frame it goes into, when that is an ordinary one, else a new sticky's. */
  const likeIn = (parent: ParentId): Pick<BoxShape, "w" | "h" | "fill" | "stroke"> => {
    const kids = parent === "root" ? [] : (tree.children.get(parent) ?? []).flatMap((id) => { const s = box(id); return s?.kind === "sticky" && !cardOf(s) && !removed.has(id) ? [s] : []; });
    const s = kids.at(-1);
    // One that grew for a lot of words hands on its width, not its height.
    return s && s.w >= 80 && s.w <= 2 * NOTE_W ? { w: s.w, h: Math.max(80, Math.min(s.h, s.w)), fill: s.fill, stroke: s.stroke } : { w: NOTE_W, h: NOTE_MIN, ...DEFAULT_FILL.sticky };
  };
  /** Puts what comes in down from `y`, `x` in from the left; says how far it reaches. */
  const fill = (parent: ParentId, what: { adds: { key: string; words: string }[]; moves: ShapeId[] }, x: number, y: number, cols: number, last: string | null): { w: number; h: number } => {
    let pos = last, wide = 0, n = 0;
    const like = likeIn(parent);
    let down = layStickies(what.adds.map((a) => a.words), cols, y, last, (p, sx, sy, h, text) => {
      const id = input.nextId();
      ops.push({ op: "create", id, shape: { kind: "sticky", parent: { id: parent, pos: p }, x: Math.round(x - GAP + sx), y: Math.round(sy), w: like.w, h, rot: 0, fill: like.fill, stroke: like.stroke, text: cutText(text, MAX_TEXT) } });
      lines.set(what.adds[n++]?.key ?? "", id);
      added.push(id);
      pos = p;
      wide = Math.max(wide, x - GAP + sx + like.w);
    }, like);
    for (const id of what.moves) {
      const s = box(id);
      if (!s) continue;
      pos = between(pos, null);
      ops.push({ op: "update", id, patch: { parent: { id: parent, pos }, x: Math.round(x), y: Math.round(down) } });
      down += s.h + GAP;
      wide = Math.max(wide, x + s.w);
    }
    return { w: wide + GAP, h: Math.round(down) };
  };
  /** How large each frame gets: written once, when everything has its place. */
  const grown = new Map<ShapeId, { w: number; h: number }>();
  const grow = (id: ShapeId, w: number, h: number) => { const g = grown.get(id), s = box(id); if (s) grown.set(id, { w: Math.max(s.w, g?.w ?? 0, Math.round(w)), h: Math.max(s.h, g?.h ?? 0, Math.round(h)) }); };
  const kidsOf = (frame: ShapeId) => (tree.children.get(frame) ?? []).flatMap((id) => { const s = box(id); return s ? [{ id, s }] : []; });
  const lastPos = (frame: ShapeId): string | null => { const id = tree.children.get(frame)?.at(-1); return id ? doc.get(id)?.parent.pos ?? null : null; };
  /** A frame that grew inside another: what stands under it there moves down as far as it has to, and the frame around them grows, the innermost first. */
  const makeRoom = () => {
    const outer = (id: ShapeId): ShapeId | null => { const p = doc.get(id)?.parent.id; return p && p !== "root" && box(p)?.kind === "frame" ? p : null; };
    const deep = (id: ShapeId): number => { let n = 0; for (let p = outer(id); p && n < 50; p = outer(p)) n++; return n; };
    const todo = new Set([...grown.keys()].flatMap((id) => outer(id) ?? []));
    while (todo.size) {
      const at = [...todo].sort((a, b) => deep(b) - deep(a))[0] as ShapeId, stood: { from: number; to: number }[] = [];
      todo.delete(at);
      const down = (y: number): number => Math.max(0, ...stood.flatMap((t) => (t.from <= y ? [t.to + Math.min(y - t.from, ROOM) - y] : [])));
      let low = 0, changed = false;
      for (const { id, s } of kidsOf(at).filter((k) => !moved.has(k.id) && !removed.has(k.id)).sort((a, b) => a.s.y - b.s.y)) {
        const by = down(s.y), h = grown.get(id)?.h ?? s.h;
        if (by) ops.push({ op: "update", id, patch: { y: s.y + by } });
        if (by || h !== s.h) changed = true;
        stood.push({ from: s.y + s.h, to: s.y + by + h });
        low = Math.max(low, s.y + by + h);
      }
      if (!changed) continue;
      // What came in was laid out under the frames as they were, so it moves down as one.
      const came = ops.flatMap((o) => {
        const to = o.op === "create" ? (isBox(o.shape) ? o.shape : null) : o.op === "update" && o.patch.parent ? (o.patch as { parent: { id: ParentId }; y: number }) : null;
        return to?.parent.id === at ? [{ to, h: "h" in to && typeof to.h === "number" ? to.h : box(o.id)?.h ?? 0 }] : [];
      });
      const by = Math.max(0, ...came.map((c) => down(c.to.y)));
      for (const c of came) { c.to.y += by; low = Math.max(low, c.to.y + c.h); }
      const was = grown.get(at)?.h ?? box(at)?.h ?? 0;
      grow(at, 0, low + GAP);
      const next = outer(at);
      if (next && (grown.get(at)?.h ?? 0) > was) todo.add(next);
    }
  };
  /** Frames inside the one this is about that grow it too. */
  let inner = 0, lastInner: string | null = null;
  for (const [id, what] of into) {
    if (id === "") {
      const got = fill("root", what, left, low, OUTSIDE_COLS, atFront());
      low = got.h + GAP;
      front = null;
      continue;
    }
    const at = what.to.frame, f = at ? box(at) : undefined;
    if (at && f) {
      const kids = kidsOf(at).filter((k) => !moved.has(k.id) || what.moves.includes(k.id)), bottom = Math.max(TOP, ...kids.map((k) => k.s.y + k.s.h + GAP), at === input.scope ? inner : 0);
      const cols = f.w >= 2 * likeIn(at).w + 3 * GAP ? 2 : 1, here = rects.get(at);
      const covers = (w: number, h: number) => !!here && [...rects].some(([other, b]) => other !== at && !overlap(here, b) && overlap({ ...here, w, h }, b));
      // How tall it gets is known only once it is laid out, so it is laid out here first, on nothing.
      const mark = { ops: ops.length, added: added.length }, kept = new Map(lines);
      let got = fill(at, what, GAP, bottom, cols, lastPos(at));
      let w = Math.max(f.w, got.w), h = Math.max(f.h, got.h);
      if (covers(w, h) && kids.length) {
        const side = Math.max(...kids.map((k) => k.s.x + k.s.w)) + GAP, try2 = { ops: ops.splice(mark.ops), added: added.splice(mark.added), lines: new Map(lines), w, h };
        lines.clear();
        for (const [k, v] of kept) lines.set(k, v);
        got = fill(at, what, side, TOP, cols, lastPos(at));
        w = Math.max(f.w, got.w); h = Math.max(f.h, got.h);
        if (covers(w, h)) {
          ops.splice(mark.ops, Number.POSITIVE_INFINITY, ...try2.ops);
          added.splice(mark.added, Number.POSITIVE_INFINITY, ...try2.added);
          lines.clear();
          for (const [k, v] of try2.lines) lines.set(k, v);
          w = try2.w; h = try2.h;
        }
      }
      grow(at, w, h);
      if (at === input.scope) inner = Math.max(inner, got.h);
      continue;
    }
    // A heading no frame has: a frame of its own, beside the others, or inside the frame this is about.
    const frame = input.nextId(), cols = what.adds.length > 6 ? 2 : 1, outer = input.scope ? box(input.scope) : undefined;
    const inside = input.scope && outer ? input.scope : null, y = inside ? Math.max(TOP, inner, ...kidsOf(inside).map((k) => k.s.y + k.s.h + GAP)) + GAP : top;
    const shape: BoxShape = {
      kind: "frame", parent: inside ? { id: inside, pos: between(lastInner ?? lastPos(inside), null) } : { id: "root", pos: atFront() },
      x: inside ? GAP : Math.round(right), y: Math.round(y), w: cols * NOTE_W + (cols + 1) * GAP, h: NEW_FRAME_MIN, rot: 0, ...DEFAULT_FILL.frame, text: cutText(line(what.to.title), MAX_TEXT),
    };
    ops.push({ op: "create", id: frame, shape });
    frames.set(id, frame);
    if (inside) lastInner = shape.parent.pos;
    const got = fill(frame, what, GAP, TOP, cols, null);
    // The op holds the same object, so the frame is made as large as what it holds needs.
    shape.w = Math.max(shape.w, got.w); shape.h = Math.max(shape.h, got.h);
    right += shape.w + FRAME_GAP;
    if (inside && outer) {
      inner = y + shape.h + GAP;
      grow(inside, shape.w + 2 * GAP, inner);
    }
  }

  makeRoom();
  for (const [id, g] of grown) { const s = box(id); if (s && (s.w !== g.w || s.h !== g.h)) ops.push({ op: "update", id, patch: { w: g.w, h: g.h } }); }

  // Last, what goes: after what it held has been moved out. A frame goes only when nothing is left in it.
  const drops = edits.flatMap((e) => (e.do === "drop" && !into.has(e.frame) && kidsOf(e.frame).every((k) => moved.has(k.id) || removed.has(k.id)) ? [e.frame] : []));
  const going = removeOps(doc, tree, [...removed].filter((id) => doc.has(id))), gone = new Set(going.map((o) => o.id));
  ops.push(...going);
  for (const f of drops) {
    if (!doc.has(f)) continue;
    // Lines drawn inside it go with it, and those that end on it.
    for (const c of [...(tree.children.get(f) ?? []).filter((id) => !moved.has(id)), ...connectorsOf(doc, [f])]) if (!gone.has(c)) { gone.add(c); ops.push({ op: "delete", id: c }); }
    ops.push({ op: "delete", id: f });
  }
  return { ops, made: { lines, frames }, added, creates: added.length + frames.size };
}

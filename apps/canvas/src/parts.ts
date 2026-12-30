// Parts: a frame, or a few shapes, kept once and used in many places. The original stays on the board it was made on; every
// linked copy follows it, on any board of the same workspace or project, and may still say something of its own.
//
// How it is stored. The original is an ordinary frame marked `part: { key }`. What it looks like now is kept in the place's
// room `canvas.parts`, one entry a part, so a copy can follow an original that is on another board. A copy is made of ordinary
// shapes too, its frame marked `part: { key, copy }` and each shape `piece: { of, b }`: which shape of the original it is, and how
// that one looked when the copy last followed it. What differs from `b` is the copy's own (its words, colours, size of words,
// hidden or not) and is kept; everything else is the original's. So exports, search, links and builds that know none of this see
// plain shapes. Deleting the entry leaves copies as they stand.
//
// The board follows quietly (`syncOps` through edits.ts `settle`): no step of Undo, as nobody did it on purpose there.
// Pure: no DOM, no host. The room is useParts.ts, what the person sees PartsPanel.tsx and PartBar.tsx.
import type { CollabEntry } from "@mini/sdk";
import { cleanTitle, TITLE_MAX } from "./boards";
import type { CopiedShapes } from "./boardClipboard";
import { between } from "./fractional";
import { frameAroundOps } from "./framing";
import {
  attached, edgePos, frameAt, isBox, isConnector, isShapeId, placeIn, removeOps, validShape, withContents,
  type BoxShape, type Doc, type DocOp, type End, type ParentId, type PartMark, type PieceLook, type PieceMark, type Shape, type ShapeId, type Tree,
} from "./model";
import type { Layout } from "./spatial";
import type { TeamPerson } from "./teamBoards";
import type { Pt } from "./tools";
import { apply, invert, localMatrix, multiply } from "./transform";

export const PARTS_ROOM = "canvas.parts";
/** Parts one place keeps, and the most one of them holds. An entry of a room is at most 32 KB (COLLAB_LIMITS). */
export const MAX_PARTS = 100, PART_SHAPES = 150, PART_BYTES = 30 * 1024;
const PART_KEY = /^part\.[a-z0-9][a-z0-9-]{5,39}$/;
const MAX_NAME = 120, MAX_ID = 200;
export const newPartKey = (random: () => string = () => crypto.randomUUID()): string => `part.${random().toLowerCase()}`;
/** The room left between loose shapes and the frame that holds them once they are a part. */
export const PART_ROOM = 8;

interface World { doc: Doc; tree: Tree }
type Fields = Record<string, unknown>;
const raw = (s: Shape): Fields => s as unknown as Fields;

/** Where an original stands: the board (null is the shared one) and its frame. */
export interface PartHome { board: string | null; shape: ShapeId }
/** What a part looks like: the original's shapes under the ids they are known by, its frame (`top`) at 0, 0. */
export interface PartDrawing { top: ShapeId; shapes: [ShapeId, Shape][] }
export interface PartEntry extends PartDrawing { v: 1; title: string; by: TeamPerson; /** When it last changed (ms). */ at: number; home: PartHome | null; /** The parts it holds copies of. */ uses?: string[] }
export interface Part { key: string; title: string; by: TeamPerson; at: number; home: PartHome | null; uses: readonly string[]; drawing: PartDrawing; doc: Doc }

// ------------------------------------------------------------------ marks

export function partOf(s: Shape | undefined): PartMark | undefined {
  if (!isBox(s) || s.kind !== "frame") return undefined;
  const p = s.part as Partial<PartMark> | null | undefined;
  return p && typeof p === "object" && p.v === 1 && typeof p.key === "string" && PART_KEY.test(p.key) ? (p as PartMark) : undefined;
}
export function pieceOf(s: Shape | undefined): PieceMark | undefined {
  const p = s && (s as { piece?: unknown }).piece as Partial<PieceMark> | null | undefined;
  return p && typeof p === "object" && isShapeId(p.of) && (p.b === undefined || (typeof p.b === "object" && p.b !== null && !Array.isArray(p.b))) ? (p as PieceMark) : undefined;
}
export const isOriginal = (s: Shape | undefined): boolean => { const p = partOf(s); return !!p && !p.copy; };
export const isCopy = (s: Shape | undefined): boolean => !!partOf(s)?.copy && !!pieceOf(s)?.b;

/** The nearest frame marked as a part that `id` is, or is in. */
function rootAbove({ doc, tree }: World, id: ShapeId, is: (s: Shape | undefined) => boolean): ShapeId | null {
  for (let at: ParentId | undefined = id; at && at !== "root"; at = tree.parents.get(at)) if (is(doc.get(at))) return at;
  return null;
}
/** The linked copy a shape belongs to: its own frame, or null. A shape without a mark of its own is not a piece of it. */
export function copyAt(w: World, id: ShapeId): ShapeId | null {
  return pieceOf(w.doc.get(id))?.b ? rootAbove(w, id, isCopy) : null;
}
/** The original a shape is in, or is. */
export const originalAt = (w: World, id: ShapeId): ShapeId | null => rootAbove(w, id, isOriginal);
/** Every frame marked as a part on the board, by the part's key: the originals and the copies. */
export function partsOn(doc: Doc): Map<string, { originals: ShapeId[]; copies: ShapeId[] }> {
  const out = new Map<string, { originals: ShapeId[]; copies: ShapeId[] }>();
  for (const [id, s] of doc) {
    const p = partOf(s);
    if (!p) continue;
    let of = out.get(p.key);
    if (!of) out.set(p.key, of = { originals: [], copies: [] });
    if (!p.copy) of.originals.push(id); else if (isCopy(s)) of.copies.push(id);
  }
  return out;
}

// ------------------------------------------------------------------ how a shape looks

const LOOKS = ["text", "textSize", "textMarks", "textAlign", "textPlace", "textFont", "fill", "stroke", "weight", "dash", "corners", "sheer", "shadow", "hidden"] as const satisfies readonly (keyof PieceLook)[];
type LookKey = (typeof LOOKS)[number];
/** Two values of a field that mean the same: no words and empty words, shown and not hidden. */
const plain = (k: LookKey, v: unknown): unknown => (k === "text" ? v || null : k === "hidden" || k === "sheer" || k === "shadow" ? v === true : v ?? null);
/** A line may have words and a colour of its own; how it is drawn and what stands at its ends belong together, so they follow the original. */
const LINE_LOOKS: readonly LookKey[] = ["text", "textSize", "stroke", "hidden"];
const lookKeys = (s: Shape): readonly LookKey[] => (isConnector(s) ? LINE_LOOKS : LOOKS);
const differ = (k: LookKey, a: unknown, b: unknown): boolean => !same(plain(k, a), plain(k, b));
export function lookOf(s: Shape): PieceLook {
  const out: Fields = {};
  for (const k of lookKeys(s)) { const v = raw(s)[k]; if (differ(k, v, undefined)) out[k] = v; }
  return out as PieceLook;
}
const own = (s: Shape, b: PieceLook): LookKey[] => lookKeys(s).filter((k) => differ(k, raw(s)[k], b[k]));

export type PieceChange = "words" | "colour" | "outline" | "size" | "style" | "shadow" | "hidden" | "shown";
export interface Changed { id: ShapeId; what: PieceChange[] }
const SAID: Record<Exclude<LookKey, "hidden">, PieceChange> = {
  text: "words", textSize: "size", textMarks: "style", textAlign: "style", textPlace: "style", textFont: "style", fill: "colour", sheer: "colour", stroke: "outline", weight: "outline", dash: "outline", corners: "outline", shadow: "shadow",
};
/** What a copy has of its own, front first as Layers has it. */
export function changesOf(w: World, root: ShapeId): Changed[] {
  return piecesOf(w, root).flatMap((id): Changed[] => {
    const s = w.doc.get(id), b = pieceOf(s)?.b;
    if (!s || !b) return [];
    const what = [...new Set(own(s, b).map((k): PieceChange => (k === "hidden" ? (raw(s).hidden === true ? "hidden" : "shown") : k === "stroke" && isConnector(s) ? "colour" : SAID[k])))];
    return what.length ? [{ id, what }] : [];
  });
}
const CHANGE_WORDS: Record<PieceChange, string> = { words: "Words", colour: "Colour", outline: "Outline", size: "Text size", style: "Text style", shadow: "Shadow", hidden: "Hidden", shown: "Shown" };
/** "Words and colour". */
export function changeWords(what: readonly PieceChange[]): string {
  const w = [...new Set(what)].map((x, i) => (i ? CHANGE_WORDS[x].toLowerCase() : CHANGE_WORDS[x]));
  return w.length < 2 ? w.join("") : `${w.slice(0, -1).join(", ")} and ${w.at(-1)}`;
}

/** The pieces of a copy, its own frame first. */
export function piecesOf(w: World, root: ShapeId): ShapeId[] {
  return withContents(w.tree, [root]).filter((id) => id === root || copyAt(w, id) === root);
}

// ------------------------------------------------------------------ the original as it is kept

const BOX_KEEPS = ["kind", "parent", "x", "y", "w", "h", "rot", "clip", "stack", "picture", "table", "ink", "art", ...LOOKS] as const;
const LINE_KEEPS = ["kind", "parent", "from", "to", "route", "fromHead", "toHead", "line", "curve", "fromMark", "toMark", "weight", "dash", "labelAt", ...LINE_LOOKS] as const;
const only = (s: Shape, keys: readonly string[]): Shape => Object.fromEntries(keys.flatMap((k) => { const v = raw(s)[k]; return v === undefined ? [] : [[k, v]]; })) as unknown as Shape;
/** What a part can hold: shapes, lines and pictures. Cards that show another app's thing, code, a timeline or a session belong to the board they are on. */
const partable = (s: Shape): boolean => isConnector(s) ? !s.cable && s.via === undefined
  : isBox(s) && s.thing === undefined && s.card === undefined && s.code === undefined && (s as { page?: unknown }).page === undefined && s.timeline === undefined;

/** The id a shape of an original is known by in the part: its own, unless the original took the place of an earlier one. */
const knownAs = (w: World, root: ShapeId, id: ShapeId): ShapeId => {
  const of = pieceOf(w.doc.get(id))?.of;
  return of && rootAbove(w, id, (s) => !!partOf(s)) === root ? of : id;
};

export interface TakenPart { drawing: PartDrawing; /** Shapes that stay behind. */ left: number; uses: string[] }
/** What the original `root` looks like now. A copy inside it is taken as plain shapes; one of a part that `holds` it in turn is left out, or neither would ever come to rest. */
export function takePart(w: World, root: ShapeId, loops: (key: string) => boolean = () => false): TakenPart | null {
  const top = w.doc.get(root), key = partOf(top)?.key;
  if (!isBox(top) || top.kind !== "frame") return null;
  const uses = new Set<string>(), out = new Set<ShapeId>();
  let left = 0;
  const all = withContents(w.tree, [root]).sort((a, b) => (w.tree.rank.get(a) ?? 0) - (w.tree.rank.get(b) ?? 0));
  const kept: ShapeId[] = [];
  for (const id of all) {
    const s = w.doc.get(id), parent = w.tree.parents.get(id);
    if (!s) continue;
    if (id !== root && parent && parent !== "root" && out.has(parent)) { out.add(id); continue; }
    const p = id === root ? undefined : partOf(s);
    if (p && (p.key === key || loops(p.key))) { out.add(id); left++; continue; }
    if (!partable(s)) { out.add(id); left++; continue; }
    if (p) uses.add(p.key);
    kept.push(id);
  }
  const names = new Map<ShapeId, ShapeId>(), taken = new Set<ShapeId>();
  for (const id of kept) { const n = knownAs(w, root, id), name = taken.has(n) ? id : n; names.set(id, name); taken.add(name); }
  const shapes: [ShapeId, Shape][] = [];
  for (const id of kept) {
    const s = w.doc.get(id) as Shape, name = names.get(id) as ShapeId, parent = w.tree.parents.get(id) ?? "root";
    if (id === root) { shapes.push([name, { ...only(s, BOX_KEEPS), parent: { id: "root", pos: between(null, null) }, x: 0, y: 0, rot: 0 } as Shape]); continue; }
    const home = { id: names.get(parent as ShapeId) ?? names.get(root) as ShapeId, pos: s.parent.pos };
    if (isConnector(s)) {
      const end = (e: End): End | null => { if (!attached(e)) return e; const to = names.get(e.shape); return to ? { ...e, shape: to } : null; };
      const from = end(s.from), to = end(s.to);
      // A line that leaves the part belongs to the board.
      if (from && to) shapes.push([name, { ...only(s, LINE_KEEPS), parent: home, from, to } as Shape]);
    } else shapes.push([name, { ...only(s, BOX_KEEPS), parent: home } as Shape]);
  }
  return { drawing: { top: names.get(root) as ShapeId, shapes }, left, uses: [...uses].sort() };
}

const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v;
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
export const sameDrawing = (a: PartDrawing, b: PartDrawing): boolean => a.top === b.top && a.shapes.length === b.shapes.length && same(a.shapes, b.shapes);

const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
/** Whether a part holds more than one entry may. */
export const partTooLarge = (d: PartDrawing): boolean => d.shapes.length > PART_SHAPES || bytes(d) > PART_BYTES - 1024;

/** Whether part `from` holds a copy of `key`, itself or through others. */
export function reaches(list: readonly Part[], from: string, key: string): boolean {
  const seen = new Set<string>(), next = [from];
  for (let k = next.pop(); k; k = next.pop()) {
    if (k === key) return true;
    if (seen.has(k)) continue;
    seen.add(k);
    next.push(...(list.find((p) => p.key === k)?.uses ?? []));
  }
  return false;
}

// ------------------------------------------------------------------ the library's entries

const person = (v: unknown): v is TeamPerson => {
  const p = v as Partial<TeamPerson> | null | undefined;
  return !!p && typeof p === "object" && typeof p.id === "string" && p.id.length > 0 && p.id.length <= MAX_ID && typeof p.name === "string" && p.name.length <= MAX_NAME;
};
const validHome = (v: unknown): v is PartHome => {
  const h = v as Partial<PartHome> | null | undefined;
  return !!h && typeof h === "object" && isShapeId(h.shape) && (h.board === null || (typeof h.board === "string" && h.board.length > 0 && h.board.length <= MAX_ID));
};
/** Why this is not an entry of the library, or null. */
export function partProblem(id: string, value: unknown): string | null {
  if (!PART_KEY.test(id)) return "a part's id is part.<id>";
  const v = value as Partial<PartEntry> | null | undefined;
  if (!v || typeof v !== "object" || Array.isArray(v) || v.v !== 1) return "a part is an object with v: 1";
  if (typeof v.title !== "string" || !v.title || v.title.length > TITLE_MAX || cleanTitle(v.title) !== v.title) return `a title is 1 to ${TITLE_MAX} characters on one line`;
  if (!person(v.by)) return "by is who made it: {id, name}";
  if (typeof v.at !== "number" || !Number.isFinite(v.at) || v.at < 0) return "at is a time in milliseconds";
  if (v.home !== null && !validHome(v.home)) return "home is {board, shape}, or null";
  if (v.uses !== undefined && (!Array.isArray(v.uses) || v.uses.length > MAX_PARTS || !v.uses.every((k) => typeof k === "string" && PART_KEY.test(k)))) return "uses are the keys of parts";
  if (!Array.isArray(v.shapes) || !v.shapes.length || v.shapes.length > PART_SHAPES) return `a part has 1 to ${PART_SHAPES} shapes`;
  if (bytes(v) > PART_BYTES) return "the part is too large";
  return readDrawing(v as PartDrawing) ? null : "the shapes do not read";
}
/** The shapes of an entry as a small board of their own, or null when they do not hang together: every one inside the part's frame, parents first, lines only between them. */
function readDrawing(d: PartDrawing): Doc | null {
  const doc = new Map<ShapeId, Shape>();
  for (const entry of d.shapes as unknown[]) {
    if (!Array.isArray(entry)) return null;
    const [id, shape] = entry as [unknown, unknown];
    if (!isShapeId(id) || doc.has(id) || validShape(id, shape) !== null) return null;
    const s = shape as Shape;
    if (!(isBox(s) || isConnector(s)) || !partable(s) || (id === d.top ? s.kind !== "frame" || s.parent.id !== "root" : doc.get(s.parent.id as ShapeId)?.kind !== "frame")) return null;
    if ("part" in s || "piece" in s) return null;
    doc.set(id, s);
  }
  for (const s of doc.values()) if (isConnector(s)) for (const e of [s.from, s.to]) if (attached(e) && !doc.has(e.shape)) return null;
  return doc.has(d.top) ? doc : null;
}
/** The parts of a room, by name. */
export const readParts = (entries: readonly Pick<CollabEntry<PartEntry>, "id" | "value">[]): Part[] =>
  entries.flatMap(({ id, value }): Part[] => {
    if (partProblem(id, value)) return [];
    const doc = readDrawing(value);
    return doc ? [{ key: id, title: value.title, by: value.by, at: value.at, home: value.home, uses: value.uses ?? [], drawing: { top: value.top, shapes: value.shapes }, doc }] : [];
  }).sort((a, b) => a.title.localeCompare(b.title) || (a.key < b.key ? -1 : 1));
/** The parts whose name, or whose words, hold every word of the search. */
export function findParts(list: readonly Part[], query: string): Part[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...list];
  const within = (p: Part) => `${p.title} ${p.drawing.shapes.map(([, s]) => (raw(s).text as string | undefined) ?? "").join(" ")}`.toLocaleLowerCase();
  const named = (p: Part) => words.every((x) => p.title.toLocaleLowerCase().includes(x));
  return list.filter((p) => words.every((x) => within(p).includes(x))).sort((a, b) => Number(named(b)) - Number(named(a)));
}

// ------------------------------------------------------------------ making and placing

/** Why the selection cannot be made a part, or null. */
export type NoPart = "nothing" | "copy" | "inside" | "original" | null;
export function cannotMake(w: World, ids: readonly ShapeId[]): NoPart {
  const there = ids.filter((id) => w.doc.has(id));
  if (!there.some((id) => isBox(w.doc.get(id)))) return "nothing";
  if (there.length === 1 && isOriginal(w.doc.get(there[0] as ShapeId))) return "original";
  if (there.length === 1 && isCopy(w.doc.get(there[0] as ShapeId))) return "copy";
  return there.some((id) => copyAt(w, id) !== null && !isCopy(w.doc.get(id))) ? "inside" : null;
}
/** The edit that makes the selection a part: one frame as it is, anything else with a see-through frame round it that is no slide. */
export function makeOps(layout: Layout, ids: readonly ShapeId[], key: string, title: string, frame: ShapeId): { ops: DocOp[]; root: ShapeId } | null {
  if (cannotMake(layout, ids)) return null;
  const part: PartMark = { v: 1, key, name: title }, one = ids.length === 1 ? ids[0] : undefined, s = one && layout.doc.get(one);
  if (one && isBox(s) && s.kind === "frame") return { ops: [{ op: "update", id: one, patch: { part, text: title, piece: undefined } as unknown as Partial<Shape> }], root: one };
  const ops = frameAroundOps(layout, ids, frame, PART_ROOM);
  return ops && { ops: ops.map((op): DocOp => (op.op === "create" && op.id === frame ? { ...op, shape: { ...op.shape, fill: "none", stroke: "none", skip: true, text: title, part } as Shape } : op)), root: frame };
}

const hash = (s: string, seed: number): number => { let h = seed; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h ^ (h >>> 13)) >>> 0; };
/** The id a piece of a copy gets: the same on every device, so two that follow the original at once make one shape and not two. */
export const pieceId = (root: ShapeId, of: ShapeId): ShapeId => `p${hash(`${root}|${of}`, 2166136261).toString(36)}:${hash(`${of}|${root}`, 3339675911) % 1_000_000_000}` as ShapeId;

/** One shape of a copy as it is made. */
function piece(of: ShapeId, s: Shape, at: (id: ShapeId) => ShapeId, parent: { id: ParentId; pos: string }): Shape {
  const mark: PieceMark = { of, b: lookOf(s) };
  if (!isConnector(s)) return { ...s, parent, piece: mark } as Shape;
  const end = (e: End): End => (attached(e) ? { ...e, shape: at(e.shape) } : e);
  return { ...s, parent, from: end(s.from), to: end(s.to), piece: mark };
}
/** A linked copy of a part with its middle at a board point. It goes in the frame under that point, unless that is its own original. */
export function placePartOps(layout: Layout, part: Pick<Part, "key" | "drawing" | "doc">, at: Pt, root: ShapeId): DocOp[] {
  const { drawing: d, doc } = part, top = doc.get(d.top);
  if (!isBox(top)) return [];
  const under = frameAt(layout, at), inside = under !== "root" && originalAt(layout, under);
  const parent: ParentId = inside && partOf(layout.doc.get(inside))?.key === part.key ? "root" : under;
  const x = Math.round(at.x - top.w / 2), y = Math.round(at.y - top.h / 2), space = layout.space(parent);
  const idOf = (of: ShapeId) => (of === d.top ? root : pieceId(root, of));
  return d.shapes.map(([of, s]): DocOp => of === d.top
    ? { op: "create", id: root, shape: { ...piece(of, s, idOf, { id: parent, pos: edgePos(layout.doc, layout.tree, parent, "front") }), ...placeIn(space, [1, 0, 0, 1, x, y], { ...top, x, y }), part: { v: 1, key: part.key, copy: true }, ...(top.fill === "none" && top.stroke === "none" ? { skip: true } : {}) } as Shape }
    : { op: "create", id: idOf(of), shape: piece(of, s, idOf, { id: idOf(s.parent.id as ShapeId), pos: s.parent.pos }) });
}

/**
 * The marks a copied shape carries (Duplicate, paste, Alt and drag): a copy of an original is a linked copy of it, a copy of a
 * linked copy follows the same original, and a shape copied out of either is plain. `kept` are the shapes copied with it.
 */
export function copyMarks(w: World, id: ShapeId, kept: ReadonlySet<ShapeId>): { part?: PartMark; piece?: PieceMark } {
  const s = w.doc.get(id);
  if (!s || (!isBox(s) && !isConnector(s))) return {};
  let from: ShapeId | null = null;
  for (let at: ParentId | undefined = id; at && at !== "root" && kept.has(at); at = w.tree.parents.get(at)) if (isOriginal(w.doc.get(at))) from = at;
  if (from) {
    const key = partOf(w.doc.get(from))?.key as string, p: PieceMark = { of: knownAs(w, from, id), b: lookOf(s) };
    return id === from ? { part: { v: 1, key, copy: true }, piece: p } : { piece: p };
  }
  const root = copyAt(w, id), mark = pieceOf(s), part = partOf(s);
  return root && kept.has(root) && mark ? { ...(part ? { part } : {}), piece: mark } : {};
}
/** A shape as its copy is made: the marks of the original's place off, those of the copy on. */
export function marked<S extends Shape>(w: World, id: ShapeId, s: S, kept: ReadonlySet<ShapeId>): S {
  if (!("part" in s) && !("piece" in s) && !originalAt(w, id)) return s;
  const { part: _, piece: __, ...rest } = s as S & { part?: unknown; piece?: unknown };
  return { ...rest, ...copyMarks(w, id, kept) } as unknown as S;
}

// ------------------------------------------------------------------ following the original

const BOX_FOLLOWS = ["kind", "w", "h", "clip", "stack", "picture", "table", "ink", "art"] as const, PIECE_FOLLOWS = ["x", "y", "rot"] as const;
const LINE_FOLLOWS = ["route", "fromHead", "toHead", "line", "curve", "fromMark", "toMark", "weight", "dash", "labelAt"] as const;
/** The kinds whose room for more words is made under them; any other grows over and under alike (usePointerInput.ts). */
const growsDown = (kind: string): boolean => kind === "sticky" || kind === "text" || kind === "frame";

/**
 * What brings the copy `root` up to date with `drawing`: nothing when it is. Its own place, and what it has of its own, stay. A
 * shape taken out of the original goes from the copy with the lines on it; one hidden here stays hidden.
 */
export function syncOps(w: World, root: ShapeId, d: PartDrawing): DocOp[] {
  const here = new Map<ShapeId, ShapeId>(), extra: ShapeId[] = [], known = new Set(d.shapes.map(([id]) => id));
  for (const id of piecesOf(w, root)) {
    const of = id === root ? d.top : pieceOf(w.doc.get(id))?.of;
    if (of && known.has(of) && !here.has(of)) here.set(of, id); else extra.push(id);
  }
  const at = (of: ShapeId): ShapeId => here.get(of) ?? pieceId(root, of);
  const made: DocOp[] = [], updates: DocOp[] = [];
  for (const [of, s] of d.shapes) {
    const id = at(of), cur = w.doc.get(id);
    if (!here.has(of)) {
      if (!cur) made.push({ op: "create", id, shape: piece(of, s, at, { id: at(s.parent.id as ShapeId), pos: s.parent.pos }) });
      continue;
    }
    if (!cur) continue;
    if (isConnector(cur) !== isConnector(s)) continue;
    const patch: Fields = {}, mark = pieceOf(cur) ?? { of }, b = mark.b ?? lookOf(s), look = lookOf(s), mine = new Set(own(cur, b));
    const set = (k: string, v: unknown) => { if (!same(raw(cur)[k], v)) patch[k] = v; };
    for (const k of lookKeys(s)) if (!mine.has(k) && differ(k, raw(cur)[k], look[k])) patch[k] = look[k];
    if (mark.of !== of || !same(mark.b, look)) patch.piece = { of, b: look };
    if (isConnector(s)) {
      for (const k of LINE_FOLLOWS) set(k, raw(s)[k]);
      const end = (e: End): End => (attached(e) ? { ...e, shape: at(e.shape) } : e);
      set("from", end(s.from)); set("to", end(s.to));
    } else {
      const box = s as BoxShape, grown = (mine.has("text") || mine.has("textSize")) && (cur as BoxShape).h > box.h ? (cur as BoxShape).h : box.h;
      for (const k of BOX_FOLLOWS) set(k, k === "h" ? grown : raw(s)[k]);
      if (id !== root) for (const k of PIECE_FOLLOWS) set(k, k === "y" && !growsDown(box.kind) ? box.y - (grown - box.h) / 2 : raw(s)[k]);
    }
    if (id !== root) { const home = { id: at(s.parent.id as ShapeId), pos: s.parent.pos }; if (cur.parent.id !== home.id || cur.parent.pos !== home.pos) patch.parent = home; }
    if (Object.keys(patch).length) updates.push({ op: "update", id, patch: patch as Partial<Shape> });
  }
  const gone = extra.length ? removeOps(w.doc, w.tree, extra).filter((op) => ![...here.values()].includes(op.id)) : [];
  return [...made, ...updates, ...gone];
}

/** An original that is not the one the library follows (its whole board was copied): it becomes a linked copy where it stands. */
export function strayOps(w: World, root: ShapeId, d: PartDrawing): DocOp[] {
  const key = partOf(w.doc.get(root))?.key, looks = new Map(d.shapes);
  if (!key) return [];
  return withContents(w.tree, [root]).flatMap((id): DocOp[] => {
    const s = w.doc.get(id), nearest = rootAbove(w, id, (x) => !!partOf(x));
    if (!s || nearest !== root) return [];
    const of = id === root ? d.top : knownAs(w, root, id), was = looks.get(of);
    if (!was) return [];
    return [{ op: "update", id, patch: { piece: { of, b: lookOf(was) }, ...(id === root ? { part: { v: 1, key, copy: true } } : {}) } as Partial<Shape> }];
  });
}
/** Makes a linked copy the original, where there is none any more: the other copies follow it from now on. */
export function adoptOps(w: World, root: ShapeId, name: string): DocOp[] {
  const key = partOf(w.doc.get(root))?.key;
  if (!key) return [];
  return piecesOf(w, root).map((id): DocOp => ({ op: "update", id, patch: { piece: { of: (pieceOf(w.doc.get(id)) as PieceMark).of }, ...(id === root ? { part: { v: 1, key, name } } : {}) } as Partial<Shape> }));
}
/** Cuts a copy, or an original, loose: plain shapes from now on, as they look. */
export function detachOps(w: World, root: ShapeId): DocOp[] {
  const pieces = isCopy(w.doc.get(root)) ? piecesOf(w, root) : withContents(w.tree, [root]).filter((id) => id === root || (pieceOf(w.doc.get(id)) && rootAbove(w, id, (s) => !!partOf(s)) === root));
  return pieces.map((id): DocOp => ({ op: "update", id, patch: { piece: undefined, ...(id === root ? { part: undefined } : {}) } as unknown as Partial<Shape> }));
}
/** Puts back what these pieces have of their own to how the original is. `d` also gives back the room a longer text had taken. */
export function resetOps(w: World, ids: readonly ShapeId[], d?: PartDrawing): DocOp[] {
  const was = new Map(d?.shapes);
  return ids.flatMap((id): DocOp[] => {
    const s = w.doc.get(id), mark = pieceOf(s), b = mark?.b;
    if (!s || !mark || !b) return [];
    const mine = own(s, b), patch: Fields = {}, box = was.get(mark.of);
    if (!mine.length) return [];
    for (const k of mine) patch[k] = k === "text" ? b[k] ?? (raw(s).text === undefined ? undefined : "") : b[k];
    if (isBox(s) && isBox(box) && (mine.includes("text") || mine.includes("textSize")) && s.h !== box.h) { patch.h = box.h; if (!partOf(s)) patch.y = box.y; }
    return [{ op: "update", id, patch: patch as Partial<Shape> }];
  });
}

// ------------------------------------------------------------------ what an edit may do to a copy

const PIECE_OWN: ReadonlySet<string> = new Set([...LOOKS, "locked", "proto"]), LINE_OWN: ReadonlySet<string> = new Set([...LINE_LOOKS, "locked"]), COPY_OWN: ReadonlySet<string> = new Set([...LOOKS, "locked", "proto", "starts", "x", "y", "rot", "parent", "skip", "notes", "source"]);
/** Edits that put shapes back exactly as they were (board history): a copy is as it was then, and follows its original from there. */
const exact = new WeakSet<readonly DocOp[]>();
export const exactly = <T extends readonly DocOp[]>(ops: T): T => { exact.add(ops); return ops; };
const ROOM: ReadonlySet<string> = new Set(["y", "h"]);
/**
 * An edit as the copies on the board allow it: a piece may have its own words, colours and size of words, and may be hidden (which
 * is what Delete does to it), but where things stand is the original's to say. What is added inside a copy goes beside it instead.
 * `held` counts what was left out. `ops` is the edit when something else already worked on what was `asked`. Taking the frame off a copy cuts it loose.
 */
export function guardCopies(layout: Layout, asked: readonly DocOp[], ops: readonly DocOp[] = asked): { ops: DocOp[]; held: number } {
  if (exact.has(asked)) return { ops: [...ops], held: 0 };
  const { doc, tree } = layout;
  const gone = new Set(ops.flatMap((op) => (op.op === "delete" ? [op.id] : [])));
  const loose = new Set<ShapeId>(), touched = new Set<ShapeId>();
  let held = 0;
  const out = ops.flatMap((op): DocOp[] => {
    if (op.op === "create") {
      const s = op.shape, home = s.parent.id === "root" ? undefined : doc.get(s.parent.id);
      const root = home && pieceOf(home)?.b && !pieceOf(s) ? copyAt(layout, s.parent.id as ShapeId) : null;
      if (!root || gone.has(root)) return [op];
      const parent = tree.parents.get(root) ?? "root", from = layout.space(s.parent.id), to = layout.space(parent), at = { id: parent, pos: edgePos(doc, tree, parent, "front") };
      if (isConnector(s)) { const back = invert(to), end = (e: End): End => { if (attached(e)) return e; const p = apply(back, apply(from, e)); return { x: Math.round(p.x), y: Math.round(p.y) }; }; return [{ ...op, shape: { ...s, parent: at, from: end(s.from), to: end(s.to) } }]; }
      return isBox(s) ? [{ ...op, shape: { ...s, parent: at, ...placeIn(to, multiply(from, localMatrix(s)), s) } }] : [op];
    }
    const s = doc.get(op.id), root = s ? copyAt(layout, op.id) : null;
    if (!s || !root) return [op];
    if (op.op === "delete") {
      const parent = tree.parents.get(op.id);
      if (gone.has(root)) return [op];
      return parent && parent !== "root" && gone.has(parent) ? [] : [{ op: "update", id: op.id, patch: { hidden: true } }];
    }
    if ("piece" in op.patch || "part" in op.patch) return [op];
    if (gone.has(root)) { loose.add(root); touched.add(op.id); return [{ ...op, patch: { ...op.patch, piece: undefined } as unknown as Partial<Shape> }]; }
    const top = op.id === root, sized = top && ("w" in op.patch || "h" in op.patch), wordy = "text" in op.patch || "textSize" in op.patch;
    const patch: Fields = {};
    let cut = false;
    for (const [k, v] of Object.entries(op.patch)) {
      if ((top ? COPY_OWN : isConnector(s) ? LINE_OWN : PIECE_OWN).has(k) && !(sized && (k === "x" || k === "y"))) patch[k] = v;
      else if (!top && wordy && ROOM.has(k)) patch[k] = v;
      else if (!same(raw(s)[k], v)) cut = true;
    }
    if (cut) held++;
    return Object.keys(patch).length ? [{ ...op, patch: patch as Partial<Shape> }] : [];
  });
  // The frame of a copy was taken off: what it held is plain now, also what no op of the edit touched.
  for (const root of loose) for (const id of piecesOf(layout, root)) if (!gone.has(id) && !touched.has(id)) out.unshift({ op: "update", id, patch: { piece: undefined } as unknown as Partial<Shape> });
  return { ops: out, held };
}

/** What a press on `id` picks: the whole copy it is a piece of, unless the person is already inside that copy (`selection`), or asks for the piece itself. */
export function pickedFor(w: World, id: ShapeId, selection: readonly ShapeId[], piece: boolean): ShapeId {
  const root = copyAt(w, id);
  if (!root || root === id || piece) return id;
  return selection.some((x) => x !== root && copyAt(w, x) === root) ? id : root;
}

/** What the library's title and the original's name should be, when one of them was changed since the original last knew it. */
export function namesNow(original: Shape | undefined, title: string): { title?: string; name?: string } {
  const mark = partOf(original), on = cleanTitle((isBox(original) ? original.text : "") ?? "").slice(0, TITLE_MAX);
  if (!mark) return {};
  const was = mark.name ?? title;
  if (on && on !== was && on !== title) return { title: on, name: on };
  return title !== was ? { name: title } : {};
}

export const asShapes = (p: Pick<Part, "doc" | "drawing">): CopiedShapes => ({ doc: p.doc, top: [p.drawing.top] });

export const PARTS_FULL = `There are ${MAX_PARTS} parts here, as many as Canvas keeps. Delete one first.`;
export const PARTS_OFFLINE = "You are offline. Parts can be changed when you are back online.";
export const PART_GONE = "That part is not here any more.";
export const COPY_HELD = "A copy keeps the layout of its original. Edit the original, or detach this copy first.";
export const NO_PART: Record<Exclude<NoPart, null>, string> = {
  nothing: "Select a shape or a frame to make a part of it.",
  original: "This is a part already. Its copies follow it.",
  copy: "This is a copy of a part already. Detach it to make a new part of it.",
  inside: "This is inside a copy of a part. Detach the copy to make a part of what it holds.",
};
export const PART_LARGE = `This is too much for one part. Select fewer shapes, up to ${PART_SHAPES}, and leave large pictures out.`;
export const partLeftWords = (n: number): string => `${n === 1 ? "1 card stays" : `${n} cards stay`} on this board only: things from other apps, code and timelines cannot be in a part.`;

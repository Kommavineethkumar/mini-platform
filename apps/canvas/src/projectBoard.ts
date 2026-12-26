// A project's own board (Labs: Projects; docs/design/projects.md, "On a board"): how its things are laid out, and what is offered later.
//
// - Laying out: the project's name and what it is for, then a frame per app, named for it, the largest first, with a card for each thing in an
//   even grid. The frames are packed as one block of about 16 by 10 with the same gap everywhere: every way to put them beside and under each
//   other is weighed by its shape and by the room it leaves empty, and each frame then fills its place in the block. That room is where new
//   things go later.
// - Later: what is in the project and was never on the board is offered (`fresh`). Adding puts each in a free place of its app's frame. A full
//   frame grows when nothing is in the way; otherwise, and for an app with no frame, a new one goes beside the rest. Nothing else is moved.
//
// What was laid out, added or passed over is remembered by a short hash (`Memo`), so this device's storage has no list of the project.
//
// Pure: useProjectBoard.tsx reads and writes the storage and draws the offer.
import { sourceKey } from "@mini/sdk";
import { sha256Hex } from "@mini/sdk/sha256";
import type { BoardLay, BoardThing, BoardWord } from "@mini/types/projectBoard";
import { between } from "./fractional";
import { edgePos, isBox, isShapeId, type BoxShape, type Doc, type DocOp, type ParentId, type Rect, type Shape, type ShapeId } from "./model";
import { CARD, cardFor, plainId, sameThing, wordsHeight } from "./projectCards";
import { sourceOf } from "./shapeSource";
import type { Layout } from "./spatial";
import { rowShapes } from "./pages/rows";
import { THING_CARD, thingOf, thingShape, type ThingPlace } from "./things";

/** Between two cards (the button under a selected one fits in it), round the cards of a frame, and between two frames (its name does). */
export const GAP = { card: THING_CARD.apart, pad: THING_CARD.apart, frame: 56 } as const;
/** The shape the whole aims for. */
export const RATIO = 1.6;
type Size = { w: number; h: number };

const across = (cols: number): number => 2 * GAP.pad + cols * CARD.w + (cols - 1) * GAP.card;
const down = (rows: number): number => 2 * GAP.pad + rows * CARD.h + (rows - 1) * GAP.card;
/** Columns of cards that fit a frame `w` wide. */
export const columnsIn = (w: number): number => Math.max(0, Math.floor((w - 2 * GAP.pad + GAP.card) / (CARD.w + GAP.card)));
const place = (i: number, cols: number): { x: number; y: number } => ({ x: GAP.pad + (i % cols) * (CARD.w + GAP.card), y: GAP.pad + Math.floor(i / cols) * (CARD.h + GAP.card) });

// ---------------------------------------------------------------- packing the frames

/** A way to stand some frames together: one frame, or two such groups beside (`x`) or under (`y`) each other. */
type Plan = Size & ({ at: number } | { way: "x" | "y"; a: Plan; b: Plan });

const PLANS_KEPT = 28;
/** Only plans no other beats in both width and height, thinned out evenly when there are many. */
function best(plans: Plan[]): Plan[] {
  plans.sort((a, b) => a.w - b.w || a.h - b.h);
  const out: Plan[] = [];
  for (const p of plans) if (!out.length || p.h < (out[out.length - 1] as Plan).h) out.push(p);
  if (out.length <= PLANS_KEPT) return out;
  return Array.from({ length: PLANS_KEPT }, (_, i) => out[Math.round((i * (out.length - 1)) / (PLANS_KEPT - 1))] as Plan);
}

function framePlans(at: number, n: number): Plan[] {
  const plans: Plan[] = [];
  for (let cols = 1; cols <= Math.min(n, 40); cols++) plans.push({ at, w: across(cols), h: down(Math.ceil(n / cols)) });
  return best(plans);
}

/** Every split is weighed while there are few frames; with many, only the ones that keep the halves even. */
const ALL_SPLITS = 9;
function plansFor(counts: readonly number[]): Plan[] {
  const memo = new Map<number, Plan[]>(), n = counts.length;
  const of = (i: number, j: number): Plan[] => {
    if (j - i === 1) return framePlans(i, counts[i] as number);
    const key = i * (n + 1) + j, had = memo.get(key);
    if (had) return had;
    const splits = j - i <= ALL_SPLITS ? Array.from({ length: j - i - 1 }, (_, k) => i + 1 + k) : [i + 1, Math.floor((i + j) / 2)];
    const all: Plan[] = [];
    for (const k of new Set(splits)) for (const a of of(i, k)) for (const b of of(k, j)) {
      all.push({ way: "x", a, b, w: a.w + GAP.frame + b.w, h: Math.max(a.h, b.h) }, { way: "y", a, b, w: Math.max(a.w, b.w), h: a.h + GAP.frame + b.h });
    }
    const plans = best(all);
    memo.set(key, plans);
    return plans;
  };
  return of(0, n);
}

/** Give a plan the room `r`: what is left over goes to its parts by their size, so the block has no ragged edge. */
function spread(p: Plan, r: Rect, out: Rect[]): void {
  if ("at" in p) { out[p.at] = r; return; }
  if (p.way === "x") {
    const w = p.a.w + Math.floor(((r.w - p.w) * p.a.w) / (p.a.w + p.b.w));
    spread(p.a, { ...r, w }, out);
    spread(p.b, { ...r, x: r.x + w + GAP.frame, w: r.w - w - GAP.frame }, out);
  } else {
    const h = p.a.h + Math.floor(((r.h - p.h) * p.a.h) / (p.a.h + p.b.h));
    spread(p.a, { ...r, h }, out);
    spread(p.b, { ...r, y: r.y + h + GAP.frame, h: r.h - h - GAP.frame }, out);
  }
}

/** Where frames of so many cards go, `head` being the height already taken above them. The first count is the first frame. */
export function pack(counts: readonly number[], head = 0): Rect[] {
  if (!counts.length) return [];
  const need = counts.reduce((sum, n) => sum + n * (CARD.w + GAP.card) * (CARD.h + GAP.card), 0);
  const cost = (p: Plan): number => 1.6 * Math.abs(Math.log(p.w / (p.h + head) / RATIO)) + 0.6 * ((p.w * p.h) / need - 1);
  const pick = plansFor(counts).reduce((a, b) => (cost(b) < cost(a) ? b : a));
  const out: Rect[] = [];
  spread(pick, { x: 0, y: 0, w: pick.w, h: pick.h }, out);
  return out;
}

// ---------------------------------------------------------------- the board

export interface AppGroup { app: string; name: string; things: BoardThing[] }
/** The things by app, the app with most first; two of one size stay in the order they came in. */
export function groupsOf(things: readonly BoardThing[]): AppGroup[] {
  const by = new Map<string, AppGroup>();
  for (const t of things) { const g = by.get(t.app); if (g) g.things.push(t); else by.set(t.app, { app: t.app, name: t.appName, things: [t] }); }
  return [...by.values()].sort((a, b) => b.things.length - a.things.length);
}

/** Quiet tiles with plain cards on them, and the heading a tile too: no lines, so a coloured note put down later stands out. */
const LOOK = { frame: { fill: "accent", stroke: "none" }, card: { fill: "neutral", stroke: "none" }, head: { fill: "accent", stroke: "none" } } as const;
const box = (kind: BoxShape["kind"], parent: ParentId, pos: string, r: Rect, look: Pick<BoxShape, "fill" | "stroke">, text: string): BoxShape => ({ kind, parent: { id: parent, pos }, ...r, rot: 0, ...look, text });
const card = (t: BoardThing, parent: ParentId, pos: string, at: { x: number; y: number }, from: ThingPlace | undefined): BoxShape => {
  const c = cardFor(t, from);
  if (c.thing) return { ...thingShape(c.thing, at, pos), parent: { id: parent, pos } };
  return { ...box("sticky", parent, pos, { ...at, w: CARD.w, h: CARD.h }, LOOK.card, c.text), ...(c.source ? { source: c.source } : {}) };
};

/** Places a frame is made with: its cards, and at least one more, so the next thing of that app has somewhere to go. */
export const placesFor = (n: number): number => n + Math.min(6, Math.ceil(n / 10));

export interface LaidOut { doc: Map<ShapeId, Shape>; memo: Memo }

/** The whole board of a project, as new shapes: frames before what they hold. */
export function layOut(lay: BoardLay, nextId: () => ShapeId, from?: ThingPlace, /** Labs: web pages on a board. Pages stand under the rest as the pages themselves, in a frame of their own. */ asPages = false): LaidOut {
  const web = asPages ? groupsOf(lay.things.filter((t) => t.kind === "tab" && t.url)) : [], webIn = new Set(web.flatMap((g) => g.things));
  if (webIn.size) return withPages(layOut({ ...lay, things: lay.things.filter((t) => !webIn.has(t)) }, nextId, from), lay, web, nextId);
  const doc = new Map<ShapeId, Shape>(), groups = groupsOf(lay.things), frames: Memo["frames"] = {};
  const words = lay.about ? `${lay.name}\n${lay.about}` : lay.name;
  // The heading is as tall as its words at the width of the block, which it is part of.
  const counts = groups.map((g) => placesFor(g.things.length)), rough = pack(counts), wide = Math.max(across(3), ...rough.map((r) => r.x + r.w));
  const head = Math.max(72, wordsHeight(words, wide - 48) + 32);
  const rects = pack(counts, head + GAP.frame), w = Math.max(rects.length ? 0 : wide, ...rects.map((r) => r.x + r.w));
  let pos = between(null, null);
  doc.set(nextId(), box("rect", "root", pos, { x: 0, y: 0, w, h: Math.max(head, wordsHeight(words, w - 48) + 32) }, LOOK.head, words));
  for (const [i, g] of groups.entries()) {
    const r = rects[i] as Rect, id = nextId(), cols = Math.min(Math.max(1, columnsIn(r.w)), g.things.length);
    pos = between(pos, null);
    doc.set(id, box("frame", "root", pos, { ...r, y: r.y + head + GAP.frame }, LOOK.frame, g.name));
    frames[g.app] = [id];
    let at: string | null = null;
    for (const [n, t] of g.things.entries()) { at = between(at, null); doc.set(nextId(), card(t, id, at, place(n, cols), from)); }
  }
  return { doc, memo: { v: 1, seen: marksOf(lay.things), frames } };
}

/** The pages of a project under what is laid out already, as pages one goes into (pages/page.ts): a frame for each app that has some. */
function withPages(laid: LaidOut, lay: BoardLay, web: readonly AppGroup[], nextId: () => ShapeId): LaidOut {
  const tops = [...laid.doc.values()].filter((s): s is BoxShape => isBox(s) && s.parent.id === "root"), frames = { ...laid.memo.frames };
  let y = Math.max(...tops.map((s) => s.y + s.h)) + GAP.frame, pos = tops.map((s) => s.parent.pos).sort().at(-1) ?? null;
  for (const g of web) {
    const made = rowShapes([{ name: g.name, pages: g.things.map((t) => ({ url: t.url as string, title: t.title })) }]), id = nextId(), frame = made.doc.get(made.top[0] as ShapeId) as BoxShape;
    pos = between(pos, null);
    laid.doc.set(id, { ...frame, parent: { id: "root", pos }, y, fill: LOOK.frame.fill, stroke: LOOK.frame.stroke });
    for (const [k, s] of made.doc) if (k !== made.top[0] && isBox(s)) laid.doc.set(nextId(), { ...s, parent: { ...s.parent, id } });
    frames[g.app] = [id];
    y += frame.h + GAP.frame;
  }
  return { doc: laid.doc, memo: { v: 1, seen: marksOf(lay.things), frames } };
}

// ---------------------------------------------------------------- what this device remembers of the board

/** Per board: which things it has had or was offered, by hash, and which frames are whose. No name, address or id of a thing is in it. */
export interface Memo { v: 1; seen: string[]; frames: Record<string, ShapeId[]> }
export const memoKey = (board: string): string => `mini.canvas.projectboard.v1:${board}`;
const SEEN_MAX = 2000;
const APPS_MAX = 100;

const mark = (s: string): string => sha256Hex(s).slice(0, 16);
/** A thing is known by its id and, for a page, by its address too: a page opened again has another id, and one that moved on another address. */
const marks = (t: BoardThing): string[] => [mark(`${t.app}\n${plainId(t.id)}`), ...(t.url ? [mark(`page\n${t.url}`)] : [])];
export const marksOf = (things: readonly BoardThing[]): string[] => things.flatMap(marks);

/** What was kept, read back defensively; null when it does not read. */
export function readMemo(raw: unknown): Memo | null {
  const m = raw as { v?: unknown; seen?: unknown; frames?: unknown } | null | undefined;
  if (!m || typeof m !== "object" || m.v !== 1 || !Array.isArray(m.seen)) return null;
  const frames: Memo["frames"] = {};
  if (m.frames && typeof m.frames === "object" && !Array.isArray(m.frames)) {
    for (const [app, ids] of Object.entries(m.frames).slice(0, APPS_MAX)) if (Array.isArray(ids)) { const ok = ids.filter(isShapeId).slice(-10); if (ok.length) frames[app] = ok; }
  }
  return { v: 1, seen: m.seen.filter((s): s is string => typeof s === "string" && /^[0-9a-f]{16}$/.test(s)).slice(-SEEN_MAX), frames };
}
/** The memo with these things known, and these frames as the newest of their apps. */
export function remember(m: Memo, things: readonly BoardThing[], frames: Readonly<Record<string, ShapeId>> = {}): Memo {
  const had = new Set(m.seen), next = { ...m.frames };
  const seen = [...m.seen, ...marksOf(things).filter((s) => !had.has(s) && had.add(s))].slice(-SEEN_MAX);
  for (const [app, id] of Object.entries(frames)) next[app] = [...(next[app] ?? []).filter((x) => x !== id), id].slice(-10);
  return { v: 1, seen, frames: next };
}

/** What is in the project and was never on this board or passed over. One that stands there already, put down by hand, is not new either. */
export function fresh(word: BoardWord, memo: Memo, doc: Doc): BoardThing[] {
  const seen = new Set(memo.seen), left = word.things.filter((t) => !marks(t).some((m) => seen.has(m)));
  if (!left.length) return [];
  const here = new Set([...doc.values()].flatMap((s) => { const from = sourceOf(s, false), of = thingOf(s, false); return [...(from ? [sourceKey(from)] : []), ...(of ? [sameThing(of)] : [])]; }));
  // A note can stand there as a shape made from it, too.
  return left.filter((t) => { const { source, thing } = cardFor(t), keys = [...(source ? [sourceKey(source)] : []), ...(thing ? [sameThing(thing)] : []), ...(thing?.kind === "note" ? [sourceKey({ kind: "note", id: thing.id })] : [])]; return !keys.some((k) => here.has(k)); });
}
/** Known things whose other mark is not kept yet (a page under a new id or address), so that they stay known when the first one goes. */
export const moved = (word: BoardWord, memo: Memo): BoardThing[] => {
  const seen = new Set(memo.seen);
  return word.things.filter((t) => { const m = marks(t); return m.some((x) => seen.has(x)) && !m.every((x) => seen.has(x)); });
};

/** "2 new in Trip", and their names. */
export function offerWords(things: readonly BoardThing[], project: string): { text: string; names: string } {
  const some = things.slice(0, 3).map((t) => t.title), more = things.length - some.length;
  return { text: `${things.length} new in ${project}`, names: `${some.join(", ")}${more ? ` and ${more} more` : ""}` };
}

// ---------------------------------------------------------------- adding later

const overlaps = (a: Rect, b: Rect, by: number): boolean => a.x < b.x + b.w + by && b.x < a.x + a.w + by && a.y < b.y + b.h + by && b.y < a.y + a.h + by;

const PLACES_TRIED = 20_000;
/** Up to `n` free places for a card in a frame `w` wide, row by row, none below `h`. `kids` are what is in it, in its own space. */
export function freePlaces(w: number, h: number, kids: readonly Rect[], n: number): { x: number; y: number }[] {
  const cols = columnsIn(w), out: { x: number; y: number }[] = [];
  if (!cols) return out;
  for (let i = 0; out.length < n && i < PLACES_TRIED; i++) {
    const at = place(i, cols);
    if (at.y + CARD.h + GAP.pad > h) break;
    if (!kids.some((k) => overlaps({ ...at, w: CARD.w, h: CARD.h }, k, 0))) out.push(at);
  }
  return out;
}

/** The box round a child of a frame in the frame's own space, a turned one's included. */
function kidRect(s: Shape): Rect[] {
  if (!isBox(s)) return [];
  if (!s.rot) return [{ x: s.x, y: s.y, w: s.w, h: s.h }];
  // Turned about its middle (transform.ts `localMatrix`).
  const c = Math.abs(Math.cos(s.rot)), d = Math.abs(Math.sin(s.rot)), w = s.w * c + s.h * d, h = s.w * d + s.h * c;
  return [{ x: s.x + (s.w - w) / 2, y: s.y + (s.h - h) / 2, w, h }];
}

/** Where a new frame goes: right of or under something on the board, clear of all of it, keeping the whole as close as can be. */
function spotFor(size: Size, taken: readonly Rect[]): { x: number; y: number } {
  if (!taken.length) return { x: 0, y: 0 };
  const x0 = Math.min(...taken.map((r) => r.x)), y0 = Math.min(...taken.map((r) => r.y)), x1 = Math.max(...taken.map((r) => r.x + r.w)), y1 = Math.max(...taken.map((r) => r.y + r.h));
  const spots = [{ x: x0, y: y1 + GAP.frame }, { x: x1 + GAP.frame, y: y0 }];
  // On a very full board only the outside is tried.
  if (taken.length <= 300) for (const r of taken) spots.push({ x: r.x + r.w + GAP.frame, y: r.y }, { x: r.x, y: r.y + r.h + GAP.frame });
  const cost = (s: { x: number; y: number }): number => {
    const w = Math.max(x1, s.x + size.w) - Math.min(x0, s.x), h = Math.max(y1, s.y + size.h) - Math.min(y0, s.y);
    return Math.log((w * h) / Math.max(1, (x1 - x0) * (y1 - y0))) + 0.5 * Math.abs(Math.log(w / h / RATIO));
  };
  const clear = spots.filter((s, i) => i < 2 || !taken.some((r) => overlaps({ ...s, ...size }, r, GAP.frame - 1)));
  return clear.reduce((a, b) => (cost(b) < cost(a) ? b : a));
}

export interface Added { ops: DocOp[]; ids: ShapeId[]; /** The frames made, by app. */ frames: Record<string, ShapeId> }

/** The one edit that puts `things` on the board: a card each, and only where it must a new frame or a taller one. */
export function addOps(layout: Layout, memo: Memo, things: readonly BoardThing[], nextId: () => ShapeId, from?: ThingPlace): Added {
  const { doc, tree } = layout, ops: DocOp[] = [], ids: ShapeId[] = [], frames: Added["frames"] = {};
  const top = (tree.children.get("root") ?? []).flatMap((id) => { const r = layout.bounds(id); return r ? [{ id, r }] : []; });
  let front: string | null = null;
  for (const g of groupsOf(things)) {
    let left = g.things;
    const put = (frame: ShapeId, spots: readonly { x: number; y: number }[], first: string) => {
      let pos = first;
      for (const [i, at] of spots.entries()) { const t = left[i]; if (!t) break; if (i) pos = between(pos, null); const id = nextId(); ops.push({ op: "create", id, shape: card(t, frame, pos, at, from) }); ids.push(id); }
      left = left.slice(spots.length);
    };
    // Its own frames, the newest first; failing those, one the person named after the app.
    const named = [...doc].flatMap(([id, s]) => (isBox(s) && s.kind === "frame" && s.parent.id === "root" && s.text?.trim() === g.name ? [id] : []));
    for (const id of new Set([...(memo.frames[g.app] ?? [])].reverse().concat(named))) {
      const f = doc.get(id);
      if (!left.length || !isBox(f) || f.kind !== "frame" || layout.hidden.has(id)) continue;
      const kids = (tree.children.get(id) ?? []).flatMap((k) => { const s = doc.get(k); return s ? kidRect(s) : []; });
      let spots = freePlaces(f.w, f.h, kids, left.length), h = f.h;
      if (spots.length < left.length && f.parent.id === "root" && !f.rot) {
        const more = freePlaces(f.w, Infinity, kids, left.length), last = more[more.length - 1], mine = top.find((x) => x.id === id);
        const tall = last ? last.y + CARD.h + GAP.pad : 0;
        if (mine && tall > f.h && !top.some((x) => x !== mine && overlaps({ ...mine.r, h: tall + GAP.card }, x.r, 0) && !overlaps(mine.r, x.r, 0))) { spots = more; h = tall; mine.r = { ...mine.r, h: tall }; }
      }
      if (!spots.length) continue;
      if (h > f.h) ops.push({ op: "update", id, patch: { h } });
      put(id, spots, edgePos(doc, tree, id, "front"));
    }
    if (!left.length) continue;
    // A second frame of an app says that it goes on from the first.
    const goesOn = left.length < g.things.length || (memo.frames[g.app] ?? []).some((f) => doc.get(f)?.kind === "frame") || named.length > 0;
    const n = placesFor(left.length), cols = Math.max(1, Math.ceil(Math.sqrt(0.7 * n))), size = { w: across(cols), h: down(Math.ceil(n / cols)) }, id = nextId();
    const at = spotFor(size, top.map((x) => x.r));
    front = front ? between(front, null) : edgePos(doc, tree, "root", "front");
    ops.push({ op: "create", id, shape: box("frame", "root", front, { ...at, ...size }, LOOK.frame, goesOn ? `More in ${g.name}` : g.name) });
    top.push({ id, r: { ...at, ...size } });
    frames[g.app] = id;
    put(id, left.map((_, i) => place(i, cols)), between(null, null));
  }
  return { ops, ids, frames };
}

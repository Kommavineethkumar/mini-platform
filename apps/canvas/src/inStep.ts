// A board and what it became, kept in step both ways (Labs, `labsOutAndBack`; docs/design/boards-out-and-back.md). Three things are
// compared line by line: the words both sides had when they were last the same (`CopyLine[]`, copies.ts), the board now, and the
// other side now (a note, copyNote.ts; a table). What changed on one side goes to the other; what changed on both is asked about.
//
// - A line on the board is known by its shape. The other side has no such names, so its lines are found again by their words: the
//   same words in the same order under the same heading, then anywhere (it moved), then the most alike of what is left (it was
//   edited); the rest is new, or gone. Equal lines are paired in order.
// - A frame is a heading there. It is kept as a line of its own whose `frame` is the frame itself, so it can be renamed on either side.
// - Nothing is settled in silence: a change that was not chosen stays in `nextBase` as it was, and is found again next time.
//
// It knows nothing of Markdown or of tables: it says what to do on each side (`boardEdits`, `otherEdits`), and the piece that knows
// that side does it. Pure: no DOM, no host.
import type { CopyLine } from "./copies";
import type { ShapeId } from "./model";

/** What the other side holds now. The first group is what stands before any heading: its title is null when it has none. */
export interface OtherGroup { key: string; title: string | null }
export interface OtherLine {
  key: string;
  /** The group it stands in. */
  group: string;
  words: string;
  /** Not a line of a list but something to leave where it is (a table, code): offered, never ticked, never counted. */
  apart?: boolean;
}
export interface OtherSide { groups: readonly OtherGroup[]; lines: readonly OtherLine[] }

export interface InStepInput {
  base: readonly CopyLine[];
  /** The board now, in reading order, frames included (`shape === frame`). */
  board: readonly CopyLine[];
  other: OtherSide;
  /** What the other side's first group is on the board: the frame this is about, or null for what stands outside every frame. */
  top: ShapeId | null;
  /** Words as they are compared: two lines are the same when this says the same of both. */
  same?: (words: string) => string;
  /** How many things without words a frame holds (a picture, a drawing): one that holds any is never offered to be removed. */
  holds?: (frame: ShapeId) => number;
  /**
   * The other side holds many lines the board never had, as with a table of which only the first rows were laid out. One of those may be
   * more alike to an edited line than the line itself is ("Seat 12" and "Seat 112"), so an edited line is only looked for right where it was.
   */
  crowd?: boolean;
}

/** A new line longer than this is a text and not a note: it is offered, not ticked. */
export const LONG = 400;
/** A shape holds no more than this (model.ts MAX_TEXT). */
export const SHAPE_MAX = 4000;

/** Where a line stands, on both sides: `""` outside every frame, a frame's id, or `+` and the key of a heading no frame has. */
export type PlaceId = string;
export interface Place {
  id: PlaceId;
  /** The frame, when it is on the board now. */
  frame: ShapeId | null;
  /** The other side's group, when it is there now. */
  group: string | null;
  title: string;
}

export type ChangeKind = "new" | "changed" | "moved" | "gone" | "both";
export interface Change {
  id: string;
  kind: ChangeKind;
  /** The side it goes to; null when both changed and one has to be chosen. */
  to: "board" | "other" | null;
  /** A line, or a frame and its heading. */
  about: "line" | "group";
  /** What is different: the words, or where it stands. */
  what: "words" | "place";
  shape?: ShapeId;
  key?: string;
  /** Before and after, on the side it goes to. For `both`: the board's and the other side's. */
  before: string;
  after: string;
  /** Where the line stands (its title; "" outside every frame). */
  where: string;
  /** Ticked when it is first shown. */
  tick: boolean;
  /** Not worth telling of by itself: a long text someone wrote there, or a place that only a removed heading changed. */
  quiet: boolean;
  /** Why it cannot be done at all. */
  blocked?: "long";
  /** Gone from one side, while the other changed its words since. */
  edited?: boolean;
  /** New in a part of the other side that was not laid out on the board (layPlan.ts `inPart`). */
  outside?: boolean;
}

/** What was chosen: a change that is not here is left. For `both`, whose words (or place) are kept. */
export type Picks = ReadonlyMap<string, true | "board" | "other">;

interface Line { shape: ShapeId; place: PlaceId; words: string }
interface Pair { base: Line; board: Line | null; other: (OtherLine & { place: PlaceId }) | null }
export interface InStep {
  changes: Change[];
  /** Kept for the edits and the next base; not for show. */
  readonly inner: {
    pairs: readonly Pair[];
    /** Lines both sides gained, the same words in the same place. */
    twins: readonly { board: Line; key: string }[];
    places: ReadonlyMap<PlaceId, Place>;
    board: readonly Line[];
    other: readonly (OtherLine & { place: PlaceId })[];
    base: readonly CopyLine[];
    boardHeads: ReadonlyMap<ShapeId, string>;
    top: ShapeId | null;
  };
}

export const tidy = (words: string): string => words.replace(/\s+/g, " ").trim();

// ------------------------------------------------------------------ pairing

/** The longest run both lists have in the same order: pairs of indexes. */
export function inOrder<A, B>(a: readonly A[], b: readonly B[], eq: (x: A, y: B) => boolean): [number, number][] {
  let from = 0, endA = a.length, endB = b.length;
  const head: [number, number][] = [], tail: [number, number][] = [];
  while (from < endA && from < endB && eq(a[from] as A, b[from] as B)) { head.push([from, from]); from++; }
  while (endA > from && endB > from && eq(a[endA - 1] as A, b[endB - 1] as B)) tail.push([--endA, --endB]);
  const n = endA - from, m = endB - from, w = m + 1;
  if (n && m) {
    const len = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      len[i * w + j] = eq(a[from + i] as A, b[from + j] as B) ? (len[(i + 1) * w + j + 1] ?? 0) + 1 : Math.max(len[(i + 1) * w + j] ?? 0, len[i * w + j + 1] ?? 0);
    }
    for (let i = 0, j = 0; i < n && j < m;) {
      if (eq(a[from + i] as A, b[from + j] as B)) { head.push([from + i, from + j]); i++; j++; }
      else if ((len[(i + 1) * w + j] ?? 0) >= (len[i * w + j + 1] ?? 0)) i++; else j++;
    }
  }
  return [...head, ...tail.reverse()];
}

const counted = (parts: readonly string[]): Map<string, number> => { const m = new Map<string, number>(); for (const p of parts) m.set(p, (m.get(p) ?? 0) + 1); return m; };
function dice(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): number {
  let both = 0, all = 0;
  for (const [k, n] of a) { all += n; both += Math.min(n, b.get(k) ?? 0); }
  for (const n of b.values()) all += n;
  return all ? (2 * both) / all : 0;
}
interface Look { flat: string; words: ReadonlyMap<string, number>; pairs: ReadonlyMap<string, number> }
function lookOf(text: string): Look {
  const t = text.toLowerCase().slice(0, 600), flat = t.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return { flat, words: counted(flat ? flat.split(" ") : []), pairs: counted(Array.from({ length: Math.max(0, flat.length - 1) }, (_, i) => flat.slice(i, i + 2))) };
}
/** A line somebody wrote on from, or cut short. */
const goesOn = (a: string, b: string): boolean => Math.min(a.length, b.length) >= 3 && (a.startsWith(`${b} `) || b.startsWith(`${a} `));
const score = (x: Look, y: Look): number => Math.max(dice(x.words, y.words), dice(x.pairs, y.pairs), goesOn(x.flat, y.flat) ? 0.7 : 0);
/** How alike two lines are, 0 to 1, by their words and by their letters: "Book venue" and "Book the venue" are, two short notes that share "the" are not. */
export const alike = (a: string, b: string): number => score(lookOf(a), lookOf(b));
/** Enough to be the same line edited: between the same neighbours, elsewhere under the same heading, under another one. */
const EDITED = { between: 0.5, near: 0.6, far: 0.8 } as const;
/** Past this many comparisons only lines at about the same place in the two lists are compared. */
const MOST = 20_000;

/** Pairs what is left by how alike it is, the most alike first. */
function byLikeness<A extends { words: string }, B extends { words: string }>(a: readonly A[], b: readonly B[], least: number, pair: (x: A, y: B) => void): void {
  if (!a.length || !b.length) return;
  const la = a.map((x) => lookOf(x.words)), lb = b.map((y) => lookOf(y.words)), near = a.length * b.length > MOST ? 20 : Number.POSITIVE_INFINITY;
  const found: { i: number; j: number; score: number }[] = [];
  for (const [i, x] of la.entries()) for (const [j, y] of lb.entries()) {
    if (Math.abs((i / a.length) * b.length - j) > near) continue;
    const n = score(x, y);
    if (n >= least) found.push({ i, j, score: n });
  }
  found.sort((p, q) => q.score - p.score || p.i - q.i || p.j - q.j);
  const usedA = new Set<number>(), usedB = new Set<number>();
  for (const { i, j } of found) {
    if (usedA.has(i) || usedB.has(j)) continue;
    usedA.add(i); usedB.add(j);
    pair(a[i] as A, b[j] as B);
  }
}

/** Groups by a key, in order. */
function by<T>(list: readonly T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of list) { const k = key(x), at = out.get(k); if (at) at.push(x); else out.set(k, [x]); }
  return out;
}

type Placed = OtherLine & { place: PlaceId };
/** Which line of the other side each base line is now. */
function pairLines(base: readonly Line[], other: readonly Placed[], boardNow: ReadonlyMap<ShapeId, Line>, same: (w: string) => string, crowd = false): Map<ShapeId, Placed> {
  const out = new Map<ShapeId, Placed>(), taken = new Set<string>();
  const put = (b: Line, o: Placed) => { out.set(b.shape, o); taken.add(o.key); };
  const keyB = new Map(base.map((b) => [b.shape, same(b.words)])), keyO = new Map(other.map((o) => [o.key, same(o.words)]));
  const leftB = (list: readonly Line[] = base) => list.filter((b) => !out.has(b.shape)), leftO = (list: readonly Placed[] = other) => list.filter((o) => !taken.has(o.key));
  const equal = (b: Line, o: Placed) => keyB.get(b.shape) === keyO.get(o.key);
  const baseIn = by(base, (b) => b.place), otherIn = by(other, (o) => o.place);
  const anywhere = (bs: readonly Line[], os: readonly Placed[]) => { const spare = by(os, (o) => keyO.get(o.key) ?? ""); for (const b of bs) { const o = spare.get(keyB.get(b.shape) ?? "")?.shift(); if (o) put(b, o); } };
  // The same words in the same order, or else in any, under the same heading; then across headings.
  const known = new Set(keyB.values()), run = (bs: readonly Line[], os: readonly Placed[]) => {
    const list = os.filter((o) => known.has(keyO.get(o.key) ?? ""));
    for (const [i, j] of inOrder(bs, list, equal)) put(bs[i] as Line, list[j] as Placed);
  };
  // Lines before what stands apart: a picture named "Map" is not the line "Map" beside it.
  for (const [place, bs] of baseIn) { const os = otherIn.get(place) ?? [], rows = os.filter((o) => !o.apart); run(bs, rows); anywhere(leftB(bs), leftO(rows)); run(leftB(bs), leftO(os)); anywhere(leftB(bs), leftO(os)); }
  run(leftB(), leftO());
  anywhere(leftB(), leftO());
  // Both sides were given the same new words, or the last look was cut short before it was kept.
  const again = by(leftO(), (o) => `${o.place}\n${keyO.get(o.key) ?? ""}`);
  for (const b of leftB()) { const now = boardNow.get(b.shape), o = now && again.get(`${now.place}\n${same(now.words)}`)?.shift(); if (o) put(b, o); }
  // Edited: between the same neighbours first, then anywhere under the heading, then, when it is nearly the same, under another.
  for (const [place, bs] of baseIn) {
    const os = otherIn.get(place) ?? [], at = new Map(os.map((o, i) => [o.key, i]));
    let gap: Line[] = [], from = -1;
    const close = (to: number) => { byLikeness(gap, leftO(os.slice(from + 1, crowd ? Math.min(to, from + 1 + gap.length) : to)), EDITED.between, put); gap = []; };
    for (const b of bs) {
      const i = at.get(out.get(b.shape)?.key ?? "") ?? -1;
      if (i > from) { close(i); from = i; } else if (!out.has(b.shape)) gap.push(b);
    }
    close(os.length);
    if (!crowd) byLikeness(leftB(bs), leftO(os), EDITED.near, put);
  }
  if (!crowd) byLikeness(leftB(), leftO(), EDITED.far, put);
  return out;
}

/** Which frame each heading of the other side is: by its title, then by the lines under it, then by a title that is nearly the same. */
function pairGroups(i: InStepInput, same: (w: string) => string, baseLines: readonly CopyLine[], heads: ReadonlyMap<ShapeId, string>): Map<string, PlaceId> {
  const out = new Map<string, PlaceId>(), used = new Set<ShapeId>();
  const [first, ...groups] = i.other.groups;
  if (first) out.set(first.key, i.top ?? "");
  if (i.top) used.add(i.top);
  const put = (f: { id: ShapeId }, g: OtherGroup) => { out.set(g.key, f.id); used.add(f.id); };
  const was = i.base.filter((l) => l.shape === l.frame && l.shape !== i.top).map((l) => ({ id: l.shape, words: l.words }));
  const known = new Set(was.map((f) => f.id)), added = [...heads].filter(([id]) => !known.has(id) && id !== i.top).map(([id, words]) => ({ id, words }));
  const now = was.flatMap((f) => { const words = heads.get(f.id); return words === undefined ? [] : [{ id: f.id, words }]; });
  const left = () => groups.filter((g) => !out.has(g.key)), free = <T extends { id: ShapeId }>(list: readonly T[]) => list.filter((f) => !used.has(f.id));
  // Several headings with one name and fewer frames with it (only one was laid out): the one that has a frame's lines is that frame's.
  const linesIn = by(i.other.lines, (l) => l.group), saysIn = (key: string) => new Set((linesIn.get(key) ?? []).map((l) => same(l.words)));
  for (const f of was) {
    const twins = groups.filter((g) => same(g.title ?? "") === same(f.words));
    if (twins.length < 2 || was.filter((x) => same(x.words) === same(f.words)).length >= twins.length) continue;
    const mine = baseLines.filter((l) => l.frame === f.id).map((l) => same(l.words)), best = twins.filter((g) => !out.has(g.key)).map((g) => { const theirs = saysIn(g.key); return { g, n: mine.filter((w) => theirs.has(w)).length, more: theirs.size }; }).sort((p, q) => q.n - p.n || p.more - q.more)[0];
    if (best && (best.n || !mine.length)) put(f, best.g);
  }
  for (const list of [was, now, added]) {
    const fs = free(list), gs = left();
    for (const [a, b] of inOrder(fs, gs, (f, g) => same(f.words) === same(g.title ?? ""))) put(fs[a] as { id: ShapeId }, gs[b] as OtherGroup);
    for (const f of free(list)) { const g = left().find((x) => same(x.title ?? "") === same(f.words)); if (g) put(f, g); }
  }
  // A renamed one is known by what still stands under it.
  const under = by(i.other.lines, (l) => l.group), shares: { f: { id: ShapeId }; g: OtherGroup; n: number; more: number }[] = [];
  for (const f of free(was)) {
    const mine = counted(baseLines.filter((l) => l.frame === f.id).map((l) => same(l.words))), size = [...mine.values()].reduce((n, x) => n + x, 0);
    for (const g of left()) {
      const theirs = counted((under.get(g.key) ?? []).map((l) => same(l.words)));
      let n = 0;
      for (const [k, c] of mine) n += Math.min(c, theirs.get(k) ?? 0);
      if (n && n * 2 >= size) shares.push({ f, g, n, more: under.get(g.key)?.length ?? 0 });
    }
  }
  for (const s of shares.sort((p, q) => q.n - p.n || p.more - q.more)) if (!used.has(s.f.id) && !out.has(s.g.key)) put(s.f, s.g);
  byLikeness(free(was), left().map((g) => ({ ...g, words: g.title ?? "" })), EDITED.between, (f, g) => put(f, g));
  for (const g of left()) out.set(g.key, `+${g.key}`);
  return out;
}

// ------------------------------------------------------------------ what is different

/** What is different between the two sides, told apart by what both had when they were last the same. */
export function compare(i: InStepInput): InStep {
  const same = i.same ?? tidy, placeOf = (f: ShapeId | null): PlaceId => f ?? "";
  const heads = new Map(i.board.filter((l) => l.shape === l.frame).map((l) => [l.shape, l.words]));
  const board: Line[] = i.board.filter((l) => l.shape !== l.frame).map((l) => ({ shape: l.shape, place: placeOf(l.frame), words: l.words }));
  const boardNow = new Map(board.map((l) => [l.shape, l]));
  const seen = new Set<ShapeId>(), base = i.base.filter((l) => !seen.has(l.shape) && !!seen.add(l.shape));
  const baseHeads = new Map(base.filter((l) => l.shape === l.frame).map((l) => [l.shape, l.words])), baseText = base.filter((l) => l.shape !== l.frame);
  const groupPlace = pairGroups({ ...i, base }, same, baseText, heads), groupOf = new Map([...groupPlace].map(([g, p]) => [p, g]));
  const other: Placed[] = i.other.lines.map((l) => ({ ...l, place: groupPlace.get(l.group) ?? "" }));
  const titles = new Map(i.other.groups.map((g) => [g.key, g.title]));

  const places = new Map<PlaceId, Place>();
  const place = (id: PlaceId): Place => {
    let p = places.get(id);
    if (!p) {
      const frame = heads.has(id as ShapeId) ? (id as ShapeId) : null, group = groupOf.get(id) ?? null;
      p = { id, frame, group, title: id === "" ? "" : (frame ? heads.get(frame) : undefined) ?? (group ? titles.get(group) : undefined) ?? baseHeads.get(id as ShapeId) ?? "" };
      places.set(id, p);
    }
    return p;
  };
  for (const id of [...heads.keys(), ...baseHeads.keys(), ...groupPlace.values(), ...board.map((l) => l.place)]) place(id);

  const found = pairLines(baseText.map((l) => ({ shape: l.shape, place: placeOf(l.frame), words: l.words })), other, boardNow, same, i.crowd);
  const pairs: Pair[] = baseText.map((l) => ({ base: { shape: l.shape, place: placeOf(l.frame), words: l.words }, board: boardNow.get(l.shape) ?? null, other: found.get(l.shape) ?? null }));
  const known = new Set(baseText.map((l) => l.shape)), taken = new Set([...found.values()].map((o) => o.key));
  const spare = by(other.filter((o) => !taken.has(o.key)), (o) => `${o.place}\n${same(o.words)}`);
  const twins: { board: Line; key: string }[] = [], freshBoard: Line[] = [];
  for (const l of board) {
    if (known.has(l.shape)) continue;
    const twin = spare.get(`${l.place}\n${same(l.words)}`)?.shift();
    if (twin) { twins.push({ board: l, key: twin.key }); taken.add(twin.key); } else freshBoard.push(l);
  }
  const freshOther = other.filter((o) => !taken.has(o.key));

  const changes: Change[] = [];
  const say = (c: Omit<Change, "tick" | "quiet"> & { tick?: boolean; quiet?: boolean }) => changes.push({ tick: c.to !== null && c.kind !== "gone" && !c.quiet && !c.blocked, quiet: false, ...c });
  const tooLong = (words: string) => (words.length > SHAPE_MAX ? { blocked: "long" as const, tick: false } : {});

  // The frames and their headings.
  const beneath = by(other, (o) => o.place), inFrame = by(board, (l) => l.place), pairOfKey = new Map(pairs.flatMap((p) => (p.other ? [[p.other.key, p] as const] : []))), pairOfShape = new Map(pairs.map((p) => [p.base.shape, p]));
  for (const [id, was] of baseHeads) {
    const now = heads.get(id), group = groupOf.get(id), title = group === undefined ? undefined : titles.get(group) ?? undefined;
    if (now !== undefined && group !== undefined) {
      if (title === undefined || same(now) === same(title)) continue;
      const mine = same(now) !== same(was), theirs = same(title) !== same(was);
      if (mine && theirs) say({ id: `words:${id}`, kind: "both", to: null, about: "group", what: "words", shape: id, key: group, before: now, after: title, where: now });
      else if (mine) say({ id: `words:${id}`, kind: "changed", to: "other", about: "group", what: "words", shape: id, key: group, before: title, after: now, where: now });
      else say({ id: `words:${id}`, kind: "changed", to: "board", about: "group", what: "words", shape: id, key: group, before: now, after: title, where: now, ...tooLong(title) });
    } else if (now === undefined && group !== undefined && id !== i.top) {
      // Its frame is gone from the board. The heading may go too when nothing under it stands on its own.
      const stays = (beneath.get(id) ?? []).some((o) => { const p = pairOfKey.get(o.key); return !p || (p.board !== null && p.board.place === id); });
      if (!stays) say({ id: `gone:${id}`, kind: "gone", to: "other", about: "group", what: "words", shape: id, key: group, before: title ?? was, after: "", where: title ?? was });
    } else if (now !== undefined && group === undefined && id !== i.top) {
      const stays = (i.holds?.(id) ?? 0) > 0 || (inFrame.get(id) ?? []).some((l) => { const p = pairOfShape.get(l.shape); return !p || p.base.place !== id || (p.other !== null && p.other.place === id); });
      if (!stays) say({ id: `gone:${id}`, kind: "gone", to: "board", about: "group", what: "words", shape: id, before: now, after: "", where: now });
    }
  }

  // The lines both sides had.
  for (const { base: b, board: mine, other: theirs } of pairs) {
    const at = { about: "line" as const, shape: b.shape, ...(theirs ? { key: theirs.key } : {}) };
    if (!mine && !theirs) continue;
    if (!mine && theirs) { say({ ...at, id: `gone:${b.shape}`, kind: "gone", to: "other", what: "words", before: theirs.words, after: "", where: place(theirs.place).title, ...(same(theirs.words) !== same(b.words) ? { edited: true } : {}) }); continue; }
    if (mine && !theirs) { say({ ...at, id: `gone:${b.shape}`, kind: "gone", to: "board", what: "words", before: mine.words, after: "", where: place(mine.place).title, ...(same(mine.words) !== same(b.words) ? { edited: true } : {}) }); continue; }
    if (!mine || !theirs) continue;
    if (same(mine.words) !== same(theirs.words)) {
      const w = { ...at, id: `words:${b.shape}`, what: "words" as const, where: place(mine.place).title };
      if (same(mine.words) === same(b.words)) say({ ...w, kind: "changed", to: "board", before: mine.words, after: theirs.words, ...tooLong(theirs.words) });
      else if (same(theirs.words) === same(b.words)) say({ ...w, kind: "changed", to: "other", before: theirs.words, after: mine.words });
      else say({ ...w, kind: "both", to: null, before: mine.words, after: theirs.words });
    }
    if (mine.place !== theirs.place) {
      const w = { ...at, id: `place:${b.shape}`, what: "place" as const, where: mine.words };
      const onBoard = place(mine.place), there = place(theirs.place), was = place(b.place);
      // A heading or a frame taken away with its lines left behind is a change to how it looks, not to where each line belongs.
      if (mine.place === b.place) say({ ...w, kind: "moved", to: "board", before: onBoard.title, after: there.title, quiet: was.group === null });
      else if (theirs.place === b.place) say({ ...w, kind: "moved", to: "other", before: there.title, after: onBoard.title, quiet: b.place !== "" && was.frame === null });
      else say({ ...w, kind: "both", to: null, before: onBoard.title, after: there.title });
    }
  }
  // The lines only one side has.
  for (const l of freshBoard) say({ id: `new:${l.shape}`, kind: "new", to: "other", about: "line", what: "words", shape: l.shape, before: "", after: l.words, where: place(l.place).title });
  for (const o of freshOther) {
    const long = o.apart === true || o.words.length > LONG;
    say({ id: `new+${o.key}`, kind: "new", to: "board", about: "line", what: "words", key: o.key, before: "", after: o.words, where: place(o.place).title, quiet: long, ...tooLong(o.words) });
  }
  return { changes, inner: { pairs, twins, places, board, other, base, boardHeads: heads, top: i.top } };
}

/** How many changes are worth telling of. */
export const changeCount = (step: Pick<InStep, "changes">): number => step.changes.filter((c) => !c.quiet).length;
/** What is ticked when the changes are first shown. */
export const firstPicks = (step: Pick<InStep, "changes">): Map<string, true | "board" | "other"> => new Map(step.changes.flatMap((c) => (c.tick ? [[c.id, true] as const] : [])));
/** The side a change goes to with these picks, or null when it is left. */
export function goesTo(c: Change, picks: Picks): "board" | "other" | null {
  const pick = picks.get(c.id);
  if (pick === undefined || c.blocked) return null;
  // The board's words are kept, so they go to the other side; and the other way round.
  return c.to ?? (pick === "board" ? "other" : pick === "other" ? (c.what === "words" && c.after.length > SHAPE_MAX ? null : "board") : null);
}
/** What a change is, in itself: the same change found again in a second look has the same one. */
export const changeSign = (c: Change): string => JSON.stringify([c.kind, c.to, c.about, c.what, c.shape ?? "", c.before, c.after, c.where]);

// ------------------------------------------------------------------ what to do on each side

export type BoardEdit =
  | { do: "words"; shape: ShapeId; words: string }
  | { do: "name"; frame: ShapeId; words: string }
  /** `to.frame` is null for a place the board has no frame for: outside every frame when `to.id` is "", else a frame to make. */
  | { do: "move"; shape: ShapeId; to: Place }
  | { do: "add"; key: string; words: string; to: Place }
  | { do: "remove"; shape: ShapeId }
  /** Only when nothing is left in it. */
  | { do: "drop"; frame: ShapeId };

/** After a line that is there (`key`), after one that is being added (`shape`), or, with null, at the end of its group. */
export type After = { key: string } | { shape: ShapeId } | null;
export type OtherEdit =
  | { do: "words"; key: string; words: string }
  | { do: "name"; group: string; words: string }
  /** `to.group` is null for a place the other side has no heading for: one to make, with `to.title`. */
  | { do: "move"; key: string; to: Place; after: After }
  | { do: "add"; shape: ShapeId; words: string; to: Place; after: After }
  | { do: "remove"; key: string }
  /** Only when nothing is left under it. */
  | { do: "drop"; group: string };

const placeIn = (step: InStep, id: PlaceId): Place => step.inner.places.get(id) ?? { id, frame: null, group: null, title: "" };
const chosen = (step: InStep, picks: Picks, side: "board" | "other"): Change[] => step.changes.filter((c) => goesTo(c, picks) === side);

export function boardEdits(step: InStep, picks: Picks): BoardEdit[] {
  const { pairs, other } = step.inner, pairOf = new Map(pairs.map((p) => [p.base.shape, p])), lineOf = new Map(other.map((o) => [o.key, o]));
  return chosen(step, picks, "board").flatMap((c): BoardEdit[] => {
    if (c.kind === "new") { const o = c.key === undefined ? undefined : lineOf.get(c.key); return o ? [{ do: "add", key: o.key, words: o.words, to: placeIn(step, o.place) }] : []; }
    if (!c.shape) return [];
    if (c.kind === "gone") return [c.about === "group" ? { do: "drop", frame: c.shape } : { do: "remove", shape: c.shape }];
    if (c.what === "words") return [c.about === "group" ? { do: "name", frame: c.shape, words: c.after } : { do: "words", shape: c.shape, words: c.after }];
    const to = pairOf.get(c.shape)?.other?.place;
    return to === undefined ? [] : [{ do: "move", shape: c.shape, to: placeIn(step, to) }];
  });
}

export function otherEdits(step: InStep, picks: Picks): OtherEdit[] {
  const { pairs, twins, board } = step.inner, mine = chosen(step, picks, "other"), of = (kind: ChangeKind | null, what: "words" | "place") => new Set(mine.filter((c) => c.about === "line" && c.what === what && (kind ? c.kind === kind : c.kind !== "gone" && c.kind !== "new")).map((c) => c.shape));
  const out: OtherEdit[] = [];
  for (const c of mine) {
    if (c.key === undefined) continue;
    if (c.kind === "gone") out.push(c.about === "group" ? { do: "drop", group: c.key } : { do: "remove", key: c.key });
    else if (c.what === "words") { const words = c.kind === "both" ? c.before : c.after; out.push(c.about === "group" ? { do: "name", group: c.key, words } : { do: "words", key: c.key, words }); }
  }
  // Down the board in reading order: a new line, or one that moved, goes after the one before it that stands in the same place there.
  const news = of("new", "words"), moves = of(null, "place"), pairOf = new Map(pairs.map((p) => [p.base.shape, p])), twinOf = new Map(twins.map((t) => [t.board.shape, t.key])), last = new Map<PlaceId, After>();
  for (const l of board) {
    const after = last.get(l.place) ?? null, there = pairOf.get(l.shape)?.other;
    if (news.has(l.shape)) { out.push({ do: "add", shape: l.shape, words: l.words, to: placeIn(step, l.place), after }); last.set(l.place, { shape: l.shape }); }
    else if (there && moves.has(l.shape)) { out.push({ do: "move", key: there.key, to: placeIn(step, l.place), after }); last.set(l.place, { key: there.key }); }
    else if (there && there.place === l.place) last.set(l.place, { key: there.key });
    else { const key = twinOf.get(l.shape); if (key !== undefined) last.set(l.place, { key }); }
  }
  return out;
}

// ------------------------------------------------------------------ the words both sides have after

/** What the board made: the shape of each line that was added, by the other side's key, and the frame of each place that had none. */
export interface Made { lines: ReadonlyMap<string, ShapeId>; frames: ReadonlyMap<PlaceId, ShapeId> }

/**
 * The words both sides had when they were last the same, once these picks are done on both. What was left keeps what it was, so
 * the next look finds it again.
 */
export function nextBase(step: InStep, picks: Picks, made: Made): CopyLine[] {
  const { pairs, twins, places, board, other, base, boardHeads, top } = step.inner;
  const change = new Map(step.changes.map((c) => [c.id, c])), side = (id: string) => { const c = change.get(id); return c ? goesTo(c, picks) : undefined; };
  const frameAt = (id: PlaceId): ShapeId | null => (id === "" ? null : made.frames.get(id) ?? (id as ShapeId));
  const lines: CopyLine[] = [], heads = new Map<ShapeId, string>();

  const leaves = (shape: ShapeId, to: "board" | "other") => side(`gone:${shape}`) === to || side(`place:${shape}`) === to;
  /** A place still has something in it once this is done: its frame, or its heading, is then not taken away. */
  const heldOnBoard = (id: PlaceId) => board.some((l) => l.place === id && !leaves(l.shape, "board"));
  const pairOfKey = new Map(pairs.flatMap((p) => (p.other ? [[p.other.key, p.base.shape] as const] : [])));
  const heldThere = (id: PlaceId) => other.some((o) => { const shape = pairOfKey.get(o.key); return o.place === id && (shape === undefined || !leaves(shape, "other")); });
  /** Places that gain something on the other side: a frame that had no heading there has one then. */
  const filled = new Set(board.filter((l) => side(`new:${l.shape}`) || side(`place:${l.shape}`) === "other").map((l) => l.place));
  const was = new Map(base.filter((l) => l.shape === l.frame).map((l) => [l.shape, l.words]));
  for (const [id, words] of was) {
    const now = boardHeads.get(id), there = !!places.get(id)?.group || id === top, remade = made.frames.get(id), gone = side(`gone:${id}`), c = change.get(`words:${id}`);
    if (now === undefined && !there) { if (remade) heads.set(remade, words); continue; }
    if (remade) heads.set(remade, places.get(id)?.title || words);
    else if (gone) { if (gone === "board" ? heldOnBoard(id) : heldThere(id)) heads.set(id, words); }
    else if (c) { const s = side(c.id); heads.set(id, s === null || s === undefined ? words : s === "board" ? c.after : now ?? words); }
    else if (now !== undefined && (there || filled.has(id))) heads.set(id, now);
    else heads.set(id, words);
  }
  for (const [id, words] of boardHeads) if (!was.has(id) && (filled.has(id) || !!places.get(id)?.group || id === top)) heads.set(id, words);
  for (const [id, frame] of made.frames) if (!was.has(id as ShapeId)) heads.set(frame, places.get(id)?.title ?? "");
  for (const [id, words] of heads) lines.push({ shape: id, frame: id, words });

  for (const { base: b, board: mine, other: theirs } of pairs) {
    if (!mine && !theirs) continue;
    if (!mine || !theirs) { if (!side(`gone:${b.shape}`)) lines.push({ shape: b.shape, frame: frameAt(b.place), words: b.words }); continue; }
    const words = side(`words:${b.shape}`), place = side(`place:${b.shape}`);
    lines.push({
      shape: b.shape,
      frame: frameAt(place === undefined ? mine.place : place === "board" ? theirs.place : place === "other" ? mine.place : b.place),
      words: words === undefined || words === "other" ? mine.words : words === "board" ? theirs.words : b.words,
    });
  }
  for (const t of twins) lines.push({ shape: t.board.shape, frame: frameAt(t.board.place), words: t.board.words });
  for (const l of board) if (side(`new:${l.shape}`)) lines.push({ shape: l.shape, frame: frameAt(l.place), words: l.words });
  for (const o of other) { const shape = made.lines.get(o.key); if (shape) lines.push({ shape, frame: frameAt(o.place), words: o.words }); }
  return lines;
}

// ------------------------------------------------------------------ what changed in a line

export interface Part { text: string; is: "same" | "out" | "in" }
/** The words of a line before and after, piece by piece, for a row that shows what changed. */
export function wordParts(before: string, after: string): Part[] {
  const cut = (s: string) => s.match(/\s+|[\p{L}\p{N}'’]+|[^\s\p{L}\p{N}]/gu) ?? [], a = cut(before), b = cut(after), out: Part[] = [];
  const add = (text: string, is: Part["is"]) => { const last = out.at(-1); if (!text) return; if (last?.is === is) last.text += text; else out.push({ text, is }); };
  if (a.length * b.length > 250_000) return [{ text: before, is: "out" }, { text: after, is: "in" }];
  let i = 0, j = 0;
  for (const [x, y] of [...inOrder(a, b, (p, q) => p === q), [a.length, b.length] as [number, number]]) {
    add(a.slice(i, x).join(""), "out");
    add(b.slice(j, y).join(""), "in");
    if (x < a.length) add(a[x] ?? "", "same");
    i = x + 1; j = y + 1;
  }
  return out;
}

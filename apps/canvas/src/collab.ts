// The canvas over `mini.collab`: the room "canvas" holds one entry per shape. In a team workspace or project it goes
// through the Portal; in a personal workspace the same room lives in `mini.kv` and never leaves the device.
import type { CollabOp, CollabRoom } from "@mini/sdk";
import { COLLAB_LIMITS, type CollabEntry, type CollabPeer } from "@mini/types";
import { buildTree, isConnector, isOpaque, isPlaceholderBox, isShapeId, patchDoc, placeIn, type BoxShape, type Doc, type Shape, type ShapeId } from "./model";
import { sizedTable } from "./table";
import type { LiveView } from "./follow";
import type { LiveInk } from "./ink/live";
import type { LiveLaser } from "./laser";
import type { PresentState } from "./slides";
import type { LiveSpot } from "./spotlight";
import type { LiveCheer } from "./cheer";
import type { LiveTimer } from "./timer";
import type { LiveBallot, LiveVote } from "./vote";
import { IDENTITY, localMatrix, multiply, type Mat } from "./transform";

export const CANVAS_ROOM = "canvas";

/**
 * How entries store x, y: the arrangement key `coords`. The first Canvas stored canvas (absolute) coordinates and wrote
 * no marker. Entries last written at or before seq `relativeAfter` still hold canvas coordinates; every later write
 * holds coordinates relative to the parent frame. No marker: every entry is absolute.
 */
export const COORDS = "coords";
export interface Coords { relativeAfter: number }

export type CanvasRoom = CollabRoom<Shape, Coords>;
export type CanvasOp = CollabOp<Shape, Coords>;
export type CanvasWrite = Exclude<CanvasOp, { op: "arr" }> & { id: ShapeId };

/** The room's marker, if a well-formed one is there. */
export function coordsOf(arrangement: Record<string, unknown>): Coords | null {
  const c = arrangement[COORDS] as Partial<Coords> | undefined;
  return c && typeof c === "object" && Number.isFinite(c.relativeAfter) && c.relativeAfter! >= 0 ? { relativeAfter: c.relativeAfter! } : null;
}

/** Whether an entry still holds canvas coordinates: numbered at or before the marker's seq (any, with no marker). */
export const isAbsolute = (e: Pick<CollabEntry<Shape>, "seq" | "pending">, coords: Coords | null): boolean => !e.pending && e.seq <= (coords?.relativeAfter ?? Infinity);

type Source = Pick<CanvasRoom, "entries" | "arrangement">;

/**
 * The canvas as the app holds it, every x, y relative to the parent frame, whatever coordinates each entry was written
 * in. `stale` keeps the stored value of each entry still in canvas coordinates inside a frame (one at the root reads
 * the same either way).
 */
export function readRoom(room: Source): { doc: Map<ShapeId, Shape>; stale: Map<ShapeId, Shape>; coords: Coords | null } {
  const entries = room.entries(), coords = coordsOf(room.arrangement());
  const stored: Doc = new Map(entries.map((e) => [e.id as ShapeId, sizedTable(e.value)]));
  const absolute = new Set(entries.filter((e) => isAbsolute(e, coords)).map((e) => e.id));
  const tree = buildTree(stored), world = new Map<ShapeId, Mat>();
  const doc = new Map<ShapeId, Shape>(), stale = new Map<ShapeId, Shape>();
  for (const id of tree.order) {
    const s = stored.get(id)!, parent = tree.parents.get(id)!, space = parent === "root" ? IDENTITY : world.get(parent)!;
    // A connector is newer than canvas coordinates, so it is never stale; and nothing sits inside one, so it has no space.
    if (isConnector(s)) { doc.set(id, s); continue; }
    // A kind this build does not know is handed back as stored and never converted: it is not ours to rewrite. One with
    // a usable box still gives what sits in it a space.
    if (isOpaque(s)) {
      if (isPlaceholderBox(s)) world.set(id, multiply(space, localMatrix(s as unknown as Parameters<typeof localMatrix>[0])));
      doc.set(id, s);
      continue;
    }
    if (parent !== "root" && absolute.has(id)) {
      world.set(id, localMatrix(s));
      doc.set(id, { ...s, ...placeIn(space, localMatrix(s), s) });
      stale.set(id, s);
    } else {
      world.set(id, multiply(space, localMatrix(s)));
      doc.set(id, s);
    }
  }
  return { doc, stale, coords };
}

/**
 * The writes that bring a room onto frame-relative coordinates, or none. The marker goes first, so whoever opens the room
 * meanwhile reads every entry right; then each stale entry, from the value read (`base`). An entry someone converted
 * already is past the marker's seq and not stale, so converting twice, or two writers converting at once, never offsets
 * anything twice.
 */
export function conversion(room: Source): CanvasOp[] {
  const ops: CanvasOp[] = [];
  let coords = coordsOf(room.arrangement());
  if (!coords) {
    coords = { relativeAfter: room.entries().reduce((m, e) => (e.pending ? m : Math.max(m, e.seq)), 0) };
    ops.push({ op: "arr", key: COORDS, value: coords });
  }
  const { doc, stale } = readRoom({ entries: () => room.entries(), arrangement: () => ({ [COORDS]: coords }) });
  for (const [id, was] of stale) ops.push({ op: "set", id, value: doc.get(id)!, base: was });
  return ops;
}

/** The board with what the room just said of some shapes. A table comes with the size it was made at: the one it has follows from its cells (table.ts). */
export function heard(doc: Doc, e: { entries: readonly { id: string; value: Shape }[]; removed: readonly string[] }): Doc {
  return patchDoc(
    doc,
    e.entries as readonly { id: ShapeId; value: Shape }[],
    e.removed as readonly ShapeId[],
  );
}

/** Compare only the properties an inverse would touch, or the entire shape for a deletion. */
export function matchesShape(a: Shape, b: Shape, fields?: Partial<Shape>): boolean {
  if (a === b) return true;
  // A table's size is not written, it follows from its cells (table.ts): what the room holds of it says nothing.
  const sized = a.kind === "table" && b.kind === "table";
  const keys = (Object.keys(fields ?? { ...a, ...b }) as (keyof Shape | "w" | "h")[]).filter((k) => !(sized && (k === "w" || k === "h"))) as (keyof Shape)[];
  return keys.every((k) => k === "parent" ? a.parent.id === b.parent.id && a.parent.pos === b.parent.pos : sameValue(a[k], b[k]));
}

/** Shapes come back from the room as fresh copies, so a connector's ends (and any other plain object or list) compare by value. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.hasOwn(b, k) && sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** A changed table as it is written: with the size the room already has, on both sides, so two people who each made it larger never clash over it. */
function unsized(now: Shape, was: Shape, held: Shape | undefined): { value: Shape; base: Shape } {
  const { w, h } = (held?.kind === "table" ? held : was) as BoxShape;
  return { value: { ...now, w, h } as Shape, base: { ...was, w, h } as Shape };
}

/** Capture a delete's revision before any writes start. A restore, like a create, must never replace
 *  a live entry. Ordinary edits retain three-way merging for changes to independent fields. */
export function roomOps(before: Doc, after: Doc, ids: Iterable<ShapeId>, room?: Pick<CanvasRoom, "get"> | false): CanvasWrite[] {
  const ops: CanvasWrite[] = [];
  for (const id of new Set(ids)) {
    const was = before.get(id), now = after.get(id);
    if (now && !was) ops.push({ op: "set", id, value: now, ifSeq: 0 });
    else if (now && was && now !== was) ops.push({ op: "set", id, ...(now.kind === "table" && was.kind === "table" ? unsized(now, was, room ? room.get(id)?.value : undefined) : { value: now, base: was }) });
    else if (!now && was) {
      const seen = room ? room.get(id) : undefined;
      if (!seen || !matchesShape(was, seen.value)) throw new Error("This shape changed. Review it before deleting it.");
      // One whose last change still waits, for an answer or for the connection, goes as this person last saw it.
      ops.push(seen.pending ? { op: "del", id, seen: true } : { op: "del", id, ifSeq: seen.seq });
    }
  }
  return ops;
}

/** What somebody is told whose change to a shape came just after a teammate's: what the teammate did, and what became of their own. */
export function conflictWords(who: string, e: { mine: unknown; theirs: { value?: unknown } }): string {
  if (e.theirs.value === undefined) return `${who} deleted this shape at the same time, so your change to it was not kept.`;
  return `${who} changed this shape at the same time. ${e.mine === undefined ? "It was not deleted, and their change was kept." : "Their change was kept."}`;
}

/** The words in changes that the portal refused after they had waited for the connection: only what this person wrote, and the board does not say. */
export function refusedTexts(writes: readonly { id: string; value?: unknown; base?: unknown }[], doc: Doc): string[] {
  const said = (v: unknown): string => { const t = (v as { text?: unknown } | null | undefined)?.text; return typeof t === "string" ? t : ""; };
  return writes.flatMap((w) => { const text = said(w.value); return text.trim() && text !== said(w.base) && text !== said(doc.get(w.id as ShapeId)) ? [text] : []; });
}

export type LiveDrag = { ids: ShapeId[]; dx: number; dy: number };

/** A peer's in-flight drag, when its presence carries a well-formed one. */
export function liveDrag(peer: Pick<CollabPeer, "live">): LiveDrag | null {
  const d = (peer.live as { drag?: unknown } | undefined)?.drag as Partial<LiveDrag> | undefined;
  if (!d || !Array.isArray(d.ids) || !d.ids.every(isShapeId) || !Number.isFinite(d.dx) || !Number.isFinite(d.dy)) return null;
  return { ids: d.ids, dx: d.dx!, dy: d.dy! };
}

/**
 * Where a peer's presentation stands, when its presence carries a well-formed one: that person is presenting. A slide
 * of `null` is a show with nothing to show (an empty deck). A build that does not know the field never reads it.
 */
export function livePresent(peer: Pick<CollabPeer, "live">): PresentState | null {
  const p = (peer.live as { present?: unknown } | undefined)?.present as Partial<PresentState> | null | undefined;
  if (!p || typeof p !== "object" || !(p.slide === null || isShapeId(p.slide))) return null;
  if (typeof p.index !== "number" || !Number.isInteger(p.index) || p.index < 0) return null;
  return { slide: p.slide, index: p.index };
}

/** The cell of a table (table.ts) this person is in, by "row.column", and whether they are typing there. */
export interface LiveCell { id: ShapeId; cell: string; typing?: true }
/** A peer's cell, when their presence carries a well-formed one. */
export function liveCell(peer: Pick<CollabPeer, "live">): LiveCell | null {
  const c = (peer.live as { cell?: unknown } | null | undefined)?.cell as Partial<LiveCell> | null | undefined;
  return c && typeof c === "object" && isShapeId(c.id) && typeof c.cell === "string" && c.cell.length <= 32 ? { id: c.id, cell: c.cell, ...(c.typing === true ? { typing: true } : {}) } : null;
}

/**
 * This person's `live`. Presence replaces it whole (`setPresence({ live })`), so everything it carries is sent
 * together: an in-flight drag and a running presentation. Null when there is neither, which withdraws it.
 */
export function liveOf(parts: { ink?: LiveInk | null | undefined; drag?: LiveDrag | null | undefined; cell?: LiveCell | null | undefined; present?: PresentState | null | undefined; say?: { text: string; done: boolean } | null | undefined; laser?: LiveLaser | null | undefined; view?: LiveView | null | undefined; spot?: LiveSpot | null | undefined; cheer?: LiveCheer | null | undefined; timer?: LiveTimer | null | undefined; vote?: LiveVote | null | undefined; ballot?: LiveBallot | null | undefined }): Record<string, unknown> | null {
  const { drag, cell, present, say, laser, view, spot, cheer, timer, vote, ballot, ink } = parts;
  if (!ink && !drag && !cell && !present && !say && !laser && !view && !spot && !cheer && !timer && !vote && !ballot) return null;
  return {
    ...(drag ? { drag } : {}), ...(cell ? { cell } : {}), ...(present ? { present: { slide: present.slide, index: present.index } } : {}),
    // The stroke this person is drawing (ink/live.ts).
    ...(ink ? { ink } : {}),
    // Cursor chat (Labs, cursorSay.ts): the words beside this person's pointer.
    ...(say ? { say: { text: say.text, done: say.done } } : {}),
    // Laser (Labs, laser.ts): the latest points of this person's trail, and the shapes a loop of theirs ringed.
    ...(laser ? { laser } : {}),
    // Follow along (Labs, follow.ts): the middle of this person's view and their zoom, for anyone riding along.
    ...(view ? { view: { cx: view.cx, cy: view.cy, zoom: view.zoom } } : {}),
    // Spotlight (Labs, spotlight.ts): this person asks everyone to follow them, since `s`.
    ...(spot ? { spot: { s: spot.s } } : {}),
    // Quick reactions (Labs, cheer.ts): this person's latest reaction and where it rises from.
    ...(cheer ? { cheer: { r: cheer.r, x: cheer.x, y: cheer.y, s: cheer.s } } : {}),
    // Board timer (Labs, timer.ts): when this person's timer ends, by their clock, and how long it was set for.
    ...(timer ? { timer: { end: timer.end, len: timer.len } } : {}),
    // Dot vote (Labs, vote.ts): the vote this person started, and the shapes they gave their dots to.
    ...(vote ? { vote: { s: vote.s, dots: vote.dots, shown: vote.shown } } : {}),
    ...(ballot ? { ballot: { v: ballot.v, picks: [...ballot.picks] } } : {}),
  };
}

/**
 * Most shapes and connectors a canvas holds. Each is one room entry, and the portal counts arrangement values against
 * the same cap: the `coords` marker every written canvas carries takes one.
 */
export const ROOM_MAX = COLLAB_LIMITS.roomEntries - 1;
/** How full the room is, by its shapes and connectors: a warning from 90 % of what it holds, and nothing new at the cap. */
export function capacity(count: number): { state: "ok" | "near" | "full"; max: number } {
  const max = ROOM_MAX;
  return { state: count >= max ? "full" : count >= Math.floor(max * 0.9) ? "near" : "ok", max };
}
/** What the app says when a change would not fit. One wording, wherever the change came from. */
export const fullMessage = (max: number = ROOM_MAX) => `This board is full: it holds ${max} shapes and connectors. Delete some to add more.`;

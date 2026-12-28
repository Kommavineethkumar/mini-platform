// A real Copy for Passing paper (CONTRACT § 5, "Duplicating what a pane shows"), as Notes answers it (apps/notes/src/duplicate.ts).
// When the person presses Copy to pass this pane to another Room or window, the shell asks for a duplicate (`view.duplicate`): the
// Canvas copies every shape of the board into a new board of its own, a personal room "canvas.copy.<id>" that lives in this device's
// storage and is shared with nobody, and answers `{params: {board}, title}`, so the Copy pane opens the copy, not the same board.
// The copy is written in frame-relative coordinates with its own marker, so a board that still holds some first-Canvas coordinates
// copies right. A team board is only read; nothing is written to it.
//
// Undo of that Copy takes the pane away; only the person's second press then asks to delete the copy (`view.duplicate.discard`).
// The Canvas empties a copy only if it made it here by `view.duplicate` and only while every shape is still exactly as it was copied.
// Nothing here sends anything, and a duplicate never deletes anything.
import type { DiscardAnswer, DuplicateAnswer, DuplicateRequest } from "@mini/sdk";
import { COLLAB_ROOM_NAME } from "@mini/types";
import { isChatBoard } from "./chatBoard";
import { COORDS, readRoom, type CanvasOp, type CanvasRoom } from "./collab";
import { withoutMadeIn } from "./madeIn";
import { buildTree, type Shape, type ShapeId } from "./model";
import { marked } from "./parts";

/** Every copy's room name starts so; nothing else opens as a copy. */
export const COPY_PREFIX = "canvas.copy.";
/** At most this many copies are remembered for a later delete. */
export const MAX_MADE = 20;
const TITLE_MAX = 120;

/** The board named by view params `{board}`: a copy or a chat's own (chatBoard.ts). Null for the shared board (anything else is ignored). */
export function boardOf(params: unknown): string | null {
  const b = params && typeof params === "object" && !Array.isArray(params) ? (params as { board?: unknown }).board : undefined;
  if (isChatBoard(b)) return b;
  return typeof b === "string" && b.startsWith(COPY_PREFIX) && b.length > COPY_PREFIX.length && COLLAB_ROOM_NAME.test(b) ? b : null;
}

/** A fresh copy board name: the prefix and a random id, inside the room name rule. */
export function newBoardName(random: () => string = () => crypto.randomUUID()): string {
  const id = random().toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 64 - COPY_PREFIX.length);
  return `${COPY_PREFIX}${id || Date.now().toString(36)}`;
}

/** JSON with keys sorted, so two equal shapes read the same whatever order their fields were stored in. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

/** What a board holds, as one string: every shape by id. */
export function fingerprint(doc: ReadonlyMap<ShapeId, Shape>): string {
  return [...doc.keys()].sort().map((id) => `${id}=${stable(doc.get(id))}`).join("\n");
}

/** The writes that fill an empty copy with `doc`: the coordinates marker first (every entry is frame-relative), then each shape. */
export function copyOps(doc: ReadonlyMap<ShapeId, Shape>): CanvasOp[] {
  return [{ op: "arr", key: COORDS, value: { relativeAfter: 0 } }, ...[...doc].map(([id, value]): CanvasOp => ({ op: "set", id, value }))];
}

/** "Copy of <board>", inside the contract's title length. */
export function copyTitle(label: string | undefined): string {
  const name = (label ?? "").replace(/\s+/g, " ").trim();
  const t = name ? `Copy of ${name}` : "Copy of the board";
  // A cut in the middle of a character outside the basic plane (an emoji) would leave half of it: drop that half.
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…` : t;
}

export interface DuplicateDeps {
  /** Why the Canvas can't make a copy now (the board is still opening), or null. */
  refusal(): string | null;
  /** The board on screen: its shapes in frame-relative coordinates and its name, or null when none is open. */
  source(): { doc: ReadonlyMap<ShapeId, Shape>; label?: string } | null;
  /** Open a copy board on this device (a personal room). The caller closes it. */
  open(name: string): Promise<CanvasRoom>;
}

/** `deps` is read on each request, so a view can hand its latest state. */
export function makeCanvasDuplicate(depsNow: () => DuplicateDeps, newName: () => string = () => newBoardName()) {
  /** Copies this view made by `view.duplicate`: board name -> what it held when made. */
  const made = new Map<string, string>();
  return {
    made: made as ReadonlyMap<string, string>,
    /** `view.duplicate`: a new board with every shape of this one, or null (nothing open, an empty board, or still opening). */
    async duplicate(_req: DuplicateRequest): Promise<DuplicateAnswer | null> {
      const deps = depsNow();
      if (deps.refusal()) return null;
      const src = deps.source();
      if (!src || src.doc.size === 0) return null;
      // A copy board's frames are not what an app was made from: none carries the made mark (madeIn.ts).
      // The original of a part (parts.ts) stays on its own board: on the copy it is a linked copy.
      const w = { doc: src.doc, tree: buildTree(src.doc) }, all = new Set(src.doc.keys());
      const doc = new Map([...src.doc].map(([id, s]) => [id, marked(w, id, withoutMadeIn(s), all)] as const));
      const expected = fingerprint(doc);
      const board = newName();
      const room = await deps.open(board);
      try {
        // A fresh name holds nothing; anything there is not ours to write over.
        if (room.entries().length || Object.keys(room.arrangement()).length) return null;
        await room.batch(copyOps(doc));
        made.delete(board);
        // Only what we copied is safe to discard. An edit can arrive before the write promise resolves.
        made.set(board, expected);
        while (made.size > MAX_MADE) made.delete(made.keys().next().value as string);
      } finally { room.close(); }
      return { params: { board }, title: copyTitle(src.label) };
    },
    /** `view.duplicate.discard`, on the person's second press: empty the copy, only if this view made it and it is unchanged. */
    async discard(req: DuplicateRequest): Promise<DiscardAnswer> {
      const deps = depsNow();
      const board = boardOf(req.params);
      const was = board ? made.get(board) : undefined;
      if (!board || was === undefined) return { deleted: false, reason: "Canvas did not make that copy here, so it stays." };
      const room = await deps.open(board);
      try {
        const doc = readRoom(room).doc;
        if (doc.size === 0) { made.delete(board); return { deleted: false, reason: "It is no longer there." }; }
        if (fingerprint(doc) !== was) return { deleted: false, reason: "It was changed after it was made, so it stays." };
        await room.batch([
          ...room.entries().map((e): CanvasOp => ({ op: "del", id: e.id })),
          ...Object.keys(room.arrangement()).map((key): CanvasOp => ({ op: "arr", key, value: null })),
        ]);
        made.delete(board);
        return { deleted: true };
      } finally { room.close(); }
    },
  };
}

// Reading a room of the shared board without being seen (Trail, Labs; docs/design/trail.md "Feedback comes home" and "Changes
// drawn on the sketch come home"). When this pane does not have the shared board open, Canvas still answers Builder: it opens
// the room it needs just to read it, with presence off (`presenceMs: 0`) so nobody is shown on the board, waits a moment for it
// to settle, reads, and closes it. It never writes to that room and keeps nothing of it on the device (the one write made through
// such a room, the made mark on a frame, is madeIn.ts's own).
import type { CollabRoom, MiniCollab } from "@mini/sdk";
import { CANVAS_ROOM, readRoom, type CanvasRoom, type Coords } from "./collab";
import { validShape, type Doc, type Shape } from "./model";

/** Wait for a room that is still loading, at most `ms`. */
export function settled<T, A>(room: Pick<CollabRoom<T, A>, "status" | "subscribe">, ms = 1500): Promise<void> {
  if (room.status !== "loading") return Promise.resolve();
  return new Promise((resolve) => {
    let off: () => void = () => {};
    const timer = setTimeout(() => { off(); resolve(); }, ms);
    off = room.subscribe("status", ({ status }) => { if (status !== "loading") { clearTimeout(timer); off(); resolve(); } });
  });
}

/**
 * Open room `name` of the current scope just to read it, with presence off, and close it after. Null when the room is of
 * another scope than `scope` (the one Trail's book was read for) or this person's access to it was removed.
 */
export async function readRoomOnce<T, A, R>(
  collab: MiniCollab, name: string, validate: (id: string, value: unknown) => string | null, scope: string,
  use: (room: CollabRoom<T, A>) => R | Promise<R>,
): Promise<R | null> {
  const room = await collab.room<T, A>(name, { validate, presenceMs: 0 });
  try {
    await settled(room);
    if (room.scope.key !== scope || room.status === "access-removed") return null;
    return await use(room);
  } finally {
    room.close();
  }
}

/** The shared board's shapes and when each was last written, as App.tsx reads them for the board it has open. */
export interface BoardShapes {
  doc: Doc;
  editedAt?: (id: string) => number | undefined;
}

/** The board as App.tsx holds it (`readRoom`), and each shape's last write as the room keeps it, read once. */
export function boardShapes(room: Pick<CanvasRoom, "entries" | "arrangement">): BoardShapes {
  const at = new Map(room.entries().map((e) => [e.id, e.at]));
  return { doc: readRoom(room).doc, editedAt: (id) => at.get(id) };
}

/**
 * The shared board's shapes read without joining it: only from a room that is live, so a board still loading, offline or
 * gone never reads as a board people emptied. Null then.
 */
export function readBoardShapes(collab: MiniCollab, scope: string): Promise<BoardShapes | null> {
  return readRoomOnce<Shape, Coords, BoardShapes | null>(collab, CANVAS_ROOM, validShape, scope, (room) => (room.status === "live" ? boardShapes(room) : null));
}

// A link names a board: the shared one, or a copy kept on this device (duplicate.ts). Before the Canvas leaves the
// board on screen for a copy, it looks whether that copy is here to go to.
import type { MiniCollab } from "@mini/sdk";
import { readRoom, type Coords } from "./collab";
import { boardOf as copyBoardOf } from "./duplicate";
import { validShape, type Shape } from "./model";

/**
 * Is this board one the Canvas can go to? The shared board (null) always is. A copy is when it is named as copies are
 * (duplicate.ts) and holds something: a
 * copy made on another device, or one since emptied or deleted, is not here, and the room a link names is never made
 * by following the link.
 */
export async function boardOnDevice(collab: MiniCollab | null | undefined, board: string | null): Promise<boolean> {
  if (board === null) return true;
  // Only a copy's own room name: a link cannot have the Canvas read another of its rooms as though it were a board.
  if (!collab || copyBoardOf({ board }) !== board) return false;
  try {
    const room = await collab.room<Shape, Coords>(board, { validate: validShape, scope: "personal" });
    try { return readRoom(room).doc.size > 0; } finally { room.close(); }
  } catch { return false; }
}

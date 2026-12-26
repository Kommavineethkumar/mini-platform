// The Agent draws on a chat's board whether or not that board is the one on screen: a Canvas that shows another board opens
// the chat's rooms beside it, draws, and hears of changes made there in another window. One room is open at most once in a
// view (the shell never sends a view its own changes back), so before a chat's board comes on screen its rooms here are let
// go (`release`), and while it is on screen the board on screen does the drawing (useLiveboard.ts).
import type { CollabRoom, MiniCollab } from "@mini/sdk";
import { chatBooks } from "./chatBoard";
import { ROOM_MAX, conversion, readRoom, type CanvasRoom, type Coords } from "./collab";
import { boardEdits } from "./edits";
import { encodeLink } from "./links";
import { validEntry, type LiveEntry } from "./liveboard";
import { validShape, type Shape } from "./model";
import type { LiveboardEngine, LiveboardHost, LiveboardRoom } from "./useLiveboard";

/** At most this many chats' boards are kept open off screen; the one drawn longest ago goes first. */
export const CHATS_OPEN = 4;

interface Open { engine: LiveboardEngine; close(): Promise<void> }
type Make = (books: LiveboardRoom, canvas: CanvasRoom, host: () => LiveboardHost) => LiveboardEngine;

export class ChatBoards {
  private readonly open = new Map<string, Promise<Open>>();

  constructor(private readonly collab: MiniCollab, private readonly host: () => LiveboardHost, private readonly make: Make) {}

  /** The engine that draws on this chat's board, opening its rooms the first time. Null when they cannot be opened. */
  async engine(board: string): Promise<LiveboardEngine | null> {
    const opening = this.open.get(board) ?? this.start(board);
    this.open.delete(board);
    this.open.set(board, opening);
    for (const old of [...this.open.keys()].slice(0, Math.max(0, this.open.size - CHATS_OPEN))) void this.release(old);
    try { return (await opening).engine; }
    catch { if (this.open.get(board) === opening) this.open.delete(board); return null; }
  }

  /** Let go of a chat's board, or of all: resolves once what was being drawn is written and the rooms are closed. */
  async release(board?: string): Promise<void> {
    const names = board === undefined ? [...this.open.keys()] : [board];
    await Promise.all(names.map(async (name) => {
      const opening = this.open.get(name);
      this.open.delete(name);
      try { await (await opening)?.close(); } catch { /* it never opened */ }
    }));
  }

  private async start(board: string): Promise<Open> {
    const canvas: CanvasRoom = await this.collab.room<Shape, Coords>(board, { validate: validShape, scope: "personal" });
    let books: LiveboardRoom | undefined;
    try {
      books = await this.collab.room<LiveEntry, never>(chatBooks(board), { validate: validEntry, presenceMs: 0, notifySetConfirmation: true, scope: "personal" }) as CollabRoom<LiveEntry, never>;
      // As useBoardRoom does on opening: a new board is marked as holding frame-relative coordinates before anything is drawn.
      const ops = conversion(canvas);
      if (ops.length) await canvas.batch(ops);
    } catch (e) { canvas.close(); books?.close(); throw e; }
    const doc = () => readRoom(canvas).doc, room = books;
    const edits = boardEdits(canvas, {
      doc, roomFor: (before, after) => after.size <= before.size || after.size <= ROOM_MAX,
      current: () => canvas.status !== "closed", changed() {}, failed() {}, incomplete() {},
    });
    const engine = this.make(room, canvas, () => {
      const app = this.host();
      return {
        ...app, board: doc, shows: () => board, openingHidden: undefined,
        commitConfirmed: (ops, revision) => (revision ? edits.commitAtRevision(ops, revision) : edits.commitConfirmed(ops)),
        link: (frame) => encodeLink([frame], board, app.place()),
      };
    });
    return { engine, async close() { await engine.settled(); engine.close(); room.close(); canvas.close(); } };
  }
}

// "Copy to another workspace…" (Labs, `labsCarry`; docs/design/workspaces.md, "A board copied to another workspace"). What leaves a board,
// and how it becomes a board of the person's own in the other workspace.
//
// Three steps, each checked again by the next:
//
// 1. Here, on the person's press: `planCopy` takes the shapes and leaves behind whatever belongs to this workspace. It keeps a list of what
//    may go, so a mark a later build adds to a shape stays until someone puts it on that list. useCarry.ts hands the result to the shell.
// 2. In the other workspace, on the person's press in the shell's sheet: the worker (`receiveBoard`) writes the board on the list of own
//    boards (boards.ts) and its shapes beside it, in one write, so there is never a board on the list without its shapes.
// 3. When Canvas first opens that board: `unpackBoard` fills its room and lets the waiting shapes go.
//
// Pure but for the storage and room handed in; it runs in the worker too, so nothing here may touch the DOM.
import { parseSource } from "@mini/sdk";
import { COPY_MAX, fitsCopy, utf8Size, type BoardCopy } from "@mini/types/boardCopy";
import { readShapes, takeShapes, writeShapes, type CopiedShapes } from "./boardClipboard";
import { boardsKey, cleanTitle, isOwnBoard, MAX_BOARDS, readBoards, TITLE_MAX, withBoard, type Boards } from "./boards";
import { coordsOf, type CanvasRoom } from "./collab";
import { copyOps, copyTitle } from "./duplicate";
import { isBox, isConnector, isKnown, type Doc, type Shape, type ShapeId } from "./model";

export const carryLab = (settings: unknown): boolean => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsCarry === true;

// ---------------------------------------------------------------- 1. what goes along

const LINE_KEEPS = ["kind", "parent", "from", "to", "route", "fromHead", "toHead", "stroke", "line", "text", "cable"] as const;
const BOX_KEEPS = ["kind", "parent", "x", "y", "w", "h", "rot", "fill", "stroke", "text", "mind", "skip", "clip"] as const;
/** What a card shows. Left out: what a person changed on it since the agent wrote it (`edited`), and anything this build does not know. */
const CARD_KEEPS = ["id", "as", "title", "kind", "state", "n", "note", "value", "when", "source", "why", "by", "tag", "facts", "object", "blocks", "asks", "answer", "mood", "group", "holds", "art", "color"] as const;

const keep = (o: object, keys: readonly string[]): Record<string, unknown> => {
  const from = o as Record<string, unknown>, out: Record<string, unknown> = {};
  for (const k of keys) if (from[k] !== undefined) out[k] = from[k];
  return out;
};

/** A shape as it may leave its workspace, or null for a kind this build does not know: nothing can be said about what that holds. */
export function leaving(s: Shape): Shape | null {
  if (!isKnown(s)) return null;
  if (isConnector(s)) return keep(s, LINE_KEEPS) as unknown as Shape;
  const out = keep(s, BOX_KEEPS), from = parseSource(s.source);
  // A page is on the web; a note, a chat or a PDF is this workspace's (shapeSource.ts).
  if (from?.kind === "page") out.source = from;
  if (s.card && typeof s.card === "object" && !Array.isArray(s.card)) out.card = keep(s.card, CARD_KEEPS);
  return out as unknown as Shape;
}

const leavingDoc = (doc: Doc): Map<ShapeId, Shape> => new Map([...doc].flatMap(([id, s]) => { const out = leaving(s); return out ? [[id, out] as const] : []; }));

export const NOTHING_TO_COPY = "There is nothing on this board to copy yet.";
export const LINES_ALONE = "Select the shapes a line joins to copy it with them.";
export const TOO_LARGE = "This is too large to copy in one go. Copy a frame or a few shapes at a time.";

/**
 * What to hand the shell for `picked` (the whole board when null), or why it can't be copied. A board of the person's own keeps its name
 * (`board`), the shared one is a copy of its `place`, and a picked frame goes under its own name.
 */
export function planCopy(doc: Doc, picked: readonly ShapeId[] | null, names: { board: string | null; place: string; frame(id: ShapeId): string }): { copy: BoardCopy } | { why: string } {
  const all = leavingDoc(doc), taken = takeShapes(all, picked ?? [...all.keys()]);
  if (!taken) return { why: picked ? LINES_ALONE : NOTHING_TO_COPY };
  const shapes = writeShapes(taken);
  if (taken.doc.size > COPY_MAX.shapes || !fitsCopy(shapes)) return { why: TOO_LARGE };
  // One frame at the top is that frame, whether or not what it holds was picked too.
  const frame = picked && taken.top.length === 1 && taken.doc.get(taken.top[0])?.kind === "frame" ? picked.find((id) => doc.get(id)?.kind === "frame" && !picked.some((p) => p === doc.get(id)?.parent.id)) : undefined;
  const title = cleanTitle(frame ? names.frame(frame) : picked ? `From ${names.board ?? names.place}` : names.board ?? copyTitle(names.place)) || "Board";
  // Counted as they are picked: a line only when there is nothing else, and what a frame holds only for a whole board or that frame.
  const of = picked && !frame ? taken.top : [...taken.doc.keys()], boxes = of.filter((id) => isBox(taken.doc.get(id))).length;
  return { copy: { title, scope: frame ? "frame" : picked ? "selection" : "board", count: boxes || of.length, shapes } };
}

// ---------------------------------------------------------------- 2. onto the list in the other workspace

/** Where a copied board's shapes wait until it is first opened. */
export const waitingKey = (board: string): string => `mini.canvas.waiting.v1:${board}`;

/** The worker's storage: one read, and one write of several keys that lands whole, or not at all when `key` changed meanwhile. */
export interface ReceiveStore {
  get(key: string): Promise<unknown>;
  swap(key: string, was: unknown, entries: Record<string, unknown>): Promise<boolean>;
}
const refuse = (code: "invalid_input" | "conflict", message: string): Error => Object.assign(new Error(message), { code });

/** The title, or the first of "Plan 2", "Plan 3" no board there has. */
export function freeTitle(b: Boards, title: string): string {
  const used = new Set(b.boards.map((x) => x.title));
  if (!used.has(title)) return title;
  for (let n = 2; ; n++) { const t = `${title.slice(0, TITLE_MAX - 1 - String(n).length).trimEnd()} ${n}`; if (!used.has(t)) return t; }
}

/** The shapes of a copy, each checked and cleaned again; null when any one does not read. */
function readCopy(text: string): CopiedShapes | null {
  const got = readShapes(text);
  if (!got) return null;
  const doc = leavingDoc(got.doc);
  return doc.size === got.doc.size ? { doc, top: got.top } : null;
}

/**
 * Put a copy on the list of own boards in the workspace the worker runs in, with its shapes waiting beside it. `board` names the room, so
 * asking twice for the same one (a press repeated after an answer that never came) makes one board. Returns the name it got.
 */
export async function receiveBoard(store: ReceiveStore, workspace: string, input: { board?: unknown; title?: unknown; shapes?: unknown } | null | undefined, now: number): Promise<{ title: string }> {
  const { board, title, shapes } = input ?? {};
  if (!isOwnBoard(board)) throw refuse("invalid_input", "That is not a board Canvas can keep.");
  const name = cleanTitle(typeof title === "string" ? title : "");
  if (!name) throw refuse("invalid_input", "The board needs a name.");
  if (typeof shapes === "string" && utf8Size(shapes) > COPY_MAX.bytes) throw refuse("invalid_input", TOO_LARGE);
  const copy = typeof shapes === "string" ? readCopy(shapes) : null;
  if (!copy) throw refuse("invalid_input", "Part of this board could not be read, so nothing was copied.");
  const key = boardsKey(workspace), waiting = JSON.parse(writeShapes(copy)) as unknown;
  for (let i = 0; i < 4; i++) {
    const was = await store.get(key), b = readBoards(was);
    if (was != null && (was as { v?: unknown }).v !== 1) throw refuse("conflict", "The boards there were kept by a newer Canvas. Update Canvas first.");
    const there = b.boards.find((x) => x.id === board);
    if (there) return { title: there.title };
    if (b.boards.length >= MAX_BOARDS) throw refuse("conflict", `That workspace has ${MAX_BOARDS} boards, as many as Canvas keeps. Delete one there first.`);
    const as = freeTitle(b, name);
    if (await store.swap(key, was, { [key]: withBoard(b, { id: board, title: as, at: now }), [waitingKey(board)]: waiting })) return { title: as };
  }
  throw refuse("conflict", "The boards there kept changing. Try again.");
}

// ---------------------------------------------------------------- 3. opened for the first time

export interface WaitingKv { get(key: string, expectedWorkspace?: string): Promise<unknown>; delete(key: string, expectedWorkspace?: string): Promise<unknown> }

export const UNREADABLE = "Part of this copy could not be read, so nothing was put on the board. Copy it again from the other workspace.";

/**
 * Fill a copied board the first time it is opened. The shapes go in before they stop waiting, and only those the board does not have yet, so
 * a fill that was cut short (a reload, a full disk) is finished by the next one. A word to say when the copy can't be read, else null.
 */
export async function unpackBoard(kv: WaitingKv, workspace: string, board: string, open: (board: string) => Promise<CanvasRoom>): Promise<string | null> {
  if (!isOwnBoard(board)) return null;
  const key = waitingKey(board), raw = await kv.get(key, workspace);
  if (raw === undefined || raw === null) return null;
  const copy = readCopy(JSON.stringify(raw));
  if (copy) {
    const room = await open(board);
    try {
      const have = new Set(room.entries().map((e) => e.id)), marked = coordsOf(room.arrangement()) !== null;
      const ops = copyOps(copy.doc).filter((op) => (op.op === "arr" ? !marked : !have.has(op.id)));
      if (ops.length) await room.batch(ops);
    } finally { room.close(); }
  }
  await kv.delete(key, workspace);
  return copy ? null : UNREADABLE;
}

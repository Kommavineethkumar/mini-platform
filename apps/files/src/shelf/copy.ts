// Putting a file's bytes into a shared room, getting them back, and clearing them away. The room is handed in, so this runs in
// tests with a plain object. Order is everything here: bytes first, the list last; and on the way out the list first, bytes last.
import { checkPiece, joinPieces, pieceId, splitPieces, type Row, type Whole } from "./shelf";

/** The part of `mini.collab.room` used here. */
export interface CopyRoom {
  readonly status: string;
  readonly readOnly: boolean;
  readonly scope: { key: string };
  entries(): Row[];
  get(id: string): Row | undefined;
  batch(ops: ({ op: "set"; id: string; value: unknown } | { op: "del"; id: string; ifSeq?: number })[], options?: { onApplied?: (index: number, seq: number) => void }): Promise<void>;
  subscribe(type: "change" | "status", cb: () => void): () => void;
  close(): void;
}
export type OpenRoom = (name: string, check: (id: string, value: unknown) => string | null) => Promise<CopyRoom>;

/** A reason in plain words, meant for the person as it is. */
export class ShelfProblem extends Error {}
export const OFFLINE = "You are offline, so nothing changed. Try again when you are back online.";
const LEFT = "The workspace changed, so this stopped.";

/** 8 pieces of 30,000 characters: about a quarter of a megabyte in one request. */
const AT_ONCE = 8;
const WAIT_MS = 20_000;

/** Wait until `ready` says so, looking again each time the room changes. */
export function settle(room: Pick<CopyRoom, "status" | "subscribe">, ready: () => boolean, ms: number, signal?: AbortSignal): Promise<boolean> {
  if (ready()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (value: boolean) => { clearTimeout(timer); offs.forEach((off) => { off(); }); signal?.removeEventListener("abort", stop); resolve(value); };
    const look = () => { if (ready()) done(true); else if (room.status === "closed" || room.status === "access-removed") done(false); };
    const stop = () => done(false);
    const timer = setTimeout(stop, ms);
    const offs = [room.subscribe("change", look), room.subscribe("status", look)];
    signal?.addEventListener("abort", stop);
    if (signal?.aborted) stop();
  });
}

export async function withRoom<T>(open: OpenRoom, name: string, scopeKey: string, work: (room: CopyRoom) => Promise<T>, check: Parameters<OpenRoom>[1] = checkPiece): Promise<T> {
  const room = await open(name, check);
  try {
    if (room.scope.key !== scopeKey) throw new ShelfProblem(LEFT);
    return await work(room);
  } finally { room.close(); }
}

/** Write every piece and make sure Mini has each one. A piece that only waits on this device does not count. */
export function sendCopy(open: OpenRoom, name: string, scopeKey: string, bytes: Uint8Array, { signal, onPart }: { signal?: AbortSignal; onPart?: (done: number, of: number) => void } = {}): Promise<void> {
  return withRoom(open, name, scopeKey, async (room) => {
    if (!await settle(room, () => room.status === "live", 5000, signal)) throw new ShelfProblem(signal?.aborted ? LEFT : OFFLINE);
    if (room.readOnly) throw new ShelfProblem("You can look here, but not share files.");
    const pieces = splitPieces(bytes);
    for (let from = 0; from < pieces.length; from += AT_ONCE) {
      const part = pieces.slice(from, from + AT_ONCE), stored = new Set<number>();
      await room.batch(part.map((d, i) => ({ op: "set" as const, id: pieceId(from + i), value: { d } })), { onApplied: (index) => stored.add(index) });
      if (signal?.aborted) throw new ShelfProblem(LEFT);
      if (stored.size !== part.length) throw new ShelfProblem(OFFLINE);
      onPart?.(from + part.length, pieces.length);
    }
  });
}

/** Read a copy and check it is byte for byte what the sharer sent. */
export function fetchCopy(open: OpenRoom, name: string, scopeKey: string, file: Whole, signal?: AbortSignal, wait = WAIT_MS): Promise<Uint8Array<ArrayBuffer>> {
  return withRoom(open, name, scopeKey, async (room) => {
    const all = () => { for (let i = 0; i < file.pieces; i++) if (!room.get(pieceId(i))) return false; return true; };
    // Offline there is nothing to wait for: say so at once instead of after the whole wait.
    await settle(room, () => all() || room.status === "offline", wait, signal);
    if (signal?.aborted) throw new ShelfProblem(LEFT);
    const out = await joinPieces(file, (id) => room.get(id)?.value);
    if (out === "waiting") throw new ShelfProblem(room.status === "live" ? "Part of this copy is missing. Ask for it to be shared again." : "You are offline. This copy can be opened when you are back online.");
    if (out === "broken") throw new ShelfProblem("This copy doesn't match what was shared, so Files won't open it. Ask for it to be shared again.");
    return out;
  });
}

/** Take every entry out of a room, whatever it holds. True once Mini confirmed it, or when there was nothing in it. */
export async function clearRoom(open: OpenRoom, name: string, scopeKey: string): Promise<boolean> {
  return withRoom((room) => open(room, () => null), name, scopeKey, async (room) => {
    if (!await settle(room, () => room.status === "live", 5000) || room.readOnly) return false;
    const ids = room.entries().map((e) => e.id);
    for (let from = 0; from < ids.length; from += 40) {
      const part = ids.slice(from, from + 40), stored = new Set<number>();
      await room.batch(part.map((id) => ({ op: "del" as const, id })), { onApplied: (index) => stored.add(index) });
      if (stored.size !== part.length) return false;
    }
    return true;
  });
}

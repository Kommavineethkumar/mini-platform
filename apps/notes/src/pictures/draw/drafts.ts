// A drawing that is being made is kept on this device as it is drawn, so closing the window, or Mini, loses none of it. Each
// time the page is opened it has a name of its own: two windows never write over each other. It goes once the drawing is in its note.
import { mini } from "@mini/sdk";

const HEAD = "drawing:", PART = "drawing-part:";
/** The most one value holds is 1 MB; a full page goes into several. */
const PIECE = 400_000;
const NO_NOTE = "-";

export interface Draft {
  /** The picture in the note that this changes, or null for a new one. */
  picture: string | null;
  label: string;
  /** `packed` of the drawing (model.ts). */
  drawing: string;
  /** When it was last drawn on. */
  at: number;
}
interface Head { v: 1; picture: string | null; label: string; at: number; pieces: number }

const headKey = (noteId: string | null, id: string) => `${HEAD}${noteId ?? NO_NOTE}:${id}`;
const pieceKeys = (id: string, n: number) => Array.from({ length: n }, (_, i) => `${PART}${id}:${i}`);
const isHead = (v: unknown): v is Head => { const h = v as Partial<Head> | null; return h?.v === 1 && typeof h.pieces === "number" && typeof h.label === "string" && typeof h.at === "number" && (h.picture === null || typeof h.picture === "string"); };

/** The drawings that were not finished in this note, by name, oldest first. One begun in a note that was never written is offered in any. */
export async function unfinished(noteId: string | null, workspace: string | undefined): Promise<string[]> {
  const of = async (id: string) => (await mini.kv.list(`${HEAD}${id}:`, workspace)).sort();
  return [...(await of(NO_NOTE)), ...(noteId ? await of(noteId) : [])];
}
const readMany = async (keys: string[], workspace: string | undefined): Promise<Record<string, unknown>> => (mini.kv.getMany ? mini.kv.getMany<unknown>(keys, workspace)
  : Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await mini.kv.get<unknown>(k, workspace)] as const))));
/** The one kept as `key`. Null: it was finished or removed elsewhere. "unreadable": it is there, and stays there. */
export async function readDraft(key: string, workspace: string | undefined): Promise<Draft | null | "unreadable"> {
  const head = await mini.kv.get<unknown>(key, workspace);
  if (head === null || head === undefined) return null;
  if (!isHead(head)) return "unreadable";
  const keys = pieceKeys(key.slice(key.lastIndexOf(":") + 1), head.pieces), parts = await readMany(keys, workspace);
  const text = keys.map((k) => parts[k]);
  if (!text.every((t) => typeof t === "string")) return "unreadable";
  return { picture: head.picture, label: head.label, at: head.at, drawing: text.join("") };
}
export async function removeDraft(key: string, workspace: string | undefined): Promise<void> {
  const head = await mini.kv.get<unknown>(key, workspace);
  await mini.kv.delete(key, workspace);
  if (isHead(head)) for (const k of pieceKeys(key.slice(key.lastIndexOf(":") + 1), head.pieces)) await mini.kv.delete(k, workspace);
}
/** Once more what `removeDraft` took. */
export async function putBack(key: string, d: Draft, workspace: string | undefined): Promise<void> { await write(key, d, workspace); }

async function write(key: string, d: Draft, workspace: string | undefined): Promise<number> {
  const id = key.slice(key.lastIndexOf(":") + 1), pieces = Math.max(1, Math.ceil(d.drawing.length / PIECE));
  const head: Head = { v: 1, picture: d.picture, label: d.label, at: d.at, pieces };
  // The head goes last where they cannot all go at once: it says that the rest is there.
  const entries: [string, unknown][] = [...pieceKeys(id, pieces).map((k, i): [string, unknown] => [k, d.drawing.slice(i * PIECE, (i + 1) * PIECE)]), [key, head]];
  if (mini.kv.setMany && d.drawing.length < 2 * PIECE) await mini.kv.setMany(Object.fromEntries(entries), workspace);
  else for (const [k, v] of entries) await mini.kv.set(k, v, workspace);
  return pieces;
}

/** Keeps one drawing while it is made. Writes go one after the other, and only the newest that waits is written. */
export function draftKeeper(id: string, workspace: string | undefined, onState: (kept: boolean) => void) {
  let key: string | null = null, pieces = 0, waiting: { noteId: string | null; draft: Draft | null } | null = null, busy: Promise<void> | null = null, over = false;
  const run = async () => {
    while (waiting) {
      const { noteId, draft } = waiting, next = headKey(noteId, id);
      waiting = null;
      try {
        const was = key, before = pieces;
        if (draft) { pieces = await write(next, draft, workspace); key = next; } else { key = null; pieces = 0; }
        // It moved to the note that now has a name, became shorter, or was emptied.
        if (was && was !== key) await mini.kv.delete(was, workspace);
        for (const k of pieceKeys(id, before).slice(pieces)) await mini.kv.delete(k, workspace);
        onState(true);
      } catch { onState(false); }
    }
    busy = null;
  };
  const put = (noteId: string | null, draft: Draft | null): Promise<void> => {
    waiting = { noteId, draft };
    busy ??= run();
    return busy;
  };
  return {
    save: (noteId: string | null, draft: Draft | null): Promise<void> => (over ? Promise.resolve() : put(noteId, draft)),
    /** The drawing is in its note: nothing is to be kept any more. */
    done: (): Promise<void> => { over = true; return put(null, null); },
  };
}

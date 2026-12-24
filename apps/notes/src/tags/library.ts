// Every note's tags, read straight from Notes' own storage on this device (the notes list holds only the newest 200). The keys come
// first, then the notes some at a time; what is kept of each is its tags and its title, never its text. Reads nothing it need not.
import { KEY_PREFIX, isTrashed, type Note } from "../core";
import { entryOf, type Entry } from "./model";

/** The part of `mini.kv` this needs; every read is refused by the host once the workspace has changed. */
export interface NotesKv {
  list: (prefix: string, workspace?: string) => Promise<string[]>;
  getMany?: <T>(keys: string[], workspace?: string) => Promise<Record<string, T>>;
  get: <T>(key: string, workspace?: string) => Promise<T | undefined>;
}

const BATCH = 60;
const AT_ONCE = 3;
const isNote = (v: unknown): v is Note => !!v && typeof (v as Note).id === "string" && typeof (v as Note).text === "string";

/** The stored notes with these ids, the ones that are gone or in Trash left out. `onRead` hears of each part as it comes. */
export async function readNotes(kv: NotesKv, ids: readonly string[], workspace: string | undefined, onRead?: (notes: Note[], asked: number) => void, stop: () => boolean = () => false): Promise<Note[]> {
  const parts: string[][] = [];
  for (let i = 0; i < ids.length; i += BATCH) parts.push(ids.slice(i, i + BATCH));
  const out: Note[][] = parts.map(() => []);
  let next = 0;
  const run = async () => {
    while (next < parts.length && !stop()) {
      const at = next++, part = parts[at] ?? [], keys = part.map((id) => KEY_PREFIX + id);
      const values = kv.getMany ? Object.values(await kv.getMany<unknown>(keys, workspace)) : await Promise.all(keys.map((k) => kv.get<unknown>(k, workspace)));
      const live = values.filter(isNote).filter((n) => !isTrashed(n));
      out[at] = live;
      onRead?.(live, part.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, parts.length) }, run));
  return out.flat();
}

/** The whole library, note by note; `onPart` hears how far it is. The texts are let go as they are read. */
export async function readLibrary(kv: NotesKv, workspace: string | undefined, onPart?: (done: number, total: number) => void, stop: () => boolean = () => false): Promise<Map<string, Entry>> {
  const ids = (await kv.list(KEY_PREFIX, workspace)).map((k) => k.slice(KEY_PREFIX.length));
  const all = new Map<string, Entry>();
  let done = 0;
  onPart?.(0, ids.length);
  for (let i = 0; i < ids.length && !stop(); i += BATCH * AT_ONCE) {
    await readNotes(kv, ids.slice(i, i + BATCH * AT_ONCE), workspace, (notes, asked) => {
      for (const n of notes) all.set(n.id, entryOf(n));
      done += asked;
    }, stop);
    onPart?.(done, ids.length);
  }
  return all;
}

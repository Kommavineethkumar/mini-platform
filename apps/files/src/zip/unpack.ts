// Look inside a zip (Labs): writing what it holds. Nothing is ever replaced: a taken name gets a number. A file appears under its name
// only once its size and checksum were right, so a stop or a damaged zip leaves no half files. Pure but for its steps.
import { nextFreeName } from "../core";
import type { Done, Failed } from "../pick/job";
import { joinPath, parentPath, pathSafety } from "../policy";
import { contents, readAhead, ZIP_LIMITS, type Source, type Zip } from "./format";
import { innerPath } from "./here";
import { keyOf, type Item, type Layout } from "./paths";

/** What one write carries: under the host's 10 MB. */
export const WRITE_PIECE = 8 * 1024 * 1024;

/** Small files are written a few at a time: most of the time goes into waiting for each one. */
const AT_ONCE = 4;

export interface WriteSteps {
  /** The names in a folder as it is now, hidden ones too. */
  names(folder: string): Promise<string[]>;
  /** Makes one folder. False when something has the name. */
  folder(path: string): Promise<boolean>;
  /** Fails, and writes nothing, when the name is taken. */
  create(path: string, bytes: Uint8Array): Promise<void>;
  append(path: string, bytes: Uint8Array): Promise<void>;
  /** Fails when the new name is taken. */
  rename(from: string, to: string): Promise<void>;
  /** Only ever a file this job was still writing, or an empty folder it made. */
  drop(path: string): Promise<void>;
  words(error: unknown): string;
}

export type Goal =
  /** A new folder called `name` (or the next free one) in `beside`. */
  | { kind: "folder"; beside: string; name: string }
  /** One file, beside the zip. */
  | { kind: "file"; beside: string }
  /** What the folder `base` does not have yet. */
  | { kind: "add"; base: string };

export interface Unpacked { done: Done[]; failed: Failed[]; stopped: boolean; files: number; programs: number; /** Where it all is: the folder, or the one file. */ at?: string; numbered: number }
export interface UnpackWatch { go(): boolean; progress(finished: number, share: number): void }

const leafOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** A name nobody would choose, and hidden, for a file that is not whole yet. */
const making = () => `.mini-making-${Math.random().toString(36).slice(2, 10)}`;

/** Writes pieces as they come, in as few calls as fit. `finish` gives the file its name; until then it has none of its own. */
export function fileWriter(folder: string, steps: WriteSteps) {
  let held: Uint8Array[] = [], bytes = 0, temp = "", total = 0;
  const joined = () => { const out = new Uint8Array(bytes); let at = 0; for (const piece of held) { out.set(piece, at); at += piece.length; } held = []; bytes = 0; return out; };
  const flush = async () => {
    const data = joined();
    if (temp) await steps.append(temp, data);
    else { const path = joinPath(folder, making()); await steps.create(path, data); temp = path; }
  };
  return {
    get size() { return total; },
    async write(piece: Uint8Array) {
      for (let at = 0; at < piece.length;) {
        if (bytes >= WRITE_PIECE) await flush();
        const part = piece.subarray(at, at + WRITE_PIECE - bytes);
        held.push(part); bytes += part.length; total += part.length; at += part.length;
      }
    },
    /** `free` answers a name nothing has now, and is asked again when something took it in between. */
    async finish(free: () => Promise<string>): Promise<string> {
      if (temp && bytes) await flush();
      const data = temp ? undefined : joined();
      for (let attempt = 0; ; attempt++) {
        const path = joinPath(folder, await free());
        try { if (data) await steps.create(path, data); else await steps.rename(temp, path); temp = ""; return path; }
        catch (error) {
          const names = await steps.names(folder).catch(() => [] as string[]);
          if (attempt >= 3 || !names.some((name) => keyOf(name) === keyOf(leafOf(path)))) throw error;
        }
      }
    },
    async drop() { const left = temp; temp = ""; held = []; bytes = 0; if (left) await steps.drop(left).catch(() => {}); },
  };
}

/** Unpack `items`. One that cannot be is told with its reason, and the rest go on. */
export async function unpack(src: Source, zip: Zip, layout: Layout, items: readonly Item[], goal: Goal, whole: boolean, steps: WriteSteps, watch: UnpackWatch): Promise<Unpacked> {
  const out: Unpacked = { done: [], failed: [], stopped: false, files: 0, programs: 0, numbered: 0 };
  const total = items.reduce((sum, item) => sum + item.entry.size, 0);
  if (total > ZIP_LIMITS.total) throw new Error("This comes to more than 2 GB, the most Files unpacks at once. Tick some of the files instead.");
  let base = goal.kind === "add" ? goal.base : goal.beside, own = false;
  if (goal.kind === "folder") {
    for (let attempt = 0; ; attempt++) {
      base = joinPath(goal.beside, nextFreeName(goal.name, await steps.names(goal.beside), "dir"));
      if (pathSafety(base).blocked) throw new Error(pathSafety(base).reason);
      if (await steps.folder(base)) break;
      if (attempt >= 3) throw new Error("Files could not make the folder. Something else has its name.");
    }
    own = true;
    out.at = base;
    out.done.push({ from: base, to: base });
  } else if (goal.kind === "add") out.at = base;

  /** What each folder holds, read once and kept up as this job adds to it. */
  const held = new Map<string, Promise<Map<string, string>>>();
  const namesIn = (folder: string) => {
    let names = held.get(folder);
    if (!names) { names = steps.names(folder).then((all) => new Map(all.map((name) => [keyOf(name), name]))); held.set(folder, names); }
    return names;
  };
  const mine = new Set<string>(), folders = new Map<string, Promise<string>>();
  if (own) { held.set(base, Promise.resolve(new Map())); mine.add(base); }
  /** The folder `path` under the base as the disk spells it, made when it is missing. */
  const folderOf = (path: string): Promise<string> => {
    if (!path) return Promise.resolve(base);
    const known = folders.get(path);
    if (known) return known;
    const made = (async () => {
      const inside = await folderOf(parentPath(path)), leaf = leafOf(path), names = await namesIn(inside), there = names.get(keyOf(leaf)), at = joinPath(inside, there ?? leaf);
      if (there !== undefined) return at;
      if (pathSafety(at).blocked) throw new Error(pathSafety(at).reason);
      if (await steps.folder(at)) {
        names.set(keyOf(leaf), leaf); held.set(at, Promise.resolve(new Map())); mine.add(at);
        // Undo takes the outermost new folder; what is in it goes along.
        if (!mine.has(inside)) out.done.push({ from: at, to: at });
      }
      return at;
    })();
    folders.set(path, made);
    return made;
  };

  const inner = (path: string) => goal.kind === "file" ? leafOf(path) : innerPath(path, layout.top);
  const packed = readAhead(src), sharing = new Map<Item, number>();
  let before = 0, next = 0, finished = 0;
  // In the order they lie in the zip, so it is read once from front to back.
  const order = [...items].sort((a, b) => a.entry.offset - b.entry.offset);
  const said = () => { let part = 0; for (const count of sharing.values()) part += count; watch.progress(finished, total ? (before + part) / total : finished / order.length); };
  const one = async (item: Item) => {
    const path = inner(item.path), leaf = leafOf(path);
    let writer: ReturnType<typeof fileWriter> | undefined;
    try {
      const folder = await folderOf(parentPath(path)), safe = pathSafety(joinPath(folder, leaf));
      if (safe.blocked) throw new Error(safe.reason);
      writer = fileWriter(folder, steps);
      for await (const piece of contents(packed, zip, item.entry)) {
        if (!watch.go()) { out.stopped = true; await writer.drop(); return; }
        await writer.write(piece);
        if (item.entry.size > WRITE_PIECE) { sharing.set(item, writer.size); said(); }
      }
      const names = await namesIn(folder);
      let again = false;
      const at = await writer.finish(async () => {
        // Something took the name since the folder was read: read it again.
        if (again) for (const name of await steps.names(folder)) names.set(keyOf(name), name);
        again = true;
        const name = nextFreeName(leaf, names.values());
        // Held at once, so no other file of this job takes it while this one is written.
        names.set(keyOf(name), name);
        return name;
      });
      if (keyOf(leafOf(at)) !== keyOf(leaf)) out.numbered++;
      if (!mine.has(folder)) out.done.push({ from: at, to: at });
      if (goal.kind === "file") out.at = at;
      out.files++;
      if (item.program) out.programs++;
    } catch (error) {
      await writer?.drop();
      out.failed.push({ path, why: steps.words(error) });
    } finally { sharing.delete(item); before += item.entry.size; finished++; }
  };
  said();
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, order.length) }, async () => {
    for (let item = order[next++]; item && !out.stopped; item = order[next++]) {
      if (!watch.go()) { out.stopped = true; break; }
      await one(item);
      said();
    }
  }));
  if (own && items.length && !out.files) {
    // Nothing came out: the folder made for it goes again. One that holds something is never taken away.
    for (const path of [...mine].sort((a, b) => b.length - a.length)) await steps.drop(path).catch(() => {});
    out.done = [];
    out.at = undefined;
  } else if (whole && !out.stopped) for (const path of layout.empty) {
    const empty = innerPath(path, layout.top);
    if (empty) await folderOf(empty).catch(() => {});
  }
  watch.progress(items.length, 1);
  return out;
}

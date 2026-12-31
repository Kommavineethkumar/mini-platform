// Add files and folders from this computer: each file is copied into a folder of the workspace, one at a time, and never replaces
// anything. A folder comes with all that is in it, in a new folder of its name. Pure but for the steps it is handed.
import { nextFreeName, TRASH_DIR } from "../core";
import { joinPath, parentPath, requireLeafName } from "../policy";

/** What Mini writes in one go (host.fs). */
export const MAX_ADD_BYTES = 10 * 1024 * 1024;
/** More than this in one go is more likely a slip than a wish. */
export const MAX_ADD_FILES = 1000;
const DEEPEST = 32;
/** What a computer keeps in its folders for itself. */
const CLUTTER = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

/** A file a person chose or dropped (the browser's `File`), or a folder among what was dropped, with what is in it when it can be read. */
export interface Incoming { name: string; size: number; folder?: boolean; bytes: () => Promise<ArrayBuffer>; inside?: () => Promise<Incoming[]> }
/** `files`: it is a folder, and this many files came with it. */
export interface Added { path: string; name: string; files?: number }
export interface NotAdded { name: string; why: string }
/** `stopped`: `go` said no before the end. `every` is each new file, in new folders too. */
export interface AddResult { added: Added[]; failed: NotAdded[]; every: string[]; stopped?: true }

export interface AddSteps {
  /** The names in the folder as it is now, hidden ones too. */
  names(folder: string): Promise<string[]>;
  /** Fails, and writes nothing, when the name is taken. */
  create(path: string, base64: string): Promise<void>;
  /** Makes a folder, under the next free name when this one is taken, and answers where it is. */
  folder?(path: string): Promise<string>;
  words(error: unknown): string;
}

/** A folder with all that is in it, from what the browser answers for a chosen one: each file with its path in it, "Trip/Day 1/a.txt". Empty folders are not told of. */
export function folderOf(files: readonly { at: string; file: Incoming }[]): Incoming[] {
  const top: Incoming[] = [], inside = new Map<string, Incoming[]>([["", top]]);
  for (const { at, file } of files) {
    const parts = at.split("/").filter(Boolean).slice(0, -1);
    let here = top;
    parts.forEach((name, i) => {
      const key = parts.slice(0, i + 1).join("/");
      let mine = inside.get(key);
      if (!mine) {
        const held: Incoming[] = mine = [];
        inside.set(key, held);
        here.push({ name, size: 0, folder: true, bytes: async () => new ArrayBuffer(0), inside: async () => held });
      }
      here = mine;
    });
    here.push(file);
  }
  return top;
}

export function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** What came, with all that is in its folders looked up. `rel` is a file's place among it all, by which it is told of. */
interface Branch { file: Incoming; rel: string; inside: Branch[]; why?: string }

/** Copy each one into `folder`. One that cannot be added is told with its reason, and the rest go on. `go` is asked before each. */
export async function addFiles(files: readonly Incoming[], folder: string, steps: AddSteps, go: () => boolean, progress: (done: number, of: number) => void): Promise<AddResult> {
  const result: AddResult = { added: [], failed: [], every: [] };
  let count = 0, done = 0;
  const fail = (rel: string, error: unknown) => {
    // Some reasons start with the name, which stands before the reason here already.
    const why = steps.words(error), named = `${leaf(rel).trim()}: `;
    result.failed.push({ name: rel, why: why.startsWith(named) ? why.slice(named.length) : why });
  };
  const usable = (file: Incoming, at: string): string => {
    const name = requireLeafName(file.name);
    if (!at && name.toLowerCase() === TRASH_DIR) throw new Error("Files keeps its Trash under this name.");
    if (file.folder && name.toLowerCase() === ".git") throw new Error("This is where Git keeps its history, which Files leaves alone.");
    return name;
  };
  // Everything is looked up first, so what is far too much is refused before anything is written.
  const look = async (file: Incoming, rel: string, depth: number): Promise<Branch> => {
    const branch: Branch = { file, rel, inside: [] };
    if (!file.folder) { count++; return branch; }
    try {
      usable(file, folder || depth ? "x" : "");
      if (!file.inside || !steps.folder) throw new Error("It is a folder. Bring it with “Add a folder…” in the More menu instead.");
      if (depth >= DEEPEST) throw new Error("It has too many folders in folders.");
      // A view may read a folder that was chosen for it; Chromium lets it read none that was dropped.
      const inside = await file.inside().catch(() => { throw new Error("It is a folder. Bring it with “Add a folder…” in the More menu instead."); });
      for (const child of inside) {
        if (!go() || count > MAX_ADD_FILES) break;
        if (!CLUTTER.has(child.name.toLowerCase())) branch.inside.push(await look(child, `${rel}/${child.name}`, depth + 1));
      }
    } catch (error) { branch.why = steps.words(error); }
    return branch;
  };
  const all: Branch[] = [];
  for (const file of files) { if (!go() || count > MAX_ADD_FILES) break; all.push(await look(file, file.name, 0)); }
  if (count > MAX_ADD_FILES) throw new Error(`That is more than ${MAX_ADD_FILES.toLocaleString("en-US")} files, the most Files can add at a time. Nothing was added.`);

  // The names in a folder, looked up once and again when one turns out to be taken.
  const known = new Map<string, string[]>();
  const names = async (at: string, again = false) => { const had = known.get(at); if (had && !again) return had; const now = [...await steps.names(at)]; known.set(at, now); return now; };
  const addOne = async (file: Incoming, at: string): Promise<Added | undefined> => {
    const name = usable(file, at);
    if (file.size > MAX_ADD_BYTES) throw new Error("It is larger than 10 MB.");
    let bytes: ArrayBuffer;
    try { bytes = await file.bytes(); } catch { throw new Error("It could not be read."); }
    if (!go()) return undefined;
    const content = toBase64(bytes);
    for (let attempt = 0; ; attempt++) {
      const free = nextFreeName(name, await names(at, attempt > 0)), path = joinPath(at, free);
      if (!go()) return undefined;
      try { await steps.create(path, content); (await names(at)).push(free); return { path, name }; }
      catch (error) {
        // Something took the name first: nothing was written, so the next free one is tried.
        const taken = (await names(at, true)).some((n) => n.toLowerCase() === free.toLowerCase());
        if (!taken || attempt >= 3) throw error;
      }
    }
  };
  /** The files that came into `at`, and how many. */
  const fill = async (branches: readonly Branch[], at: string, top: boolean): Promise<number> => {
    let came = 0;
    for (const branch of branches) {
      if (!go()) { result.stopped = true; break; }
      if (branch.why !== undefined) { fail(branch.rel, new Error(branch.why)); continue; }
      try {
        if (branch.file.folder && steps.folder) {
          const path = await steps.folder(joinPath(at, usable(branch.file, at))), mine: Added = { path, name: branch.file.name, files: 0 };
          // Told of as soon as it is there, so a stop halfway leaves nothing that Undo does not know.
          if (top) result.added.push(mine);
          known.set(path, []);
          mine.files = await fill(branch.inside, path, false);
          came += mine.files;
          continue;
        }
        progress(done, count);
        const added = await addOne(branch.file, at);
        if (!added) { result.stopped = true; break; }
        if (top) result.added.push(added);
        result.every.push(added.path);
        came++;
      } catch (error) { fail(branch.rel, error); }
      done++;
    }
    return came;
  };
  await fill(all, folder, true);
  progress(result.stopped ? done : count, count);
  return result;
}

export const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** "Added photo.png", "Added 3 files to Plans", "Added Trip with 12 files". Empty when nothing was. */
export function addedWords(added: readonly Added[]): string {
  const [first] = added;
  if (!first) return "";
  const folder = parentPath(first.path), where = folder ? ` to ${folder}` : "";
  if (added.length > 1) return `Added ${added.length} ${added.some((a) => a.files !== undefined) ? "items" : "files"}${where}`;
  const now = leaf(first.path), held = first.files === undefined || !first.files ? "" : first.files === 1 ? " with 1 file" : ` with ${first.files.toLocaleString("en-US")} files`;
  return `Added ${first.files === 0 ? "the empty folder " : ""}${now}${held}${where}${now === first.name.trim() ? "" : `, because ${first.name.trim()} is in use`}`;
}

/** Which ones were left out and why, the first three by name. */
export function notAddedWords(failed: readonly NotAdded[]): string {
  if (!failed.length) return "";
  const [first] = failed;
  if (failed.length === 1 && first) return `${first.name} was not added. ${first.why}`;
  const named = failed.slice(0, 3).map((f) => `${f.name}: ${f.why}`).join(" "), more = failed.length - 3;
  return `${failed.length.toLocaleString("en-US")} files were not added. ${named}${more > 0 ? ` And ${more} more.` : ""}`;
}

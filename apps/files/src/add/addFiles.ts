// Add files from this computer: each is copied into a folder of the workspace, one at a time, and never replaces anything.
// Pure but for the steps it is handed.
import { nextFreeName, TRASH_DIR } from "../core";
import { joinPath, parentPath, requireLeafName } from "../policy";

/** What Mini writes in one go (host.fs). */
export const MAX_ADD_BYTES = 10 * 1024 * 1024;
/** More than this in one go is more likely a slip than a wish. */
export const MAX_ADD_FILES = 100;

/** A file a person chose or dropped (the browser's `File`), or a folder among what was dropped. */
export interface Incoming { name: string; size: number; folder?: boolean; bytes: () => Promise<ArrayBuffer> }
export interface Added { path: string; name: string }
export interface NotAdded { name: string; why: string }
export interface AddResult { added: Added[]; failed: NotAdded[] }

export interface AddSteps {
  /** The names in the folder as it is now, hidden ones too. */
  names(folder: string): Promise<string[]>;
  /** Fails, and writes nothing, when the name is taken. */
  create(path: string, base64: string): Promise<void>;
  words(error: unknown): string;
}

export function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Copy each one into `folder`. One that cannot be added is told with its reason, and the rest go on. `go` is asked before each. */
export async function addFiles(files: readonly Incoming[], folder: string, steps: AddSteps, go: () => boolean, progress: (done: number) => void): Promise<AddResult> {
  const result: AddResult = { added: [], failed: [] };
  for (const [index, file] of files.entries()) {
    if (!go()) break;
    progress(index);
    try {
      if (file.folder) throw new Error("It is a folder. Add the files in it instead.");
      const name = requireLeafName(file.name);
      if (!folder && name.toLowerCase() === TRASH_DIR) throw new Error("Files keeps its Trash under this name.");
      if (file.size > MAX_ADD_BYTES) throw new Error("It is larger than 10 MB.");
      let bytes: ArrayBuffer;
      try { bytes = await file.bytes(); } catch { throw new Error("It could not be read."); }
      if (!go()) break;
      const content = toBase64(bytes);
      for (let attempt = 0; ; attempt++) {
        const path = joinPath(folder, nextFreeName(name, await steps.names(folder)));
        if (!go()) return result;
        try { await steps.create(path, content); result.added.push({ path, name }); break; }
        catch (error) {
          // Something took the name first: nothing was written, so the next free one is tried.
          const taken = (await steps.names(folder)).some((n) => joinPath(folder, n).toLowerCase() === path.toLowerCase());
          if (!taken || attempt >= 3) throw error;
        }
      }
    } catch (error) { 
      // Some reasons start with the name, which stands before the reason here already.
      const why = steps.words(error), named = `${file.name.trim()}: `;
      result.failed.push({ name: file.name, why: why.startsWith(named) ? why.slice(named.length) : why });
    }
  }
  progress(files.length);
  return result;
}

export const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** "Added photo.png", "Added 3 files to Plans". Empty when nothing was. */
export function addedWords(added: readonly Added[]): string {
  const [first] = added;
  if (!first) return "";
  const folder = parentPath(first.path), where = folder ? ` to ${folder}` : "";
  if (added.length > 1) return `Added ${added.length} files${where}`;
  const now = leaf(first.path);
  return `Added ${now}${where}${now === first.name.trim() ? "" : `, because ${first.name.trim()} is in use`}`;
}

/** Which ones were left out and why, the first three by name. */
export function notAddedWords(failed: readonly NotAdded[]): string {
  if (!failed.length) return "";
  const [first] = failed;
  if (failed.length === 1 && first) return `${first.name} was not added. ${first.why}`;
  const named = failed.slice(0, 3).map((f) => `${f.name}: ${f.why}`).join(" "), more = failed.length - 3;
  return `${failed.length} files were not added. ${named}${more > 0 ? ` And ${more} more.` : ""}`;
}

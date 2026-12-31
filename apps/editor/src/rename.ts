// Rename a file or folder from the Editor: what a new name may be, and what is open moving with it. The Files app does the
// rename itself (files.rename.v1), so its bookmarks, Recent and checkpoints follow. Pure.
import { movedPath } from "./kinMoves";
import { dirname } from "./paths";

/** Why `typed` cannot be the new name, in a sentence, or null. The folder stays the same, so a slash is refused. */
export function renameProblem(typed: string): string | null {
  const name = typed.trim();
  if (!name) return "Give it a name.";
  if (/[\\/]/.test(name)) return "A name cannot contain / or \\. To put it in another folder, use Move to folder.";
  if (name === "." || name === "..") return '"." and ".." are not names.';
  if (name.length > 255) return "This name is too long (255 characters at most).";
  return null;
}

/** How much of a name is selected to type over: all but its ending, so "notes.md" keeps ".md". A folder's name is selected whole. */
export const stemLength = (name: string, folder: boolean): number => {
  const dot = folder ? -1 : name.lastIndexOf(".");
  return dot > 0 ? dot : name.length;
};

/** Move what `map` keeps for `from` (or for anything in it) to the same place under `to`. */
export function moveKeys<V>(map: Map<string, V>, from: string, to: string): void {
  for (const [path, value] of [...map]) {
    const next = movedPath(path, from, to);
    if (next !== null) { map.delete(path); map.set(next, value); }
  }
}

export function moveSet(set: ReadonlySet<string>, from: string, to: string): Set<string> {
  return new Set([...set].map((path) => movedPath(path, from, to) ?? path));
}

/** The workspace folder itself, as the Move dialog writes it. */
export const TOP = "/";
/** Every folder that `files` lie in, and `also`. */
export function foldersOf(files: readonly string[], also: Iterable<string>): string[] {
  const out = new Set(also);
  for (const file of files) for (let at = dirname(file); at && !out.has(at); at = dirname(at)) out.add(at);
  out.delete("");
  return [...out];
}
/** Where `path` can be moved: not where it is, nor into itself. The workspace folder first, then by name. */
export function foldersFor(path: string, folders: readonly string[]): string[] {
  const here = dirname(path);
  return [...(here ? [TOP] : []), ...folders.filter((f) => f !== here && movedPath(f, path, "") === null).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }))];
}

// What takes up space (Labs): sums and words over what the walk found. Pure.
import { formatBytes } from "../core";
import { parentPath } from "../policy";
import type { Same, SpaceFile, Walked } from "./walk";

export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const under = (path: string, folder: string) => !folder || path === folder || path.startsWith(`${folder}/`);

export interface Part {
  path: string; name: string; kind: "dir" | "file"; size: number; files: number;
  /** Something in it was not looked into, so it holds at least `size`. */
  atLeast: boolean;
}

/** What lies directly in `at`, the biggest first, each folder with everything it holds. */
export function partsOf(walked: Walked, at: string): Part[] {
  const parts = new Map<string, Part>();
  const direct = (path: string) => { const rest = at ? path.slice(at.length + 1) : path; const cut = rest.indexOf("/"); return { name: cut < 0 ? rest : rest.slice(0, cut), deeper: cut >= 0 }; };
  const folder = (name: string): Part => {
    const path = at ? `${at}/${name}` : name;
    const known = parts.get(path);
    if (known) return known;
    const made: Part = { path, name, kind: "dir", size: 0, files: 0, atLeast: false };
    parts.set(path, made);
    return made;
  };
  for (const path of walked.folders) if (path !== at && under(path, at)) folder(direct(path).name);
  for (const file of walked.files) {
    if (!under(file.path, at) || file.path === at) continue;
    const { name, deeper } = direct(file.path);
    if (!deeper) { parts.set(file.path, { path: file.path, name, kind: "file", size: file.size, files: 1, atLeast: false }); continue; }
    const into = folder(name);
    into.size += file.size; into.files++;
  }
  for (const path of walked.unread) if (path !== at && under(path, at)) folder(direct(path).name).atLeast = true;
  return [...parts.values()].sort((a, b) => b.size - a.size || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export const biggestOf = (walked: Walked, at: string, count: number): SpaceFile[] =>
  walked.files.filter((file) => under(file.path, at) && file.size > 0).sort((a, b) => b.size - a.size || (a.path < b.path ? -1 : 1)).slice(0, count);

/** What the walk found, without `path` and what is in it. */
export const without = (walked: Walked, path: string): Walked => ({
  ...walked,
  files: walked.files.filter((file) => !under(file.path, path)),
  folders: walked.folders.filter((folder) => !under(folder, path)),
  unread: walked.unread.filter((folder) => !under(folder, path)),
});
/** Only the sets that still have two copies once `path` is gone. */
export const sameWithout = (same: Same, path: string): Same => ({
  ...same,
  sets: same.sets.map((set) => ({ ...set, paths: set.paths.filter((copy) => !under(copy, path)) })).filter((set) => set.paths.length > 1),
});

/** The folders from `root` down to `at`, for the path back up. */
export function trailTo(root: string, at: string): string[] {
  const trail = [at];
  while (trail[0] !== root && trail[0]) trail.unshift(parentPath(trail[0]));
  return trail;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const sizeWords = (part: Pick<Part, "size" | "atLeast">) => part.atLeast && !part.size ? "size not known" : part.atLeast ? `at least ${formatBytes(part.size)}` : formatBytes(part.size);

/** "12.4 MB in 214 files". */
export function totalWords(parts: readonly Part[]): string {
  const size = parts.reduce((n, p) => n + p.size, 0), files = parts.reduce((n, p) => n + p.files, 0);
  return `${sizeWords({ size, atLeast: parts.some((p) => p.atLeast) })} in ${plural(files, "file")}`;
}
/** A share of the whole in words: "under 1%", "34%". Nothing when the whole is nothing. */
export function shareWords(size: number, whole: number): string {
  if (!whole || !size) return "";
  const share = (size / whole) * 100;
  return share < 1 ? "under 1%" : `${Math.round(share)}%`;
}

/** Why the numbers are not the whole story, or nothing. */
export function endedWords(walked: Walked): string {
  const seen = plural(walked.files.length + walked.folders.length, "item");
  if (walked.ended === "stopped") return `You stopped after ${seen}, so this is not everything.`;
  if (walked.ended === "items") return `This looked at ${seen}, the most it does at once, so this is not everything. Open a smaller folder to see all of it.`;
  if (walked.ended === "time") return `This stopped after ${seen} because it took long, so this is not everything. Open a smaller folder to see all of it.`;
  if (walked.failed) return `${plural(walked.failed, "folder")} could not be read, so this is not everything.`;
  if (walked.unread.length) return `${plural(walked.unread.length, "folder")} ${walked.unread.length === 1 ? "is" : "are"} too deep to look into, so this is not everything.`;
  return "";
}

/** What was seen and left out, in one line, or nothing. */
export function leftOutWords(walked: Walked): string {
  const parts = [walked.hidden && plural(walked.hidden, "hidden item"), walked.blocked && plural(walked.blocked, "blocked item"), walked.links && plural(walked.links, "link")].filter((p): p is string => !!p);
  if (!parts.length) return "";
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  return `Not counted: ${list}.`;
}

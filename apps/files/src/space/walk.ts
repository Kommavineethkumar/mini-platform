// What takes up space (Labs): walk a folder through Files' own list, within limits and until told to stop. Pure but for the
// two functions it is handed (list a folder, read a file), so what it counts and where it gives up can be checked.

/** One row of a folder listing, as Files' list answers it. */
export interface ListedEntry { path: string; name: string; kind: string; size: number; hidden: boolean; blocked: boolean }
export interface SpaceFile { path: string; size: number }
export type Ended = "all" | "stopped" | "items" | "time";
export interface Walked {
  root: string;
  files: SpaceFile[];
  /** Folders seen under the root, the root left out. */
  folders: string[];
  /** Folders that were seen but not looked into: too deep, unreadable, or not reached. Their size is not known. */
  unread: string[];
  /** Of those, the ones Files could not read. */
  failed: number;
  hidden: number;
  blocked: number;
  /** Links and other things that are neither a file nor a folder. A link is never followed, so a circle of links ends here. */
  links: number;
  ended: Ended;
}
export interface WalkLimits { items: number; depth: number; ms: number; at: number }
export const WALK_LIMITS: WalkLimits = { items: 20_000, depth: 24, ms: 30_000, at: 6 };

export interface WalkIo {
  list(folder: string): Promise<{ entries: readonly ListedEntry[] }>;
  stopped(): boolean;
  progress?(items: number): void;
  now?(): number;
}

/** Folder by folder, the nearest first, so that stopping early leaves the top of the folder known rather than one deep corner. */
export async function walk(root: string, io: WalkIo, limits: WalkLimits = WALK_LIMITS): Promise<Walked> {
  const now = io.now ?? (() => Date.now());
  const began = now();
  const out: Walked = { root, files: [], folders: [], unread: [], failed: 0, hidden: 0, blocked: 0, links: 0, ended: "all" };
  let todo: { path: string; depth: number }[] = [{ path: root, depth: 0 }];
  const seen = () => out.files.length + out.folders.length;
  const over = (): Ended | undefined => io.stopped() ? "stopped" : seen() >= limits.items ? "items" : now() - began >= limits.ms ? "time" : undefined;
  while (todo.length) {
    const why = over();
    if (why) { out.ended = why; break; }
    const batch = todo.slice(0, limits.at);
    todo = todo.slice(batch.length);
    const read = await Promise.all(batch.map(async (folder) => {
      try { return { folder, entries: (await io.list(folder.path)).entries }; }
      catch (error) { return { folder, error }; }
    }));
    if (io.stopped()) { todo = [...batch, ...todo]; out.ended = "stopped"; break; }
    for (const { folder, entries, error } of read) {
      if (!Array.isArray(entries)) {
        // The folder that was asked about has to be readable; one inside it is only left out.
        if (folder.path === root) throw error ?? new Error("Files could not read this folder.");
        out.failed++; out.unread.push(folder.path);
        continue;
      }
      for (const entry of entries as readonly ListedEntry[]) {
        if (entry.blocked) out.blocked++;
        else if (entry.hidden) out.hidden++;
        else if (entry.kind === "file") out.files.push({ path: entry.path, size: Number.isFinite(entry.size) && entry.size > 0 ? entry.size : 0 });
        else if (entry.kind !== "dir") out.links++;
        else {
          out.folders.push(entry.path);
          if (folder.depth + 1 < limits.depth) todo.push({ path: entry.path, depth: folder.depth + 1 });
          else out.unread.push(entry.path);
        }
      }
    }
    io.progress?.(seen());
  }
  for (const left of todo) if (left.path !== root) out.unread.push(left.path);
  return out;
}

export interface SameLimits { file: number; total: number; ms: number; least: number }
/** Files up to 2 MB are read and compared, 40 MB in all; under 1 KB a second copy takes no space worth a look. */
export const SAME_LIMITS: SameLimits = { file: 2 * 1024 * 1024, total: 40 * 1024 * 1024, ms: 20_000, least: 1024 };
export interface SameSet { size: number; paths: string[] }
export interface Same {
  sets: SameSet[];
  /** Files with another of the same size that were not compared: too big, or past a limit. */
  notCompared: number;
}
export interface SameIo { read(path: string): Promise<string>; stopped(): boolean; now?(): number }

const wasted = (set: SameSet) => set.size * (set.paths.length - 1);

/**
 * Files that hold exactly the same bytes. Only files of one size are read, those that would free the most first, and their
 * contents are compared whole, so two files are never called the same by chance.
 */
export async function findSame(files: readonly SpaceFile[], io: SameIo, limits: SameLimits = SAME_LIMITS): Promise<Same> {
  const now = io.now ?? (() => Date.now());
  const began = now();
  const bySize = new Map<number, string[]>();
  for (const file of files) if (file.size >= limits.least) bySize.set(file.size, [...(bySize.get(file.size) ?? []), file.path]);
  const groups = [...bySize].filter(([, paths]) => paths.length > 1).map(([size, paths]) => ({ size, paths })).sort((a, b) => wasted(b) - wasted(a));
  const out: Same = { sets: [], notCompared: 0 };
  let total = 0;
  for (const group of groups) {
    const cost = group.size * group.paths.length;
    if (group.size > limits.file || total + cost > limits.total || now() - began >= limits.ms || io.stopped()) { out.notCompared += group.paths.length; continue; }
    total += cost;
    const byContent = new Map<string, string[]>();
    for (const path of group.paths) {
      if (io.stopped()) break;
      try { const content = await io.read(path); byContent.set(content, [...(byContent.get(content) ?? []), path]); }
      catch { out.notCompared++; }
    }
    for (const paths of byContent.values()) if (paths.length > 1) out.sets.push({ size: group.size, paths: paths.sort() });
  }
  out.sets.sort((a, b) => wasted(b) - wasted(a));
  return out;
}

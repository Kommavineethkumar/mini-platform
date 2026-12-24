// Files to come back to (Labs): whether marked files are still where they were, and where one went. Files' own renames and moves are followed
// as they happen (follow.ts); this is for what was done elsewhere, in another app or in the Finder. Pure but for the listing it is handed.
import { parentPath } from "../policy";
import { walk, type ListedEntry, type WalkLimits } from "../space/walk";
import { leaf, type Mark } from "./model";

type List = (folder: string) => Promise<{ entries: readonly ListedEntry[] }>;
/** "unknown" is a folder that could not be read: nothing is said about what is in it. */
export type Seen = { at: "here"; size?: number } | { at: "gone" } | { at: "unknown" } | { at: "renamed"; path: string; size?: number };
const fold = (name: string) => name.normalize("NFC").toLowerCase();
const notThere = (error: unknown) => { const code = (error as { code?: unknown } | null)?.code; return code === "not_found" || code === "invalid_input"; };

/** Looks at each folder that holds a mark once. `found` is told as each folder is read, so the page fills in as it goes. */
export async function lookAt(marks: readonly Mark[], io: { list: List; stopped: () => boolean; found: (seen: Map<string, Seen>) => void; at?: number }): Promise<void> {
  const folders = new Map<string, Mark[]>();
  for (const m of marks) { const folder = parentPath(m.path); folders.set(folder, [...(folders.get(folder) ?? []), m]); }
  const todo = [...folders];
  await Promise.all(Array.from({ length: Math.min(io.at ?? 6, todo.length) }, async () => {
    for (let next = todo.pop(); next && !io.stopped(); next = todo.pop()) {
      const [folder, held] = next, seen = new Map<string, Seen>();
      try {
        const { entries } = await io.list(folder), exact = new Map(entries.map((e) => [e.name, e])), loose = new Map<string, ListedEntry[]>();
        for (const e of entries) loose.set(fold(e.name), [...(loose.get(fold(e.name)) ?? []), e]);
        for (const m of held) {
          const name = leaf(m.path), entry = exact.get(name), same = (e: ListedEntry) => (e.kind === "dir") === (m.kind === "dir"), size = (e: ListedEntry) => e.kind === "file" ? { size: e.size } : {};
          // The same name in other letters (“plan.md” to “Plan.md”) in the same folder is the same file.
          const other = entry ? undefined : (loose.get(fold(name)) ?? []).filter(same);
          seen.set(m.path, entry && same(entry) ? { at: "here", ...size(entry) } : other?.length === 1 && other[0] ? { at: "renamed", path: other[0].path, ...size(other[0]) } : { at: "gone" });
        }
      } catch (error) { for (const m of held) seen.set(m.path, notThere(error) && folder ? { at: "gone" } : { at: "unknown" }); }
      if (!io.stopped()) io.found(seen);
    }
  }));
}

export interface Lead { path: string; size?: number; why: string }
/** Where a file may be now. `sure`: one file only has its name and its size. A folder has no size to know it by, so it is never sure. */
export interface Trail { leads: Lead[]; sure: boolean }
export const SEEK_LIMITS: WalkLimits = { items: 40_000, depth: 24, ms: 20_000, at: 6 };
const LEADS = 5;
const ending = (name: string) => /\.[^.]{1,8}$/.exec(name)?.[0].toLowerCase() ?? "";

/** Looks through the workspace once for all of `gone`. A place that has a mark of its own already is left out. */
export async function seek(gone: readonly Mark[], marked: ReadonlySet<string>, io: { list: List; stopped: () => boolean }): Promise<{ trails: Map<string, Trail>; all: boolean }> {
  const seen = await walk("", { list: io.list, stopped: io.stopped }, SEEK_LIMITS);
  const names = new Map<string, { path: string; size: number }[]>(), sizes = new Map<number, { path: string; size: number }[]>(), folders = new Map<string, string[]>();
  const put = <K, V>(into: Map<K, V[]>, key: K, one: V) => { const all = into.get(key); if (all) all.push(one); else into.set(key, [one]); };
  for (const file of seen.files) if (!marked.has(file.path)) { put(names, fold(leaf(file.path)), file); if (file.size > 0) put(sizes, file.size, file); }
  for (const path of seen.folders) if (!marked.has(path)) put(folders, fold(leaf(path)), path);
  const trails = new Map<string, Trail>();
  for (const m of gone) {
    if (m.kind === "dir") { const at = folders.get(fold(leaf(m.path))) ?? []; trails.set(m.path, { leads: at.slice(0, LEADS).map((path) => ({ path, why: "same name" })), sure: false }); continue; }
    const named = names.get(fold(leaf(m.path))) ?? [], whole = named.filter((f) => f.size === m.size);
    if (whole.length) { trails.set(m.path, { leads: whole.slice(0, LEADS).map((f) => ({ ...f, why: "same name and size" })), sure: whole.length === 1 && !!m.size }); continue; }
    const sized = m.size ? (sizes.get(m.size) ?? []).filter((f) => ending(f.path) === ending(m.path)) : [];
    trails.set(m.path, { sure: false, leads: [...named.map((f) => ({ ...f, why: "same name, another size" })), ...sized.map((f) => ({ ...f, why: "same size, another name" }))].slice(0, LEADS) });
  }
  return { trails, all: seen.ended === "all" && !seen.unread.length };
}

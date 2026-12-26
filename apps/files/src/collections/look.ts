// Collections (Labs): what is on the page of one: each item as it is now, and the files its rules find. Marks' own look and search
// (flags/seek.ts) do the work, so a file that went somewhere else is found the same way here.
import type { Mark } from "../flags/model";
import { lookAt, type Seen } from "../flags/seek";
import type { FileFact } from "../finder/model";
import type { List } from "./gather";
import { TRASH_DIR } from "../core";
import { inTrash, leaf, type Collection, type Item, type Row } from "./model";

export interface Now { state: "here" | "gone" | "unknown"; size?: number; mtime?: number; /** The same file in other letters. */ renamed?: string }
/** An item as marks' search takes it: only its place, kind and size are looked at. */
export const asMark = (i: Pick<Item, "path" | "kind" | "size" | "at">): Mark => ({ path: i.path, kind: i.kind, mark: "grey", at: i.at, ...(i.size === undefined ? {} : { size: i.size }) });

/** `trash`: the ids of what Trash holds. Its folder is not listed like the others. */
export async function lookAtItems(every: readonly Item[], list: List, trash: () => Promise<ReadonlySet<string>>, stopped: () => boolean, found: (part: Map<string, Now>) => void): Promise<void> {
  const items = every.filter((i) => !inTrash(i.path)), away = every.filter((i) => inTrash(i.path));
  if (away.length) void trash().then((ids) => { if (!stopped()) found(new Map(away.map((i) => [i.path, { state: ids.has(i.path.slice(TRASH_DIR.length + 1).split("/")[0] ?? "") ? "here" : "gone" }]))); }, () => {});
  const times = new Map<string, number>();
  const now = (path: string, seen: Seen): Now => seen.at === "renamed" ? { state: "here", renamed: seen.path, size: seen.size, mtime: times.get(seen.path) }
    : seen.at === "here" ? { state: "here", ...(seen.size === undefined ? {} : { size: seen.size }), mtime: times.get(path) } : { state: seen.at };
  await lookAt(items.map(asMark), {
    stopped, found: (seen) => found(new Map([...seen].map(([path, one]) => [path, now(path, one)]))),
    list: async (folder) => { const out = await list(folder); for (const e of out.entries) if (typeof e.mtime === "number") times.set(e.path, e.mtime); return out; },
  });
}

/** The rows of one: what was added by hand in its own order, then what the rules find. */
export function rowsOf(c: Collection, seen: ReadonlyMap<string, Now>, found: readonly FileFact[]): Row[] {
  const notes = new Map(c.items.map((i) => [i.path, i.note])), out = new Set(c.out), mine = new Set<string>();
  const hand = c.items.filter((i) => !i.auto).map((i): Row => {
    const now = seen.get(i.path), shown = i.from ?? i.path;
    mine.add(i.path);
    return {
      path: i.path, name: leaf(shown), kind: i.kind, size: now?.size ?? i.size ?? 0, mtime: now?.mtime ?? 0, hand: true, at: i.at, ...(i.note ? { note: i.note } : {}), ...(i.from ? { from: i.from } : {}),
      state: now?.state === "gone" ? "gone" : inTrash(i.path) ? "trash" : now?.state ?? "unknown",
    };
  });
  return [...hand, ...found.filter((f) => !out.has(f.path) && !mine.has(f.path)).map((f): Row => { const note = notes.get(f.path); return { path: f.path, name: f.name, kind: "file", size: f.size, mtime: f.mtime, hand: false, state: "here", at: 0, ...(note ? { note } : {}) }; })];
}
/** How many of the files that fit are in it. */
export function foundIn(c: Collection, fits: readonly FileFact[]): FileFact[] {
  const out = new Set(c.out), mine = new Set(c.items.filter((i) => !i.auto).map((i) => i.path));
  return fits.filter((f) => !out.has(f.path) && !mine.has(f.path));
}

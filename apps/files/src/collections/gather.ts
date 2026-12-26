// Collections (Labs): one look through the workspace for the collections that fill themselves, within limits: names, sizes and dates only,
// and no file is opened. Pure but for the listing it is handed.
import type { FileFact } from "../finder/model";
import { walk, type Ended, type ListedEntry, type WalkLimits } from "../space/walk";

export type Entry = ListedEntry & { mtime?: number | null };
export type List = (folder: string) => Promise<{ entries: readonly Entry[] }>;
export interface Known { files: FileFact[]; folders: string[]; ended: Ended; /** Folders that could not be looked into. */ shut: number; at: number }
export const GATHER: WalkLimits = { items: 60_000, depth: 24, ms: 45_000, at: 8 };

export async function gather(list: List, stopped: () => boolean, limits: WalkLimits = GATHER): Promise<Known> {
  const times = new Map<string, number>();
  const seen = await walk("", { stopped, list: async (folder) => { const out = await list(folder); for (const e of out.entries) if (e.kind === "file" && typeof e.mtime === "number") times.set(e.path, e.mtime); return out; } }, limits);
  return { files: seen.files.map((f) => ({ ...f, name: f.path.slice(f.path.lastIndexOf("/") + 1), mtime: times.get(f.path) ?? 0 })), folders: seen.folders, ended: seen.ended, shut: seen.failed, at: Date.now() };
}

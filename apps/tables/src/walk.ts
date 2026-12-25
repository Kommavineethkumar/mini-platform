// The table files of a workspace: a bounded walk through its folders, newest file first. It never enters hidden folders, folders of
// packages, or places where keys are kept, never follows a link, and stops at its limits, so a huge folder costs a moment and no more.
// Pure: the view and the worker (the launcher's screen) each hand it their own way to list a folder.
import { isBlocked, isTablePath, joinPath } from "./policy";

const byName = new Intl.Collator("en", { numeric: true });
const minute = (t: number): number => Math.floor(t / 60_000);

export interface Found { path: string; size: number; mtime: number }
export interface Walked { files: Found[]; /** Not everything was looked at: a limit was reached, or a folder would not open. */ part: boolean }
export interface Listed { name: string; kind: string; size: number; mtime: number }
export interface WalkLimits { folders: number; depth: number; files: number; ms: number }

export const LIMITS: WalkLimits = { folders: 400, depth: 6, files: 200, ms: 4000 };
const SKIP = new Set(["node_modules", "__pycache__", "bower_components", "venv", "$recycle.bin", "system volume information"]);
/** Lists asked for at the same time. */
const AT_ONCE = 6;

export async function findTables(list: (folder: string) => Promise<readonly Listed[]>, o: { limits?: Partial<WalkLimits>; now?: () => number; stopped?: () => boolean } = {}): Promise<Walked> {
  const max = { ...LIMITS, ...o.limits }, now = o.now ?? Date.now, until = now() + max.ms;
  const files: Found[] = [];
  let level = [""], seen = 0, part = false;
  // Level by level, so a limit cuts off the deepest folders and not the ones the person sees first.
  for (let depth = 0; level.length && depth <= max.depth; depth++) {
    const below: string[] = [];
    for (let i = 0; i < level.length; i += AT_ONCE) {
      if (o.stopped?.()) return { files: [], part: true };
      const some = level.slice(i, Math.min(i + AT_ONCE, i + max.folders - seen));
      if (!some.length || now() > until) { part = true; break; }
      seen += some.length;
      const lists = await Promise.all(some.map((folder) => list(folder).catch((e: unknown) => {
        if (!folder) throw e; // the workspace itself would not open: that is the answer
        part = true;
        return [];
      })));
      lists.forEach((entries, n) => {
        for (const e of entries) {
          const path = joinPath(some[n], e.name);
          if (e.name.startsWith(".") || e.name.startsWith("~$") || isBlocked(path)) continue; // "~$": what Excel keeps beside a file that is open
          if (e.kind === "dir" && !SKIP.has(e.name.toLowerCase())) below.push(path);
          else if (e.kind === "file" && isTablePath(e.name)) files.push({ path, size: e.size, mtime: e.mtime });
        }
      });
    }
    if (depth === max.depth && below.length) part = true;
    level = part && now() > until ? [] : below;
  }
  // Files saved in the same minute were saved together: those go by name, "list-2" before "list-10".
  files.sort((a, b) => minute(b.mtime) - minute(a.mtime) || byName.compare(a.path, b.path));
  return { files: files.slice(0, max.files), part: part || files.length > max.files };
}

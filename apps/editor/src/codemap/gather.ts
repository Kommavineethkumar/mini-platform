// Reading the files a map is about. It is asked for by a press, reads each file once, and keeps nothing.
import type { Folder } from "../names/folder";
import { maySecret } from "../gitchanges/secrets";
import { type Ask, type CodeFile, type Gathered, many } from "./model";
import { canDraw, makeReader, namesOf } from "./reads";

export const MAX_READ = 1_500, MAX_BYTES = 512 * 1024, MAX_MS = 20_000;
const AT_ONCE = 8;

export interface GatherHost {
  /** Every file of the workspace folder, by its path. */
  files: readonly string[];
  /** The text of a file, with what was not saved yet; null when it can't be read. */
  read(path: string): Promise<string | null>;
  now(): number;
  progress?(done: number, total: number): void;
  /** Whether the answer is still wanted. */
  wanted(): boolean;
}

const inside = (path: string, dir: string): boolean => !dir || path.startsWith(`${dir}/`);
/** The files nearest to `path` first, so what uses it is found before the reading ends. */
const nearFirst = (path: string) => {
  const parts = path.split("/"), far = (p: string) => { const x = p.split("/"); let n = 0; while (n < x.length && x[n] === parts[n]) n++; return x.length + parts.length - 2 * n; };
  return (a: string, b: string): number => far(a) - far(b) || (a < b ? -1 : 1);
};

/** What the files a map is about hold and use. Null when it is no longer wanted. */
export async function gather(ask: Ask, host: GatherHost): Promise<Gathered | null> {
  const has = new Set(host.files), texts = new Map<string, Promise<string | null>>(), start = host.now();
  const read = (p: string): Promise<string | null> => { let t = texts.get(p); if (!t) { t = host.read(p).catch(() => null); texts.set(p, t); } return t; };
  const folder: Folder = { has: async (p) => has.has(p), read, paths: async () => host.files }, usesOf = makeReader(folder), files = new Map<string, CodeFile>();
  const all = host.files.filter((p) => canDraw(p) && !maySecret(p) && (ask.kind === "file" || inside(p, ask.path))).sort(ask.kind === "file" ? nearFirst(ask.path) : undefined), list = all.slice(0, MAX_READ);
  let next = 0, done = 0, late = false;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < list.length && host.wanted()) {
      if (host.now() - start > MAX_MS) { late = true; return; }
      const path = list[next++] ?? "", text = await read(path);
      if (text !== null && text.length <= MAX_BYTES) files.set(path, { path, names: namesOf(path, text), ...await usesOf(path, text) });
      host.progress?.(++done, list.length);
    }
  }));
  if (!host.wanted()) return null;
  const note = late || all.length > list.length ? `Only the first ${many(files.size, "file")} of ${all.length.toLocaleString("en-US")} were read.` : null;
  if (ask.kind === "folder") return { ask, note, files: [...files.values()].sort((a, b) => (a.path < b.path ? -1 : 1)) };
  const own = files.get(ask.path);
  if (!own) return { ask, note, files: [] };
  const keep = new Set([ask.path, ...own.uses.filter((p) => !maySecret(p))]);
  for (const f of files.values()) if (f.uses.includes(ask.path)) keep.add(f.path);
  // A picture or a data file it uses has no card of its own reading, and is there all the same.
  return { ask, note, files: [...keep].sort().map((p) => files.get(p) ?? { path: p, names: [], uses: [], outside: [] }) };
}

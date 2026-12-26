// Clear out copies (Labs): look through a folder for files that are there more than once. Pure but for what it is handed.
import { walk, type ListedEntry, type Walked } from "../space/walk";
import { linksOf, namesOf, POINTS, pointsTo, type Links } from "./links";
import type { CopySet } from "./plan";
import { sameFiles, type SameFound, type SameIo } from "./same";
import { nameOf, type CopyFile } from "./which";

/** A folder like these is one thing made of many files: a file it holds twice is there twice for a reason. */
export const WHOLE = /^(node_modules|bower_components|venv|__pycache__)$|\.(app|bundle|framework|photoslibrary|musiclibrary|tvlibrary|imovielibrary|fcpbundle|logicx|band|xcodeproj|xcassets|lproj|pages|numbers|key|rtfd|sparsebundle|epub)$/i;
const PROJECT = /^(package\.json|cargo\.toml|pyproject\.toml|requirements\.txt|go\.mod|pom\.xml|build\.gradle|makefile|cmakelists\.txt|gemfile|composer\.json|dockerfile|tsconfig\.json)$/i;

export interface ScanIo extends Pick<SameIo, "piece"> {
  list(folder: string): Promise<{ entries: readonly (ListedEntry & { mtime?: number | null })[] }>;
  text(path: string): Promise<string>;
  stopped(): boolean;
  /** What it is doing now; `total` is not known while it walks. */
  step(at: "walk" | "same" | "links", done: number, total?: number): void;
  now?(): number;
}
export const LINK_LIMITS = { files: 1500, file: 1024 * 1024, total: 32 * 1024 * 1024, ms: 20_000, after: 3000 };
const AT_ONCE = 6;

export interface Scanned {
  root: string;
  walked: Walked;
  /** Folders left out because their files belong together. */
  whole: number;
  /** The folder itself is one of those: nothing in it is ticked for the person. */
  careful: boolean;
  files: CopyFile[];
  sets: CopySet[];
  found: Omit<SameFound, "sets">;
  links: Links;
  /** Text files that were not read for links. */
  notRead: number;
  /** The reading for links was cut short, so nothing is ticked for the person. */
  blind: boolean;
}

export async function scan(root: string, io: ScanIo): Promise<Scanned> {
  const times = new Map<string, number>(), now = io.now ?? (() => Date.now());
  let whole = 0, careful = WHOLE.test(nameOf(root));
  const walked = await walk(root, {
    stopped: io.stopped, now, progress: (items) => io.step("walk", items),
    async list(folder) {
      if (folder !== root && WHOLE.test(nameOf(folder))) { whole++; return { entries: [] }; }
      const reply = await io.list(folder);
      if (Array.isArray(reply.entries) && reply.entries.some((entry) => entry.kind === "file" && PROJECT.test(entry.name))) {
        if (folder === root) careful = true;
        else { whole++; return { entries: [] }; }
      }
      for (const entry of reply.entries) if (entry.mtime) times.set(entry.path, entry.mtime);
      return reply;
    },
  });
  const files = walked.files.map((file): CopyFile => { const mtime = times.get(file.path); return mtime ? { ...file, mtime } : { ...file }; });
  const { sets: same, ...found } = await sameFiles(files, { piece: io.piece, stopped: io.stopped, now, progress: (done, total) => io.step("same", done, total) });
  const sets = same.map((copies): CopySet => {
    const sorted = [...copies].sort((a, b) => (a.path < b.path ? -1 : 1));
    return { id: sorted[0]?.path ?? "", kind: "same", files: sorted };
  });
  const { links, notRead, cut } = await readLinks(files, sets, io, now);
  return { root, walked, whole, careful, files, sets, found, links, notRead, blind: cut };
}

/**
 * Read the folder's own texts, the shortest first, for what they point to. When there are copies this goes on for a moment after
 * Stop, because without it a copy that a note needs could be ticked; when it is cut short all the same, `cut` says so.
 */
async function readLinks(files: readonly CopyFile[], sets: readonly CopySet[], io: ScanIo, now: () => number): Promise<{ links: Links; notRead: number; cut: boolean }> {
  const texts = files.filter((file) => file.size && POINTS.test(file.path)).sort((a, b) => a.size - b.size), began = now();
  const copyIn = new Map(sets.flatMap((set) => set.files.map((file): [string, string] => [file.path, set.id])));
  const names = namesOf(files.map((file) => file.path)), said: { doc: string; to: string[][] }[] = [];
  let total = 0, notRead = 0, cut = false, stopped = false, until = began + LINK_LIMITS.ms;
  for (let i = 0; i < texts.length; i += AT_ONCE) {
    if (io.stopped() && !stopped) { stopped = true; until = sets.length ? Math.min(until, now() + LINK_LIMITS.after) : 0; }
    if (now() >= until) { cut = true; notRead += texts.length - i; break; }
    io.step("links", i, texts.length);
    await Promise.all(texts.slice(i, i + AT_ONCE).map(async (file, n) => {
      if (i + n >= LINK_LIMITS.files || file.size > LINK_LIMITS.file || total + file.size > LINK_LIMITS.total) { notRead++; return; }
      total += file.size;
      try { const to = pointsTo(await io.text(file.path), file.path, names); if (to.length) said.push({ doc: file.path, to }); }
      catch { notRead++; }
    }));
  }
  said.sort((a, b) => (a.doc < b.doc ? -1 : 1));
  return { links: linksOf(said, (path) => copyIn.get(path)), notRead, cut };
}

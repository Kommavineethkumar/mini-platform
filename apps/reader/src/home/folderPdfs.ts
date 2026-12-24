// Looking for a PDF that is not where it was: every PDF of the workspace folder, the ones most like it first. Only names, sizes
// and times are read; a file is opened (its two ends) only when it has the very size of the one looked for. Bounded, so a
// folder of a million files ends too. Pure but for the listing passed in.
import { basename, byPath, isBlockedPath, isPdfPath } from "../policy";
import { sizeOf } from "./home";

export interface FoundPdf { path: string; size: number; mtime: number }
export interface Entry { name: string; kind: string; size: number; mtime: number }

export const FIND_LIMITS = { folders: 3000, pdfs: 2000, depth: 12, atOnce: 6 } as const;
/** Folders no one keeps a paper in. */
const SKIP = new Set(["node_modules", "__pycache__"]);

/** Every PDF under the folder `list` lists ("" is the top), and whether a limit cut the walk short. A folder that can't be read is passed over. */
export async function pdfsUnder(list: (folder: string) => Promise<Entry[]>, live: () => boolean = () => true): Promise<{ pdfs: FoundPdf[]; cut: boolean }> {
  const pdfs: FoundPdf[] = [];
  let folders = 0, cut = false, level = [""];
  for (let depth = 0; level.length && live(); depth++) {
    if (depth > FIND_LIMITS.depth) { cut = true; break; }
    const next: string[] = [];
    for (let i = 0; i < level.length && live(); i += FIND_LIMITS.atOnce) {
      if (folders >= FIND_LIMITS.folders || pdfs.length >= FIND_LIMITS.pdfs) { cut = true; break; }
      const batch = level.slice(i, i + FIND_LIMITS.atOnce);
      folders += batch.length;
      const lists = await Promise.all(batch.map((f) => list(f).catch(() => [] as Entry[])));
      lists.forEach((entries, k) => {
        for (const e of entries) {
          const path = batch[k] ? `${batch[k]}/${e.name}` : e.name;
          if (e.name.startsWith(".") || isBlockedPath(path)) continue;
          if (e.kind === "dir" && !SKIP.has(e.name)) next.push(path);
          else if (e.kind === "file" && isPdfPath(e.name)) pdfs.push({ path, size: e.size, mtime: e.mtime });
        }
      });
    }
    if (cut) break;
    level = next;
  }
  return { pdfs: pdfs.slice(0, FIND_LIMITS.pdfs), cut };
}

const wordsOf = (s: string): Set<string> => new Set(s.toLowerCase().normalize("NFKD").replace(/\.pdf$/, "").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1));

/** The PDFs in the order they are offered: the very same file, then the ones whose names share most with the old name, then by name. */
export function rank(pdfs: readonly FoundPdf[], old: string, same: string | null): FoundPdf[] {
  const want = wordsOf(basename(old));
  const like = (p: FoundPdf): number => {
    if (p.path === same) return 1000;
    if (basename(p.path) === basename(old)) return 100;
    let n = 0;
    for (const w of wordsOf(basename(p.path))) if (want.has(w)) n++;
    return n;
  };
  return pdfs.filter((p) => p.path !== old).map((p) => ({ p, n: like(p) })).sort((a, b) => b.n - a.n || byPath(a.p.path, b.p.path)).map((x) => x.p);
}

/** The PDF with this fingerprint among `pdfs`, or null. `print` reads one file's. */
export async function theSame(pdfs: readonly FoundPdf[], want: string | undefined, print: (p: FoundPdf) => Promise<string | null>): Promise<string | null> {
  if (!want) return null;
  const size = sizeOf(want);
  for (const p of pdfs) if (p.size === size && (await print(p).catch(() => null)) === want) return p.path;
  return null;
}

/** The PDFs whose path holds every word of `query`. */
export function matching(pdfs: readonly FoundPdf[], query: string): FoundPdf[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? pdfs.filter((p) => words.every((w) => p.path.toLowerCase().includes(w))) : [...pdfs];
}

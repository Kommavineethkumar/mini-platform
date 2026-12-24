// What came in between two commits (`show.changes` with `between`, and the `editor.camein` link): the questions it asks git. Only
// reading, and always by the repository's own folder, whichever project the rest of the Editor looks at now. Loads when first asked.
import { envNames } from "@mini/kit/src/envNames";
import { CAME_IN_LIMITS, type Between, type CameIn, type CameInAsk } from "@mini/sdk/came-in";
import { mini } from "@mini/sdk";
import type { GitCommit, GitDiffFile } from "@mini/types";
import type { DiffRow } from "../diff";
import { specOf } from "../gitchanges/files";
import { patchOf, readPatch, rowsOf } from "../gitchanges/patch";

/** Commits that say something by themselves: one that only joins two branches does not. */
const own = (commits: readonly GitCommit[]): GitCommit[] => commits.filter((c) => c.parents.length < 2);
const diffOf = (b: Between, more: { stat?: boolean; paths?: string[] }) => mini.git.diff({ repo: b.folder, base: b.from, to: b.to, ...more });
const logOf = (b: Between) => mini.git.log({ repo: b.folder, since: b.from, ref: b.tip ?? b.to, limit: CAME_IN_LIMITS.commits });

export interface Listed { files: GitDiffFile[]; commits: GitCommit[]; /** There are more than were read. */ more: boolean }
const byPath = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export async function listed(b: Between): Promise<Listed> {
  const [d, log] = await Promise.all([diffOf(b, { stat: true }), logOf(b)]);
  return { files: [...d.files].sort((x, y) => byPath.compare(x.path, y.path)), commits: own(log), more: log.length >= CAME_IN_LIMITS.commits };
}

export interface Shown { rows: DiffRow[]; added: number; removed: number; /** The file is not there any more. */ gone: boolean; /** What it is, or why it has no lines to show. */ says: string; note?: string }
/** What came in for one file, as rows of the Diff view, or in words why there are none. */
export async function fileIn(b: Between, f: GitDiffFile): Promise<Shown> {
  const d = await diffOf(b, { paths: (f.oldPath ? [f.path, f.oldPath] : [f.path]).map(specOf) }), p = patchOf(readPatch(d.patch ?? "", d.truncated), f.path), part = p.now ?? p.gone;
  const gone = !!part?.deleted, says = gone ? "Deleted" : part?.added ? "New" : f.oldPath ? `Renamed from ${f.oldPath}` : "Changed";
  const of = { added: f.additions, removed: f.deletions, gone, says };
  if (!part) return { ...of, rows: [], note: "There are no lines to show for this file." };
  if (part.binary || f.binary) return { ...of, rows: [], note: "It is not text, so its lines can't be compared." };
  const rows = rowsOf(part);
  return { ...of, rows, ...(part.cut ? { note: "This change is very long, so only its first part is shown." } : rows.length ? {} : { note: part.renamed ? "Only its name changed." : part.mode ? "Only its permissions changed." : "The file is empty." }) };
}

/** The answer for Terminal: how much, which of the files it asked about, and which names are new in the project's own lists of settings. */
export async function cameIn(a: CameInAsk): Promise<CameIn> {
  const namesAt = async (path: string, rev: string) => envNames((await mini.git.show({ repo: a.folder, path, rev }).catch(() => null))?.text ?? "");
  const [{ files, commits, more }, names] = await Promise.all([listed(a), Promise.all(a.examples.map(async (path) => {
    const [was, now] = await Promise.all([namesAt(path, a.from), namesAt(path, a.to)]);
    return [...now].filter((n) => !was.has(n));
  }))]);
  const differs = (p: string) => files.some((f) => f.path === p || f.path.startsWith(`${p}/`));
  return { files: files.length, commits: more ? null : commits.length, changed: a.paths.filter(differs), names: [...new Set(names.flat())].slice(0, CAME_IN_LIMITS.names) };
}

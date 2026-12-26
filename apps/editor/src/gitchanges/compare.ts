// Changes since your last commit (Labs, `labsGitChanges`): what reads the lines of a change, apart from the hooks (useGitChanges.ts,
// useReview.ts) so that it loads with the first question about a file and not with the Editor.
import type { GitDiff } from "@mini/types";
import { type DiffRow, collapse, diffLines } from "../diff";
import { fsx } from "../files";
import { gitHere } from "../repos/here";
import { type ChangedFile, specOf } from "./files";
import { committed, patchFor } from "./gitRead";
import { markOf, needsStamp } from "./looked";
import { breaksChanged, firstLine, patchOf, type PathPatch, readPatch, rowsOf, textBefore } from "./patch";

/** One file against the last commit, for the Diff view: rows, or in words why there are none. `mark`: which change it was (looked.ts). */
export interface Compared { rows: DiffRow[]; note?: string; title?: string; mark: string }
/** A change as rows, or in words why there are none. */
async function inWords(path: string, p: PathPatch, name?: string): Promise<Omit<Compared, "mark">> {
  const part = p.now ?? p.gone;
  if (!part) return (await committed(path)) ? { rows: [], title: "No changes since your last commit" } : { rows: [], title: "Not in your last commit", note: "Git leaves this file out, so there is nothing to compare it with." };
  if (part.binary) return { rows: [], title: "Its lines can't be compared", note: "It is not text now, or was not in your last commit." };
  if ((p.now && p.gone) || (p.now && breaksChanged(p.now))) {
    const text = await fsx.read(path), old = textBefore(text, p);
    if (old !== null && old !== "new") {
      const rows = collapse(diffLines(old, text));
      return rows.length ? { rows } : { rows, title: "Only the line breaks changed", note: "Every line reads as it did in your last commit." };
    }
  }
  const rows = rowsOf(part);
  if (part.cut) return { rows, note: "This change is very long, so only its first part is shown." };
  if (rows.length) return { rows };
  return part.renamed ? { rows, title: "Only its name changed", ...(name ? { note: `It was ${name}.` } : {}) }
    : part.mode ? { rows, title: "Only its permissions changed" }
    : { rows, title: part.deleted ? "The file was empty" : "The file is new and empty" };
}

/** One file against the last commit, as it is on disk. */
export async function compared(path: string, name?: string): Promise<Compared> {
  const p = await patchFor(path, name);
  return { mark: await readMark(path, p), ...(await inWords(path, p, name)) };
}
/** Where the first change of `path` is. `from`: the name it had. */
export const firstChangeIn = async (path: string, from?: string): Promise<number | undefined> => firstLine((await patchFor(path, from)).now);

// ------------------------------------------------------------------ the ticks of the review

const stampOf = async (path: string): Promise<string> => { try { const s = await fsx.stat(path); return s.exists === false ? "gone" : `${s.size}:${s.mtime}`; } catch { return "gone"; } };
/** The mark of a change: what a tick on it is about. */
export const readMark = async (path: string, p: PathPatch): Promise<string> => markOf(p, needsStamp(p) ? await stampOf(path) : "");

/** The marks of these files as they are now, asked of git at once; one by one when all of it is too long. */
export async function marksOf(files: readonly ChangedFile[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!files.length) return out;
  const d: GitDiff = await gitHere.diff({ base: "HEAD", includeUntracked: true, paths: files.flatMap((f) => (f.from ? [f.path, f.from] : [f.path])).map(specOf) });
  const parts = readPatch(d.patch ?? "", d.truncated);
  for (const f of files) out.set(f.path, await readMark(f.path, d.truncated ? await patchFor(f.path, f.from) : patchOf(parts, f.path)));
  return out;
}

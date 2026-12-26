// Changes since your last commit (Labs, `labsGitChanges`): the two questions about one file that every part of it asks git.
// What differs between a commit and the file on disk, and what the file said in that commit, worked out from the first.
import { fsx } from "../files";
import { gitHere } from "../repos/here";
import { specOf } from "./files";
import { type PathPatch, patchOf, readPatch, textBefore } from "./patch";

/** What turned `path` as it is in `base` into the file on disk. `from`: its name in the last commit, when it was renamed since. */
export const patchFor = async (path: string, from?: string, base = "HEAD"): Promise<PathPatch> => {
  const d = await gitHere.diff({ base, includeUntracked: true, paths: (from ? [path, from] : [path]).map(specOf) });
  return patchOf(readPatch(d.patch ?? "", d.truncated), path);
};
/** Whether the last commits hold the file at all: an ignored file has no changes to name, and no old text either. */
export const committed = async (path: string): Promise<boolean> => (await gitHere.log({ paths: [specOf(path)], limit: 1 })).length > 0;

/** `text`: the file as `base` has it, null when it can't be told exactly. `absent`: `base` does not have the file. */
export interface TextIn { text: string | null; absent: boolean; patch: PathPatch }
/** The patch and the text must be of one moment, so the file is looked at before and after; null when it kept changing. */
export async function textIn(path: string, base = "HEAD", from?: string): Promise<TextIn | null> {
  for (let tries = 0; tries < 2; tries++) {
    const t = await fsx.stat(path), patch = await patchFor(path, from, base), disk = await fsx.read(path), then = await fsx.stat(path);
    if (t.mtime !== then.mtime || t.size !== then.size) continue;
    const absent = !patch.gone && !!patch.now?.added;
    return { text: absent ? null : textBefore(disk, patch), absent, patch };
  }
  return null;
}

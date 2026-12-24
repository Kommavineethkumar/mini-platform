// Clear out copies (Labs): the copies to Trash, through the same job "Pick several files" uses. Right before a file goes, it and a
// file of its set that stays are looked at on the disk again. A set where anything changed is left alone.
import { runJob, type JobResult, type JobSteps, type JobWatch } from "../pick/job";
import type { ClearSet } from "./plan";
import { nameOf, type CopyFile } from "./which";

export interface Now { exists: boolean; size: number; mtime?: number }
export type Look = (path: string) => Promise<Now>;

const changed = (file: CopyFile, now: Now) => now.size !== file.size || (!!file.mtime && !!now.mtime && now.mtime !== file.mtime);

/** Why `file` must stay where it is, or nothing. `going` holds every file of the job, so none of them counts as one that stays. */
export async function whyNot(set: ClearSet, file: CopyFile, going: ReadonlySet<string>, look: Look): Promise<string | undefined> {
  const now = await look(file.path);
  if (!now.exists) return "It is no longer there.";
  if (changed(file, now)) return "It changed since Files looked, so it may not be a copy any more.";
  const staying = set.files.filter((other) => !other.goes && !going.has(other.path) && other.path !== file.path);
  let why = "Nothing else of this set would stay.";
  for (const other of staying) {
    const there = await look(other.path);
    if (there.exists && !changed(other, there)) return undefined;
    why = there.exists ? `The one to keep, ${nameOf(other.path)}, changed since Files looked.` : `The one to keep, ${nameOf(other.path)}, is no longer there.`;
  }
  return why;
}

export function runClear(sets: readonly ClearSet[], steps: JobSteps, look: Look, watch: JobWatch): Promise<JobResult> {
  const setOf = new Map<string, ClearSet>(), left = new Map<ClearSet, string>();
  for (const set of sets) for (const file of set.files) if (file.goes) setOf.set(file.path, set);
  const going = new Set(setOf.keys());
  return runJob("trash", [...setOf.keys()].map((path) => ({ path })), undefined, {
    ...steps,
    async trash(path) {
      const set = setOf.get(path), file = set?.files.find((other) => other.path === path);
      if (!set || !file) throw new Error("It is not one of the copies you chose.");
      // Once something in a set is not as it was, the rest of that set stays too.
      const before = left.get(set);
      if (before) throw new Error(before);
      const why = await whyNot(set, file, going, look);
      if (why) { left.set(set, set.files.filter((other) => other.goes).length > 1 ? `This set was left alone. ${why}` : why); throw new Error(left.get(set)); }
      return steps.trash(path);
    },
  }, watch);
}

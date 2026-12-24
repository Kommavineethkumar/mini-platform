// Tidy a folder (Labs): the moves, through the same job "Pick several files" uses, with a folder made just before its first file.
import { runJob, undoJob, type JobResult, type JobSteps, type JobWatch } from "../pick/job";

export interface TidyDisk {
  /** Make this one folder. True when it was not there before. */
  make: (folder: string) => Promise<boolean>;
  /** How many things are in it, hidden ones too. */
  count: (folder: string) => Promise<number>;
}

/** Folders this made that hold nothing go to Trash. One with anything in it, or that cannot be read, stays. */
async function clearEmpty(folders: readonly string[], steps: JobSteps, disk: TidyDisk, watch: JobWatch): Promise<string[]> {
  const cleared: string[] = [];
  for (const folder of folders) {
    try {
      if (await disk.count(folder) > 0) continue;
      const out = await steps.trash(folder);
      if (out?.item?.from !== folder) continue;
      watch.moved(folder, null);
      cleared.push(folder);
    } catch { /* It stays, and the line says so. */ }
  }
  return cleared;
}

export async function runTidy(moves: readonly { path: string; to: string }[], steps: JobSteps, disk: TidyDisk, watch: JobWatch): Promise<JobResult> {
  const made: string[] = [], ready = new Map<string, string>();
  const result = await runJob("move", moves, undefined, {
    ...steps,
    async move(path, to) {
      if (!ready.has(to)) {
        // Asked once a folder: when it cannot be made, each of its files says why and stays.
        try { if (await disk.make(to)) made.push(to); ready.set(to, ""); }
        catch (error) { ready.set(to, `The folder could not be made. ${watch.words(error)}`); }
      }
      const why = ready.get(to);
      if (why) throw new Error(why);
      return steps.move(path, to);
    },
  }, watch);
  const unused = made.filter((folder) => !result.done.some((done) => done.to.startsWith(`${folder}/`)));
  const cleared = new Set(unused.length ? await clearEmpty(unused, steps, disk, watch) : []);
  return { ...result, made: made.filter((folder) => !cleared.has(folder)) };
}

export async function undoTidy(job: JobResult, steps: JobSteps, disk: TidyDisk, watch: JobWatch): Promise<JobResult> {
  const result = await undoJob(job, steps, watch), made = job.made ?? [];
  const cleared = await clearEmpty(made, steps, disk, watch);
  return { ...result, cleared: cleared.length, kept: made.length - cleared.length };
}

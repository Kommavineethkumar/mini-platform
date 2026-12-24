// A folder made for a job's files, and its Undo, which takes the folder away again while nothing else is in it.
import { mini } from "@mini/sdk";
import { api } from "../api";
import { requireSafePath, WORKSPACE } from "../policy";
import { undoJob, type JobResult, type JobSteps, type JobWatch } from "./job";

export interface FolderDisk {
  /** Make this one folder. True when it was not there before. */
  make: (folder: string) => Promise<boolean>;
  /** How many things are in it, hidden ones too. */
  count: (folder: string) => Promise<number>;
}

export const folders: FolderDisk = {
  // The same host call Files' copy action makes: one level, never replacing anything.
  make: async (folder) => (await mini.cap<{ created?: boolean } | undefined>("host.fs", "mkdir", { path: `${WORKSPACE}/${requireSafePath(folder)}`, recursive: false }))?.created === true,
  count: async (folder) => {
    const reply = await api.list(folder, true);
    if (!Array.isArray(reply?.entries)) throw new Error("Files could not read this folder.");
    return reply.entries.length;
  },
};

/** Folders this made that hold nothing go to Trash. One with anything in it, or that cannot be read, stays. */
async function clearEmpty(made: readonly string[], steps: JobSteps, disk: FolderDisk, watch: JobWatch): Promise<string[]> {
  const cleared: string[] = [];
  for (const folder of made) {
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

export async function undoMade(job: JobResult, steps: JobSteps, disk: FolderDisk, watch: JobWatch): Promise<JobResult> {
  const result = await undoJob(job, steps, watch), made = job.made ?? [];
  const cleared = await clearEmpty(made, steps, disk, watch);
  return { ...result, cleared: cleared.length, kept: made.length - cleared.length };
}

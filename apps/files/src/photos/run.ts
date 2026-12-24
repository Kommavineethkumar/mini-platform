// Go through photos (Labs): the last press, through the same job "Pick several files" uses, so it has one progress line, one Stop and one
// Undo. Right before a file goes it is looked at on the disk again: one that changed since it was chosen stays.
import type { Look, Now } from "../copies/run";
import { runJob, type JobResult, type JobSteps, type JobWatch } from "../pick/job";
import { undoMade, type FolderDisk } from "../pick/made";
import type { FileNow } from "./photo";
import { doneWords, type Final } from "./plan";

const why = (file: FileNow, now: Now): string | undefined => !now.exists ? "It is no longer there."
  : now.size !== file.size || (!!file.mtime && !!now.mtime && now.mtime !== file.mtime) ? "It changed since you chose, so it was left alone." : undefined;

export interface Ran { result: JobResult; /** The folder made for them, which an Undo takes away again when it is empty. */ made?: string }
export async function runFinal(final: Final, steps: JobSteps, disk: FolderDisk, look: Look, watch: JobWatch): Promise<Ran> {
  const { way, files, to } = final, known = new Map(files.map((file) => [file.path, file]));
  let made: string | undefined;
  if (to !== undefined && files.length) {
    try { if (await disk.make(to)) made = to; }
    catch (error) {
      const words = `The folder could not be made. ${watch.words(error)}`;
      return { result: { kind: way, total: files.length, done: [], failed: files.map(({ path }) => ({ path, why: words })), stopped: false, folder: to } };
    }
  }
  const checked = async (path: string) => { const file = known.get(path), no = file ? why(file, await look(path)) : "It is not one of the photos you chose."; if (no) throw new Error(no); };
  const result = await runJob(way, files.map(({ path }) => ({ path })), to, {
    ...steps,
    move: async (path, folder) => { await checked(path); return steps.move(path, folder); },
    copy: async (path, folder) => { await checked(path); return steps.copy(path, folder); },
    trash: async (path) => { await checked(path); return steps.trash(path); },
  }, watch);
  // Stopped, or nothing could go: the folder made for them would only stand there empty.
  if (made && !result.done.length) { await undoMade({ ...result, made: [made] }, steps, disk, watch).catch(() => undefined); made = undefined; }
  const whole = !result.stopped && !result.failed.length && result.done.length === files.length;
  return { result: whole ? { ...result, said: doneWords(final) } : result, ...(made ? { made } : {}) };
}
export const undoFinal = (job: JobResult, made: string | undefined, steps: JobSteps, disk: FolderDisk, watch: JobWatch): Promise<JobResult> =>
  undoMade({ ...job, made: made ? [made] : [] }, steps, disk, watch);

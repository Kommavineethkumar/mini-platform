// Pictures ready to send (Labs): the copies, through the same one-by-one job "Pick several files" uses: progress, Stop, one Undo.
import { runJob, type JobResult, type JobSteps, type JobWatch } from "../pick/job";
import type { FolderDisk } from "../pick/made";
import { copyName, freeName, READY_FOLDER } from "./plan";
import type { Made } from "./make";

export interface ReadyItem { path: string; size: number; make: () => Promise<Pick<Made, "bytes" | "kind">> }
export interface ReadyDisk extends FolderDisk {
  names: (folder: string) => Promise<string[]>;
  /** Never over a file that is there. */
  write: (path: string, bytes: Uint8Array) => Promise<void>;
}
const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

/** One picture gets its copy beside it. Several get a new folder of their own in `folder`, made just before the first copy. */
export async function runReady(items: readonly ReadyItem[], folder: string, steps: JobSteps, disk: ReadyDisk, watch: JobWatch): Promise<JobResult> {
  const alone = items.length === 1, byPath = new Map(items.map((item) => [item.path, item])), made: string[] = [];
  let into: string | undefined = alone ? folder : undefined, before = 0, after = 0;
  const result = await runJob("copy", items.map(({ path }) => ({ path })), undefined, {
    ...steps,
    async copy(path) {
      const item = byPath.get(path);
      if (!item) throw new Error("It is not one of the pictures you chose.");
      const copy = await item.make();
      if (into === undefined) {
        const name = join(folder, freeName(READY_FOLDER, await disk.names(folder), "dir"));
        if (!await disk.make(name)) throw new Error(`The folder “${READY_FOLDER}” could not be made.`);
        made.push(name);
        into = name;
      }
      const to = join(into, freeName(copyName(path, copy.kind, alone), await disk.names(into)));
      await disk.write(to, copy.bytes);
      before += item.size; after += copy.bytes.length;
      return { from: path, path: to };
    },
  }, watch);
  const [first] = result.done;
  // A folder made for copies that then could not be written holds nothing: it goes again.
  if (!first && made[0]) { try { if (await disk.count(made[0]) === 0) { await steps.trash(made[0]); made.length = 0; } } catch { /* An empty folder stays. */ } }
  return { ...result, ...(made.length ? { made } : {}), ready: { before, after, show: first ? made[0] ?? first.to : "" } };
}

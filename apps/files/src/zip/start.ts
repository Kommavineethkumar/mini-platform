// Look inside a zip (Labs, `labsZip`): unpacking and making as jobs like the other ones over many files: one at a time, with
// progress, Stop and one Undo, which moves what was made to Trash.
import { explain } from "../api";
import { undoJob, type JobItem, type JobResult, type JobWatch } from "../pick/job";
import type { Job, Jobs } from "../pick/useJobs";
import { steps as fileSteps } from "../pick/useJobs";
import { noteJob, noteMade } from "../story/note";
import { goalOf, openZip, packSteps, type OpenZip } from "./disk";
import { pack, zipName, type PackItem } from "./make";
import type { Item } from "./paths";
import { unpack, type Goal } from "./unpack";
import { madeWords, unpackedWords } from "./words";

export const ZIP_KEY = "labsZip";

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const back = (said: string): Job["back"] => async (job, watch) => {
  const out = await undoJob(job, fileSteps, watch);
  return out.done.length && !out.failed.length && !out.stopped ? { ...out, said } : out;
};
/** A job that could not begin says why in the place where it would have said how it ended. */
const refused = (path: string, said: string, error: unknown): JobResult => ({ kind: "copy", total: 1, done: [], failed: [{ path, why: explain(error) }], stopped: false, said, missed: "Why" });

/** Unpack `chosen`, or all of it, or (`goal` of kind "add") what a folder lacks. */
export function startUnpack(jobs: Jobs, path: string, opened?: OpenZip, chosen?: readonly Item[], goal?: Goal): void {
  jobs.start({
    owner: ZIP_KEY, kind: "copy", tag: path, doing: "Unpacking", total: chosen?.length ?? opened?.layout.items.length ?? 0, back: back("Undone. What was unpacked is in Trash."),
    async run(watch: JobWatch): Promise<JobResult> {
      try {
        const open = opened ?? await openZip(path), { layout } = open, items = chosen ?? layout.items.filter((item) => !item.why), whole = !chosen;
        if (!items.length && (layout.items.length || !layout.folders.length)) throw new Error(layout.items[0]?.why ?? layout.left[0]?.why ?? "This zip is empty.");
        const to = goal ?? goalOf(path, layout, items, whole);
        const out = await unpack(open.source, open.zip, layout, items, to, whole, packSteps, { go: watch.go, progress: (done, share) => watch.progress(done, share, items.length) });
        noteJob("unpack", path)(out);
        // All of it was asked for: what stayed in the zip is told, or the zip might be thrown away for empty.
        const stayed = whole ? [...layout.items.flatMap((item) => item.why ? [{ path: item.path, why: item.why }] : []), ...layout.left.map(({ name, why }) => ({ path: name, why }))] : [];
        const failed = [...out.failed, ...stayed];
        return { kind: "copy", total: out.done.length, done: out.done, failed, stopped: out.stopped, ...(out.at === undefined ? {} : { folder: out.at }), ...(to.kind === "file" ? { file: true as const } : {}), ...unpackedWords({ ...out, failed }, items.length && items.length + stayed.length, to) };
      } catch (error) { return refused(path, `${leaf(path)} was not unpacked.`, error); }
    },
  });
}

/** Make a zip of `items`, beside the first of them when they lie in one folder, else in the folder on screen. */
export function startZip(jobs: Jobs, items: readonly (JobItem & PackItem)[], folder: string): void {
  const first = items[0];
  if (!first) return;
  const parents = new Set(items.map((item) => item.path.slice(0, Math.max(0, item.path.lastIndexOf("/"))))), [only] = parents;
  const to = parents.size === 1 && only !== undefined ? only : folder, name = zipName(items);
  jobs.start({
    owner: ZIP_KEY, kind: "copy", doing: "Packing", total: 0, back: back("Undone. The zip is in Trash."),
    async run(watch) {
      try {
        const made = await pack(items, to, name, packSteps, watch);
        if (!made) return { kind: "copy", total: 0, done: [], failed: [], stopped: true, said: "Stopped. No zip was made." };
        void noteMade("pack", [{ path: made.path, of: items.map((item) => item.path) }]);
        return { kind: "copy", total: 1, done: [{ from: first.path, to: made.path }], failed: made.failed, stopped: false, folder: made.path, ...madeWords(made, to === folder ? undefined : to) };
      } catch (error) { return refused(first.path, "No zip was made.", error); }
    },
  });
}

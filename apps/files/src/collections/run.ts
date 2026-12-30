// Collections (Labs): a collection used as a whole. Its files are copied into a new folder, or into one zip, as jobs like the other ones
// over many files (pick/): with progress, Stop and one Undo that moves what was made to Trash. The files themselves stay as they are.
import { api, explain } from "../api";
import { nextFreeName } from "../core";
import { runJob, type JobResult, type JobWatch } from "../pick/job";
import { topMost } from "../pick/names";
import { steps, type Jobs } from "../pick/useJobs";
import { packSteps } from "../zip/disk";
import { pack } from "../zip/make";
import { madeWords } from "../zip/words";
import { fileName } from "./list";
import { COLLECTIONS_KEY, leaf, plural, type Collection, type Row } from "./model";

const at = (folder: string, name: string) => folder ? `${folder}/${name}` : name;
const refused = (path: string, said: string, error: unknown): JobResult => ({ kind: "copy", total: 1, done: [], failed: [{ path, why: explain(error) }], stopped: false, said, missed: "Why" });
/** Only the ones that are there, and none twice: a file in a folder that goes along goes with the folder. */
export const whole = (rows: readonly Row[]): Row[] => topMost(rows.filter((r) => r.state === "here" || r.state === "unknown"));
const leftWords = (rows: readonly Row[]): string => { const n = rows.filter((r) => r.state === "gone" || r.state === "trash").length; return n ? ` ${plural(n, "item is", "items are")} no longer there and left out.` : ""; };

/** What was made goes to Trash as one, so it comes back as one. */
const undone = (said: string) => async (job: JobResult, watch: JobWatch): Promise<JobResult> => {
  const made = job.folder ?? "", out: JobResult = { kind: "copy", total: 1, done: [], failed: [], stopped: false, undo: true, said };
  try {
    const held = watch.hold?.(made);
    if (held) throw new Error(held);
    const reply = await steps.trash(made);
    if (reply?.item?.from !== made || !reply.item.id) throw new Error("Files could not confirm the move to Trash. Open Trash to check.");
    watch.moved(made, null);
    out.done.push({ from: made, to: "", trashId: reply.item.id });
  } catch (error) { out.failed.push({ path: made, why: explain(error) }); out.said = "Nothing was taken back."; out.missed = "Why"; out.rest = job.done; }
  return out;
};

export function copyAll(jobs: Jobs, c: Pick<Collection, "name">, rows: readonly Row[], folder: string, show: (path: string) => void): void {
  const items = whole(rows), first = items[0];
  if (!first) return;
  let made = "";
  jobs.start({
    owner: COLLECTIONS_KEY, kind: "copy", doing: "Copying", total: items.length, back: undone("Undone. The copies are in Trash."), show: () => show(made),
    async run(watch) {
      try {
        const there = (await api.list(folder, true)).entries.map((e) => e.name), to = at(folder, nextFreeName(fileName(c.name), there, "dir"));
        await api.createFolder(to);
        made = to;
        const out = await runJob("copy", items.map((r) => ({ path: r.path })), to, steps, watch), n = out.done.length;
        // Nothing went into it: an empty folder would only be in the way.
        if (!n) { await steps.trash(to).catch(() => {}); return { ...out, folder: to, said: out.stopped ? "Stopped. Nothing was copied." : "Nothing was copied." }; }
        return { ...out, folder: to, said: `${out.stopped ? "Stopped. " : ""}Copied ${n < items.length ? `${n.toLocaleString("en-US")} of ${plural(items.length, "item")}` : plural(n, "item")} to “${leaf(to)}”.${leftWords(rows)}` };
      } catch (error) { return refused(first.path, "Nothing was copied.", error); }
    },
  });
}

export function zipAll(jobs: Jobs, c: Pick<Collection, "name">, rows: readonly Row[], folder: string, show: (path: string) => void): void {
  const items = whole(rows), first = items[0];
  if (!first) return;
  jobs.start({
    owner: COLLECTIONS_KEY, kind: "copy", doing: "Packing", total: 0, back: undone("Undone. The zip is in Trash."), show: (job) => show(job.folder ?? ""),
    async run(watch) {
      try {
        const made = await pack(items, folder, fileName(c.name, ".zip"), packSteps, watch);
        if (!made) return { kind: "copy", total: 0, done: [], failed: [], stopped: true, said: "Stopped. No zip was made." };
        const words = madeWords(made);
        return { kind: "copy", total: 1, done: [{ from: first.path, to: made.path }], failed: made.failed, stopped: false, folder: made.path, ...words, said: `${words.said}${leftWords(rows)}` };
      } catch (error) { return refused(first.path, "No zip was made.", error); }
    },
  });
}

/** Saves the list beside what is on screen, and answers where. */
export async function saveList(name: string, text: string, folder: string): Promise<string> {
  const path = at(folder, nextFreeName(name, (await api.list(folder, true)).entries.map((e) => e.name)));
  await api.create(path, text);
  return path;
}

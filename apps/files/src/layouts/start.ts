// Folder layouts (Labs, `labsFolderSetup`): making a folder as a job like the other ones over many files: one at a time, with progress,
// Stop and one Undo, which moves what was made to Trash while nothing in it changed.
import { mini } from "@mini/sdk";
import { api, explain } from "../api";
import type { JobResult } from "../pick/job";
import type { Jobs } from "../pick/useJobs";
import { joinPath } from "../policy";
import { listFolder, makeSteps, stateSteps } from "./disk";
import { bytesFor, make, madeWords, stateOf, takeBack } from "./make";
import { lookHere, rowsOf } from "./model";
import type { Order } from "./NewSheet";
import { loadBodies } from "./store";

export const LAYOUTS_KEY = "labsFolderSetup";

export function startMake(jobs: Jobs, order: Order, workspace: string | undefined, show: (folder: string) => void): void {
  const { layout, values, goal, leftOut } = order, value = (id: string) => values[id] ?? "", states = new Map<string, string>();
  jobs.start({
    owner: LAYOUTS_KEY, kind: "copy", doing: "Making", total: 0,
    async run(watch): Promise<JobResult> {
      const fail = (error: unknown): JobResult => ({ kind: "copy", total: 1, done: [], failed: [{ path: layout.name, why: explain(error) }], stopped: false, said: "Nothing was made.", missed: "Why" });
      let rows: ReturnType<typeof rowsOf>, bytes: Map<string, Uint8Array>;
      try {
        if (workspace !== mini.context?.workspace) throw new Error("The workspace changed. Open the folder you want and start again.");
        // All of what it needs is read before the first folder is made, and what is here is looked at once more.
        const bodies = await loadBodies(layout, workspace);
        rows = rowsOf(layout, value, goal, leftOut, await lookHere(layout, value, goal, listFolder));
        bytes = new Map(rows.flatMap((row) => { const body = row.file && bodies.get(row.file.body); return body ? [[row.key, bytesFor(body, value, layout.blanks)] as const] : []; }));
        const wrong = rows.find((row) => row.problem);
        if (wrong) throw new Error(`“${wrong.name}”: ${wrong.problem}`);
      } catch (error) { return fail(error); }
      const planned = rows.filter((row) => !row.off && row.state === "new").length, made = await make(rows, bytes, makeSteps, { go: watch.go, progress: (done) => watch.progress(done, undefined, planned) });
      for (const { to } of made.done) { const state = await stateOf(to, stateSteps).catch(() => undefined); if (state) states.set(to, state); }
      const top = goal.straight ? undefined : rows[0], into = top?.path ?? goal.base, own = !!top && made.done[0]?.to === top.path;
      return {
        kind: "copy", total: made.done.length, done: made.done, failed: made.failed, stopped: made.stopped, folder: into, said: madeWords(made, planned, into, own),
        ...(made.failed.length ? { missed: made.failed.length === 1 ? "1 could not be made" : `${made.failed.length} could not be made` } : {}),
      };
    },
    back: (job, watch) => takeBack(job, states, (path, state) => api.trashItem(path, state), watch),
    ...(goal.straight ? {} : { show: (job) => show(job.folder ?? joinPath(goal.base, layout.name)) }),
  });
}

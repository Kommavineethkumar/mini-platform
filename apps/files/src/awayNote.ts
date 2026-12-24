// A long copy, move or add that ended while the person was somewhere else in Mini: what Files tells Mini then
// (`mini.activities.trigger`, the cards are in the manifest's `topbar.activities`). Mini decides whether to show it. Counts only:
// no file, no folder, so it is safe on a shared screen. Pure.
import { countItems, type JobKind } from "./pick/job";

/** Anything quicker was over before the person had settled elsewhere. */
export const AWAY_MIN_MS = 10_000;

export interface AwayNote { name: "job.done" | "job.left"; data: { said: string }; fallback: { title: string; priority: "normal" | "high" } }

const DID: Record<JobKind | "add", string> = { move: "Moved", copy: "Copied", rename: "Renamed", trash: "Moved to Trash:", add: "Added" };

/** What to say of a job that did `done` of `total`, or null: Files was on screen, it was quick, or the person stopped it. */
export function awayNote(job: { kind: JobKind | "add"; done: number; total: number; undo?: boolean; stopped?: boolean }, away: boolean, tookMs: number): AwayNote | null {
  if (!away || job.stopped || tookMs < AWAY_MIN_MS || job.total < 1) return null;
  const all = job.done >= job.total;
  const said = `${!job.undo ? DID[job.kind] : job.kind === "copy" ? DID.trash : "Put back"} ${all ? countItems(job.total) : `${job.done} of ${countItems(job.total)}`}`;
  return { name: all ? "job.done" : "job.left", data: { said }, fallback: { title: said, priority: all ? "normal" : "high" } };
}

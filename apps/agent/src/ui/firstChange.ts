// Where a diff's first change stands in the file as it is now, for opening the file there. Pure.
import type { StepDiff } from "../core/types";
import { diffRows, hunkLine } from "./DiffView";

/** The line of the first added line, or the one that took a removed line's place; undefined when the diff shows no change. */
export function firstChangedLine(diff: Pick<StepDiff, "path"> & Partial<StepDiff>): number | undefined {
  let next = 1;
  for (const r of diffRows(diff)) {
    if (r.kind === "hunk") next = hunkLine(r.text) ?? next;
    else if (r.kind === "add") return r.newNo;
    else if (r.kind === "del") return Math.max(1, next);
    else if (r.newNo !== undefined) next = r.newNo + 1;
  }
  return undefined;
}

/** Whether the file is still there after the diff: one whose every line is gone was deleted (or is empty), so there is no line to open. */
export const leavesNothing = (unified: string | undefined) => /^@@ -\d+(?:,\d+)? \+0,0 @@/m.test(unified ?? "");

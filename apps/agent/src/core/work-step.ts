import type { Step } from "./types";

/** A step that is the agent's work: a tool step that is not a self-report. A report is never a work step; a rejected one counts only as a failure for the stuck-loop guard (stage 4, Ruling 22 and stage 5, Task 2). */
export const isWorkStep = (s: Pick<Step, "kind" | "virtualKind">): boolean => s.kind === "tool" && s.virtualKind !== "report";

export const workSteps = (run: { steps?: readonly Pick<Step, "kind" | "virtualKind">[] }): number => (run.steps ?? []).filter(isWorkStep).length;

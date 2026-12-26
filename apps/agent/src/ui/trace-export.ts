import { redactRun, secretsIn } from "../core/redact-run";
import type { Run } from "../core/types";

export function runTrace(run: Run): string {
  const { steps, segments, childJobs, bgTasks, ...metadata } = run;
  const records = [
    { type: "run", version: 1, ...metadata },
    ...steps.map((step) => ({ type: "step", ...step })),
    ...segments.map((segment) => ({ type: "segment", segment })),
    ...(childJobs ?? []).map((job) => ({ type: "child_job", ...job })),
    ...(bgTasks ?? []).map((task) => ({ type: "background_task", ...task })),
  ];
  const secrets = secretsIn(records);
  return records.map((row) => JSON.stringify(redactRun(row, secrets))).join("\n") + "\n";
}

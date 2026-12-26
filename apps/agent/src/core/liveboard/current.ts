import type { LiveBoardDoc } from "./types";

/** The step the Agent is on: where the cursor was put, else the first step under way. */
export function currentStep(doc: LiveBoardDoc): string | undefined {
  if (doc.focus && doc.steps.some((s) => s.id === doc.focus)) return doc.focus;
  return doc.steps.find((s) => s.status === "doing")?.id;
}

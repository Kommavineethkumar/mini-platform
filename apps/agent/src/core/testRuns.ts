// Runs of saved tests the person allowed in this chat (`testing.run.v1`, Labs in Tests): how each went, in the words Tests gave, and
// where the run is. The person was asked before every one by the host; nothing here starts one. Pure.
import type { Run } from "./types";

export const TESTS_APP = "dev.mini.testing";
export const TESTS_RUN = "testing.run.v1";
export interface TestRun { id: string; says: string; ok: boolean; collection: string }

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every run that finished, in order, the newest three. */
export function testRuns(run: Pick<Run, "steps">): TestRun[] {
  return run.steps.flatMap((s): TestRun[] => {
    if (s.action !== TESTS_RUN || s.status !== "ok" || !isRec(s.output)) return [];
    const { message, ok, open } = s.output, collection = isRec(open) && open.app === TESTS_APP && isRec(open.params) ? open.params.collection : undefined;
    return typeof message === "string" && typeof collection === "string" ? [{ id: s.id, says: message.replace(/\s+/g, " ").trim().slice(0, 400), ok: ok === true, collection }] : [];
  }).slice(-3);
}

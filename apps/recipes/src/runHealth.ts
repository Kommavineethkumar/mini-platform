// Is a recipe healthy? Said in words on its card and over its run history, from how its last runs went. Pure.
//
// A run that was tried again from the step that failed is not counted: the run that went on from it says how that ended. One the
// person stopped says nothing about the recipe, and one that waits for an answer is not over.
import { type RunRecord, runFailed } from "./core";
import { howItWent } from "./whyStopped";

export type Went = "ok" | "partial" | "error" | "waiting" | "stopped";
/** One run, as small as it is kept for the cards. */
export interface HealthRun { id: string; at: number; went: Went; /** 1-based: the step it stopped at. */ step?: number }
/** How many runs the word on a card goes by. */
export const HEALTH_RUNS = 10;

export function wentOf(r: Pick<RunRecord, "status" | "fail" | "stopped" | "steps" | "error">): Went {
  const s = howItWent(r);
  if (s === "waiting") return "waiting";
  if (r.stopped) return "stopped";
  // One that did some steps and then failed did not finish; partly done is one that left something out on purpose.
  return runFailed(r) || s === "error" ? "error" : s === "ok" || s === "handoff" ? "ok" : "partial";
}

export function healthRun(r: RunRecord): HealthRun & { of?: string } {
  const step = r.steps.findIndex((s) => (s.status === "error" || s.status === "denied") && !s.passedOver);
  return { id: r.id, at: r.at, went: wentOf(r), ...(step >= 0 ? { step: step + 1 } : {}), ...(r.retryOf ? { of: r.retryOf.id } : {}) };
}

/** How a recipe's runs went with this one among them, newest first. It stands in for the run it went on from. */
export function withRun(list: readonly HealthRun[] | undefined, { of, ...run }: HealthRun & { of?: string }): HealthRun[] {
  return [run, ...(Array.isArray(list) ? list : []).filter((r) => r?.id !== run.id && r?.id !== of)].sort((a, b) => b.at - a.at).slice(0, HEALTH_RUNS);
}

/** The same from kept runs. */
export const healthRuns = (runs: readonly RunRecord[]): HealthRun[] => {
  const over = new Set(runs.flatMap((r) => (r.retryOf ? [r.retryOf.id] : [])));
  return runs.filter((r) => !over.has(r.id) && !r.retriedBy && !r.missed && r.status !== "skipped").map((r) => { const { of: _of, ...h } = healthRun(r); return h; }).slice(0, HEALTH_RUNS);
};

export type HealthKind = "none" | "good" | "again" | "partial" | "failed" | "often" | "waiting";
export interface Health { kind: HealthKind; /** In words, short enough for a card. */ word: string; /** A sentence for its page. */ says: string; runs: HealthRun[] }

/** A recipe fails often when at least 3 of its last 10 runs did, and at least a third of them. */
export function healthOfRuns(runs: readonly HealthRun[]): Health {
  const all = [...runs].sort((a, b) => b.at - a.at).slice(0, HEALTH_RUNS), over = all.filter((r) => r.went !== "waiting" && r.went !== "stopped");
  const last = over[0], failed = over.filter((r) => r.went === "error").length, n = over.length;
  const out = (kind: HealthKind, word: string, says: string): Health => ({ kind, word, says, runs: all });
  if (all[0]?.went === "waiting") return out("waiting", "Waiting for you", "A run is waiting for your answer.");
  if (!last) return all.length ? out("none", "Stopped", "You stopped its last run.") : out("none", "Not run yet", "It has not run yet.");
  const failedWords = `${failed} of its last ${n} runs did not finish.`;
  if (failed >= 3 && failed * 3 >= n) return out("often", "Fails often", failedWords);
  if (last.went === "error") return out("failed", "Last run failed", last.step ? `Its last run stopped at step ${last.step}.` : "Its last run did not finish.");
  if (last.went === "partial") return out("partial", "Partly done", "Its last run did only some of its steps.");
  if (over[1]?.went === "error") return out("again", "Working again", "It worked the last time, after a run that did not finish.");
  return out("good", "Working", n === 1 ? "Its last run worked." : failed ? failedWords : over.some((r) => r.went === "partial") ? "Its last run worked." : `Its last ${n} runs worked.`);
}

const WENT: Record<Went, string> = { ok: "worked", partial: "partly done", error: "did not finish", waiting: "waiting for you", stopped: "stopped by you" };
export const wentWord = (w: Went): string => WENT[w];
/** The strip in words: "Last 8 runs: 6 worked, 2 did not finish". */
export function stripWords(runs: readonly HealthRun[]): string {
  const n = (w: Went) => runs.filter((r) => r.went === w).length;
  const parts = (Object.keys(WENT) as Went[]).filter((w) => n(w)).map((w) => `${n(w)} ${WENT[w]}`);
  return `${runs.length === 1 ? "Last run" : `Last ${runs.length} runs`}: ${runs.length === 1 && runs[0] ? WENT[runs[0].went] : parts.join(", ")}`;
}

// Every run of a recipe, in one place. `KEY.recent` and each routine's history hold the latest ones for the rows, the widgets and
// the sidebar; this is the whole of it, for "Run history" on a recipe's page (ui/RunHistory.tsx) and for the word on its card.
//
//   run-log:<recipe>   its runs, newest first, however they began. At most RUNS_KEPT, and at most LOG_BYTES: past that the
//                      oldest let go of what their steps gave. When a run was, how it went, how long each step took and why one
//                      failed always stay. The page says so (`keptWords`).
//   run-health         for each recipe how its last runs went (runHealth.ts), small enough to read for all cards at once.
//
// Secrets are left out and long answers are cut before a run comes here (`keptRecord`), and what an app gives only to the
// person's own runs was never in its record (privateReads.ts).
import type { WorkerCtx } from "@mini/sdk/worker";
import { type RunOutput, type RunRecord, KEY, slimOutput } from "./core";
import { keptAnswer } from "./asking";
import { safeOutput, safeWords } from "./keepSafe";
import { changeKv } from "./kvChange";
import { withoutDocuments } from "./readInside";
import { type HealthRun, healthRun, withRun } from "./runHealth";
import { lettingGo, withoutHint } from "./runHints";

/** The most runs kept for one recipe. */
export const RUNS_KEPT = 200;
/** Room for one recipe's runs with what their steps gave. */
const LOG_BYTES = 256_000;
/** What is kept of one step's answer, in characters. The latest runs keep more of it where they are shown first. */
const ANSWER_KEPT = 1000;
/** Recipes with a word on their card. */
const HEALTH_RECIPES = 300;

export const logKey = (recipeId: string): string => KEY.runLog + recipeId;
/** What `noteRecipeId` (noteRuns.ts) makes of a note's id, `n_…`. A recipe called "Note to self" has an id that begins with "note-" as well. */
const OF_NOTE = /^note-n-[a-z0-9]+$/;
/** A recipe note is not one of the recipes here: its runs are kept under the note. */
export const hasLog = (recipeId: string): boolean => !!recipeId && !OF_NOTE.test(recipeId);

/** A run as it is kept: without its hand-off, a document's words, a way back beside an answer or a secret, and with long answers cut. */
export function keptRecord(rec: RunRecord, outputMax?: number): RunRecord {
  const { handoff: _h, ...plain } = withoutDocuments(rec) as RunOutput;
  const safe = safeWords<RunRecord>(plain);
  return { ...safe, steps: safe.steps.map(keptAnswer).map((s) => (s.output === undefined ? s : { ...s, output: slimOutput(safeOutput(withoutHint(s.output)), outputMax) })) };
}

const isRun = (r: unknown): r is RunRecord => { const x = r as Partial<RunRecord> | null; return !!x && typeof x.id === "string" && typeof x.recipeId === "string" && Number.isFinite(x.at) && Array.isArray(x.steps); };
export const runsIn = (v: unknown): RunRecord[] => (Array.isArray(v) ? v.filter(isRun) : []);

/** What an old run keeps when there is no room for all of it. */
function facts(r: RunRecord): RunRecord {
  const { prompt: _p, text: _t, ...rest } = r;
  return { ...rest, short: true, steps: r.steps.map(({ output: _o, ...s }) => s) };
}
const sizeOf = (v: unknown): number => JSON.stringify(v)?.length ?? 0;

/** The log with this run in it: newest first, as many as are kept, the oldest without what their steps gave once there is no room. */
export function withInLog(list: readonly RunRecord[], run: RunRecord, room = LOG_BYTES): RunRecord[] {
  const rest = list.filter((r) => r.id !== run.id);
  const at = rest.findIndex((r) => r.at <= run.at);
  const all = [...rest.slice(0, at < 0 ? rest.length : at), run, ...(at < 0 ? [] : rest.slice(at))].slice(0, RUNS_KEPT);
  let used = 0;
  return all.map((r) => {
    if (r.short) return r;
    used += sizeOf(r);
    return used > room ? facts(r) : r;
  });
}

/** Is this a run of the recipe? Not a line that says one was missed, put off or skipped. */
const isOne = (r: RunRecord): boolean => hasLog(r.recipeId) && !r.missed && r.status !== "skipped";

/** Keep a run in its recipe's log, and how it went for its card. `run` is as `keptRecord` gives it. */
export async function logRun(ctx: WorkerCtx, run: RunRecord): Promise<void> {
  if (!isOne(run)) return;
  const slim: RunRecord = { ...run, steps: run.steps.map((s) => (s.output === undefined ? s : { ...s, output: slimOutput(s.output, ANSWER_KEPT) })) };
  await changeKv<RunRecord[]>(ctx, logKey(run.recipeId), (list) => lettingGo(withInLog(runsIn(list), slim), Date.now()));
  await noteHealth(ctx, run);
}

type Health = Record<string, HealthRun[]>;
const healthOf = (v: unknown): Health => (v && typeof v === "object" && !Array.isArray(v) ? (v as Health) : {});
async function noteHealth(ctx: WorkerCtx, run: RunRecord): Promise<void> {
  await changeKv<Health>(ctx, KEY.runHealth, (now) => {
    const all = healthOf(now), its = withRun(all[run.recipeId], healthRun(run));
    const next = { ...all, [run.recipeId]: its }, ids = Object.keys(next);
    if (ids.length <= HEALTH_RECIPES) return next;
    const oldest = ids.filter((id) => id !== run.recipeId).sort((a, b) => (next[a]?.[0]?.at ?? 0) - (next[b]?.[0]?.at ?? 0)).slice(0, ids.length - HEALTH_RECIPES);
    for (const id of oldest) delete next[id];
    return next;
  });
}

/** Change one kept run wherever it is kept. */
export async function changeRun(ctx: WorkerCtx, run: Pick<RunRecord, "id" | "recipeId" | "routineId">, to: (r: RunRecord) => RunRecord): Promise<void> {
  for (const key of [run.routineId ? KEY.history + run.routineId : KEY.recent, logKey(run.recipeId)]) {
    await changeKv<RunRecord[]>(ctx, key, (list) => (list?.some((r) => r?.id === run.id) ? list.map((r) => (r?.id === run.id ? to(r) : r)) : undefined));
  }
}

/** Every kept run of a recipe, newest first: its log, and the ones only the lists of the latest runs hold (kept before there was a log). Those lists hold more of a run, so theirs goes first. */
export function runsOf(recipeId: string, log: unknown, recent: unknown, histories: readonly (readonly RunRecord[])[]): RunRecord[] {
  const all = new Map<string, RunRecord>();
  for (const r of [...runsIn(recent), ...histories.flatMap(runsIn), ...runsIn(log)]) if (r.recipeId === recipeId && isOne(r) && !all.has(r.id)) all.set(r.id, r);
  return [...all.values()].sort((a, b) => b.at - a.at);
}

/** What the page says of how long runs stay. */
export const keptWords = (runs: readonly RunRecord[]): string =>
  `${runs.length >= RUNS_KEPT ? `The last ${RUNS_KEPT} runs are kept.` : `Every run is kept, up to the last ${RUNS_KEPT}.`}${runs.some((r) => r.short) ? " The oldest keep how they went, not what their steps gave." : ""}`;

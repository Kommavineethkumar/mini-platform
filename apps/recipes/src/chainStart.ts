// Starting what waits for a recipe that just finished (chain.ts), from the worker: through the host, as for any other event
// (eventStart.ts), so the first run never waits for the next one and each runs as the routine it is, with its own recipe's
// mode, steps and questions.
import { type AfterRef, MAX_IN_A_ROW, finishedHow, followersOf, gaveOf, waitsFor } from "./chain";
import { type Creator, type Recipe, type Routine, type RunRecord, newId } from "./core";
import type { SentEvent } from "./eventStart";
import { FINISHED, fillFor } from "./events";

/** Why a run may start what waits for it: whose it is, and what came before. */
export interface Then { by: Creator; chain?: ChainSoFar; root?: string; /** The run is the person's own (teamSteps.ts). */ own?: true }
/** How a chain got here: the routines that ran in it, and what it began with when that was an event. */
export interface ChainSoFar { ran: string[]; count: number; root?: string; first: { title: string; runId: string }; /** Every run so far was the person's own. */ own?: true }

export interface NextDeps {
  routines(): Promise<Routine[]>;
  recipe(id: string): Promise<Recipe | undefined>;
  /** Not again within its cooldown. */
  claim(r: Routine): Promise<boolean>;
  start(id: string, sent: SentEvent): Promise<unknown>;
  /** Keep a run that did not happen, with why. */
  keep(id: string, run: RunRecord): Promise<unknown>;
  log(...x: unknown[]): void;
}

const LEFT_OUT = { again: "It already ran in this chain, so it did not run again.", long: `${MAX_IN_A_ROW} recipes ran in a row, which is the most, so this one did not run.` };

/**
 * Start each routine that waits for this run, and say which ones began (kept with the run, for its undo). `chain`: what came
 * before it, absent when it is the first. Never fails the run that finished.
 */
export async function startNext(d: NextDeps, run: RunRecord, recipe: Recipe, values: Readonly<Record<string, string>>, o: Then & { routineId?: string }): Promise<{ id: string; label: string }[]> {
  const began: { id: string; label: string }[] = [];
  const how = finishedHow(run);
  if (!how) return began;
  try {
    const waiting = followersOf(await d.routines(), { recipeId: recipe.id, ...(o.routineId ? { routineId: o.routineId } : {}) });
    const count = (o.chain?.count ?? 1) + 1;
    const ran = [...(o.chain?.ran ?? []), ...(o.routineId ? [o.routineId] : [])];
    const root = o.chain?.root ?? o.root;
    for (const r of waiting) {
      try {
        const after = waitsFor(r) as AfterRef;
        if (!r.enabled || (how === "failed" && !after.evenIfFailed)) continue;
        const not = ran.includes(r.id) ? LEFT_OUT.again : count > MAX_IN_A_ROW ? LEFT_OUT.long : undefined;
        if (not) {
          await d.keep(r.id, { id: newId("run"), recipeId: r.recipeId, routineId: r.id, at: Date.now(), durationMs: 0, via: "manual", event: FINISHED, status: "skipped", summary: not, steps: [] });
          continue;
        }
        if (!(await d.claim(r))) continue;
        // Only what this one's answers use goes along, beside the name and how it went.
        const next = await d.recipe(r.recipeId);
        const gave = gaveOf(run, recipe, values);
        const uses = new Set(Object.values(next ? fillFor(FINISHED, next.inputs, r.eventInputs) : {}));
        const payload = { recipe: recipe.title, worked: how === "worked", ...Object.fromEntries(Object.entries(gave).filter(([k]) => uses.has(k))) };
        const sent: SentEvent = { event: FINISHED, payload, from: "app:dev.mini.recipes", by: o.by, at: Date.now(), chain: { ran, count, ...(root ? { root } : {}), ...(o.own ? { own: true as const } : {}), first: { title: recipe.title, runId: run.id } } };
        if ((await d.start(r.id, sent)) !== "busy") began.push({ id: r.id, label: r.label });
      } catch (e) { d.log("not started after a recipe", r.id, (e as Error)?.message); }
    }
  } catch (e) { d.log("what follows a recipe was not started", (e as Error)?.message); }
  return began;
}

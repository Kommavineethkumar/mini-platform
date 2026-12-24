// "Run the next 10": a step that goes through a list does at most 50 things in a run (stepEach.ts), and running the recipe again
// would do the same 50. So a run that left some out keeps a mark of each thing it tried, and a run that goes on from it
// (`next` of `recipes.run.v1`, on the person's press) leaves those out, whatever the list holds by then.
//
// A mark says nothing about the thing: it is a short sum of its id, path or address, else of all of it. Pure.
import type { RunRecord, StepResult } from "./core";
import { keptOutput } from "./runDiff";

/** Marks kept for one step, over all the runs that went on from each other. Past it, no more is offered. */
const SEEN_MAX = 500;

export function markOfThing(item: unknown): string {
  const o = typeof item === "object" && item !== null ? (item as Record<string, unknown>) : {};
  const own = ["id", "path", "url"].map((k) => o[k]).find((v) => typeof v === "string" && v);
  const s = typeof item === "string" ? item : own !== undefined ? String(own) : JSON.stringify(item) ?? "";
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c ^ (a >>> 13), 0x01000193); }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

/** The things in `list` that are not among `seen`; one that was tried once and is there twice stays once. */
export function notSeen(list: readonly unknown[], seen: readonly string[] | undefined): unknown[] {
  if (!seen?.length) return [...list];
  const had = new Map<string, number>();
  for (const m of seen) had.set(m, (had.get(m) ?? 0) + 1);
  return list.filter((x) => { const m = markOfThing(x), n = had.get(m) ?? 0; if (n) had.set(m, n - 1); return !n; });
}

/** A run as it is kept: the marks only when a step left something out, for every step that went through a list. */
export function withRest<T extends { steps: StepResult[] }>(run: T): T {
  const goesOn = run.steps.some((s) => s.times?.left) && run.steps.every((s) => (s.times?.seen?.length ?? 0) <= SEEN_MAX);
  if (goesOn || !run.steps.some((s) => s.times?.seen)) return run;
  return { ...run, steps: run.steps.map((s) => { if (!s.times?.seen) return s; const { seen: _s, left: _l, ...times } = s.times; return { ...s, times }; }) };
}

/**
 * What a step gave in the run this one goes on from, for one that changed something ahead of the list it left unfinished: the
 * folder it made is used again, not made twice. Undefined: it runs. `value` is null for a step that gave nothing.
 */
export function madeBefore(next: Pick<RunRecord, "steps"> | undefined, index: number, step: { action: string; each?: string }): { value: unknown } | undefined {
  const was = next?.steps[index], list = next?.steps.findIndex((s) => s.times?.left) ?? -1;
  if (!was || step.each || index >= list || was.status !== "ok" || was.action !== step.action) return undefined;
  const { value, cut } = keptOutput(was.output);
  return cut ? undefined : { value: value ?? null };
}

/** How many things a run that goes on from this one would do first: the most any of its steps left out, 50 at a time. 0: it left none. */
export const restOf = (run: Pick<RunRecord, "steps" | "status" | "stopped">, most: number): number =>
  Math.min(most, Math.max(0, ...run.steps.map((s) => (s.times?.seen ? s.times.left ?? 0 : 0))));

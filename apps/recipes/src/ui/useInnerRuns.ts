// The runs of other recipes that a run's steps asked for (../innerRuns.ts), as they are kept now, for what shows or undoes the
// run. Undefined while they are read: what the run did is not known until then. A run that ran no other recipe has none, at once.
import { useEffect, useState } from "preact/hooks";
import type { Recipe, RunRecord } from "../core";
import { hasInner, innerRunsOf } from "../innerRuns";
import { runsOthers } from "../runsAnother";
import { api } from "./api";

export type InnerRuns = ReadonlyMap<string, RunRecord>;
const NONE: InnerRuns = new Map();

/** `again`: read them afresh when this changes. */
export function useInnerRuns(runs: readonly RunRecord[], again?: unknown): InnerRuns | undefined {
  const outer = runs.filter(hasInner), key = outer.map((r) => r.id).join(" ");
  const [got, setGot] = useState<{ key: string; runs: InnerRuns } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    void innerRunsOf(outer, api.fresh).catch(() => NONE).then((found) => { if (live) setGot({ key, runs: found }); });
    return () => { live = false; };
  }, [key, again]);
  return !key ? NONE : got?.key === key ? got.runs : undefined;
}

export type OtherRecipes = ReadonlyMap<string, Recipe>;
const NO_OTHERS: OtherRecipes = new Map();
/** Every recipe by its id, for one with a step that runs another. Undefined while they are read; none, at once, for one that runs no other. */
export function useOtherRecipes(recipe: Recipe): OtherRecipes | undefined {
  const needs = runsOthers(recipe);
  const [got, setGot] = useState<OtherRecipes | undefined>(undefined);
  useEffect(() => {
    if (!needs) return;
    let live = true;
    void api.allRecipes().then((all) => new Map(all.map((r) => [r.id, r])), () => NO_OTHERS).then((all) => { if (live) setGot(all); });
    return () => { live = false; };
  }, [needs, recipe]);
  return needs ? got : NO_OTHERS;
}
/** The same for a preview, read once when a step needs it. */
export function findOther(): (id: string) => Promise<Recipe | undefined> {
  let all: Promise<Recipe[]> | undefined;
  return async (id) => { all ??= api.allRecipes(); return (await all).find((r) => r.id === id); };
}

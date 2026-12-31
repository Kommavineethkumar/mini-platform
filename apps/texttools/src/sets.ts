// Steps a person saved under a name, to run them again on another text. Pure; the worker keeps them.
import { type Step, STEPS_MAX, stepProblem, stepTitle } from "./core";

export interface StepSet { id: string; name: string; steps: Step[]; /** When it was saved, for the order of the list. */ at: number }
export const SETS_MAX = 60;
export const SET_NAME_MAX = 60;

export const cleanName = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
export function nameProblem(name: string, others: readonly StepSet[]): string | null {
  if (!name) return "Give the steps a name.";
  if ([...name].length > SET_NAME_MAX) return `Use a name of at most ${SET_NAME_MAX} characters.`;
  const same = others.find((s) => fold(s.name) === fold(name));
  return same ? `You already have steps called “${same.name}”. Choose another name.` : null;
}
/** A step without what says nothing, so that two that do the same are the same. */
const bare = (s: Step): Step => ({ do: s.do, ...(s.do === "keep" || s.do === "replace" || s.do === "add" ? { find: s.find ?? "", ...(s.do !== "keep" ? { with: s.with ?? "" } : {}), ...(s.wholeWords ? { wholeWords: true } : {}) } : {}) });
export const sameSteps = (a: readonly Step[], b: readonly Step[]): boolean => JSON.stringify(a.map(bare)) === JSON.stringify(b.map(bare));
/** "Tidy spaces, Sort A to Z and 2 more". */
export function stepsLine(steps: readonly Step[], shown = 3): string {
  const all = steps.map(stepTitle), more = all.length - shown;
  return more > 1 ? `${all.slice(0, shown).join(", ")} and ${more} more` : all.join(", ");
}
/** A name to begin with: what the first step does. */
export const nameFor = (steps: readonly Step[]): string => [...stepsLine(steps, 2)].slice(0, SET_NAME_MAX).join("");

/** A stored value as a set, or null when it is none. A step this version does not know is left out. */
export function readSet(value: unknown): StepSet | null {
  const v = value as Partial<StepSet> | null;
  if (!v || typeof v !== "object" || typeof v.id !== "string" || !v.id || !cleanName(v.name) || !Array.isArray(v.steps)) return null;
  const steps = v.steps.filter((s): s is Step => typeof s === "object" && s !== null && !stepProblem(s as Step)).slice(0, STEPS_MAX);
  return steps.length ? { id: v.id, name: cleanName(v.name), steps, at: Number(v.at) || 0 } : null;
}
export const newestFirst = (a: StepSet, b: StepSet): number => b.at - a.at || a.name.localeCompare(b.name);
export function searchSets(all: readonly StepSet[], query: string): StepSet[] {
  const wanted = fold(query).split(/\s+/).filter(Boolean);
  return all.filter((s) => { const hay = fold(`${s.name} ${s.steps.map(stepTitle).join(" ")}`); return wanted.every((w) => hay.includes(w)); });
}
/** The set someone names, by its id or its name. A sentence when none fits, or more than one. */
export function findSet(all: readonly StepSet[], which: unknown): StepSet | string {
  const want = fold(cleanName(which)), hit = all.find((s) => s.id === which) ?? all.find((s) => fold(s.name) === want);
  if (hit) return hit;
  const near = want ? all.filter((s) => fold(s.name).includes(want)) : [], [only] = near;
  if (only && near.length === 1) return only;
  return near.length ? `Several fit: ${near.slice(0, 5).map((s) => `“${s.name}”`).join(", ")}. Give the whole name.` : `No saved steps are called “${cleanName(which).slice(0, SET_NAME_MAX)}”.${all.length ? ` There are: ${all.slice(0, 8).map((s) => `“${s.name}”`).join(", ")}.` : " None are saved yet."}`;
}

// What the Agent just did, as a recipe that does it without the Agent (the Agent's "Keep steps as a recipe…"): it opens this
// app with `params.fromRun`, which starts the editor with those steps, unsaved. What arrives may come from any app, so it is
// checked as any draft is (`validateRecipe`) and anything else in it is dropped. What a run may do is said here, never there:
// a step that reaches outside Mini or deletes asks first at every run, as with an idea (ideas.ts). Pure.
import { BOT_TRIGGER, type Recipe, type SideEffect, slugify, validateRecipe } from "./core";
import type { RecipeForm } from "./ui/Editor";
import { type ListedChoice, canBeStep, sayOf } from "./stepChoices";

const CATEGORY: Record<string, Recipe["category"]> = { "dev.mini.notes": "notes", "dev.mini.browser": "browser", "dev.mini.teamboard": "team", "dev.mini.editor": "developer" };
export type RunLeft = "pages" | "terminal" | "helper";
const LEFT: Readonly<Record<RunLeft, string>> = { pages: "what it pressed and typed in web pages", terminal: "the commands it ran", helper: "the work it gave to another agent" };

/** What the editor says above the form. The steps count from 1. */
export interface RunNote { /** What a run asks for, and what it starts with. */ asks: { label: string; value: string }[]; left: string[]; wrote: number[]; dated: number[]; confirm: number[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** A day written out, or a moment as a number: it does not move with the day it runs on. */
const dated = (v: unknown): boolean => (typeof v === "string" ? /(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/.test(v) : typeof v === "number" ? v > 1.5e12 && v < 4e12 : typeof v === "object" && v !== null && Object.values(v).some(dated));

/** Is this what the Agent sends? */
export const isFromRun = (raw: unknown): boolean => isObj(raw) && list(raw.steps).length > 0;

/** The editor's form for it, or a plain reason it can't be one. */
export function fromRun(raw: unknown, actions: readonly ListedChoice[]): { form: RecipeForm; note: RunNote } | string {
  if (!isObj(raw)) return "There are no steps to keep.";
  const steps = list(raw.steps).filter(isObj).map((s) => ({ action: s.action, input: s.input, info: actions.find((a) => a.id === s.action) }));
  const missing = steps.find((s) => !s.info || s.action === BOT_TRIGGER || !canBeStep(s.info, []));
  if (!steps.length || missing) return "One of these steps can’t be part of a recipe here.";
  const sides = steps.map((s): SideEffect => s.info?.sideEffect ?? "external");
  const asks = (n: number) => sides[n] === "external" || sides[n] === "destructive";
  const title = typeof raw.title === "string" ? raw.title.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  const kinds = new Set(steps.map((s) => CATEGORY[s.info?.appId ?? ""] ?? "other"));
  let r: Recipe;
  try {
    r = validateRecipe({
      id: slugify(title), title: title || "What the Agent did", category: kinds.size === 1 ? [...kinds][0] : "other",
      // Steps that reach outside only run in Full; each of them asks first, on every run.
      mode: sides.some((_, n) => asks(n)) ? "full" : "ask",
      inputs: list(raw.inputs), actions: [...new Set(steps.map((s) => s.action))],
      steps: steps.map((s, n) => ({ action: s.action, input: s.input, label: s.info && sayOf(s.info), ...(asks(n) ? { ask: true } : {}) })),
    }, (id) => actions.find((a) => a.id === id)?.sideEffect);
  } catch (e) { return (e as Error).message; }
  const at = (test: (input: unknown, n: number) => boolean) => r.steps.flatMap((s, n) => (test(s.input, n) ? [n + 1] : []));
  return {
    form: {
      title, description: "", icon: r.icon, category: r.category, mode: r.mode, prompt: "", picked: r.actions,
      inputs: r.inputs.map((i) => ({ ...i, optionsText: (i.options ?? []).join(", ") })),
      steps: r.steps.map((s) => ({ action: s.action, label: s.label ?? "", input: JSON.stringify(s.input ?? {}, null, 2), ...(s.ask ? { ask: true } : {}) })),
    },
    note: {
      asks: r.inputs.map((i) => ({ label: i.label, value: (i.default ?? "").replace(/\s+/g, " ").slice(0, 60) })), left: (Object.keys(LEFT) as RunLeft[]).filter((k) => list(raw.left).includes(k)).map((k) => LEFT[k]),
      wrote: at((_, n) => list(raw.wrote).includes(n + 1)), dated: at(dated), confirm: at((_, n) => asks(n)),
    },
  };
}

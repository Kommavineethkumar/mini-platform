// The actions, for the Agent, the launcher and the view. Nothing of a text is stored, except where the person turned on
// "Keep my text here".
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import type { LauncherAnswer } from "@mini/types";
import { compare, comparedLine, type Kind } from "./compare";
import { change, type Step, STEP_NAMES, stepProblem, STEPS_MAX, stepTitle, TEXT_MAX } from "./core";
import { count, countLine, type Counts, num, readingTime } from "./count";

const APP = "dev.mini.texttools", KEPT = "kept", CHANGES_MAX = 200;
export interface Kept { keep: boolean; text: string; steps: Step[] }
export type Actions = {
  "texttools.change.v1": { input: { text: string; steps: Step[] }; output: { text: string; changed: boolean; steps: string[] } };
  "texttools.count.v1": { input: { text: string }; output: Counts & { summary: string } };
  "texttools.compare.v1": { input: { before: string; after: string }; output: { summary: string; same: boolean; added: number; removed: number; changes: { kind: Kind; text: string }[]; more: number } };
  "texttools.kept.get.v1": { input: Record<string, never>; output: Kept };
  "texttools.kept.set.v1": { input: { keep: boolean; text?: string; steps?: Step[] }; output: { keep: boolean } };
  "texttools.launcher.count.v1": { input: { text?: string; query?: string }; output: LauncherAnswer };
};

class Refusal extends Error { constructor(message: string, readonly code = "invalid_input") { super(message); this.name = "Refusal"; } }

function textIn(v: unknown, what = "a text"): string {
  if (typeof v !== "string") throw new Refusal(`Give ${what}.`);
  if (v.length > TEXT_MAX) throw new Refusal(`This text is longer than ${num(TEXT_MAX)} characters. Give it in parts, or open Text tools and paste it there.`);
  return v;
}
function stepsIn(v: unknown): Step[] {
  if (!Array.isArray(v)) throw new Refusal("Give the steps as a list.");
  if (v.length > STEPS_MAX) throw new Refusal(`Give at most ${STEPS_MAX} steps at a time.`);
  return v.map((x) => {
    const s = (x ?? {}) as Partial<Step>, text = (y: unknown) => (typeof y === "string" ? y : undefined);
    const step: Step = { do: s.do as Step["do"] }, find = text(s.find), put = text(s.with);
    if (find !== undefined) step.find = find;
    if (put !== undefined) step.with = put;
    if (s.wholeWords === true) step.wholeWords = true;
    const problem = stepProblem(step);
    if (problem) throw new Refusal(problem);
    return step;
  });
}
/** A kept text is the person's own: only this app's view reads and writes it. */
function onlyHere(ctx: WorkerCtx): void {
  if (!(ctx.actor.kind === "app" && ctx.actor.appId === APP) || ctx.task) throw new Refusal("Only the person can open the text they keep, in Text tools.", "forbidden");
}
const isStep = (v: unknown): v is Step => typeof v === "object" && v !== null && STEP_NAMES.includes((v as Step).do) && !stepProblem(v as Step);

export default defineWorker<Actions>({
  async "texttools.change.v1"(input) {
    const text = textIn(input?.text), steps = stepsIn(input?.steps);
    if (!steps.length) throw new Refusal(`Give at least one step. The steps are: ${STEP_NAMES.join(", ")}.`);
    const out = change(text, steps);
    return { text: out, changed: out !== text, steps: steps.map(stepTitle) };
  },

  async "texttools.count.v1"(input) {
    const c = count(textIn(input?.text));
    return { ...c, summary: countLine(c) };
  },

  async "texttools.compare.v1"(input) {
    const c = compare(textIn(input?.before, "the text before"), textIn(input?.after, "the text after"));
    const changes = c.parts.filter((p) => p.kind !== "same");
    return { summary: comparedLine(c), same: !changes.length, added: c.added, removed: c.removed, changes: changes.slice(0, CHANGES_MAX), more: Math.max(0, changes.length - CHANGES_MAX) };
  },

  async "texttools.kept.get.v1"(_input, ctx) {
    onlyHere(ctx);
    const { value } = (await ctx.cap("storage.kv", "get", { key: KEPT })) as { value?: { text?: unknown; steps?: unknown } | null };
    if (!value || typeof value.text !== "string") return { keep: false, text: "", steps: [] };
    return { keep: true, text: value.text, steps: (Array.isArray(value.steps) ? value.steps : []).filter(isStep).slice(0, STEPS_MAX) };
  },

  async "texttools.kept.set.v1"(input, ctx) {
    onlyHere(ctx);
    if (input?.keep !== true) { await ctx.cap("storage.kv", "delete", { key: KEPT }); return { keep: false }; }
    const text = input.text ?? "";
    if (typeof text !== "string" || text.length > TEXT_MAX) throw new Refusal(`Only a text under ${num(TEXT_MAX)} characters can be kept here.`);
    await ctx.cap("storage.kv", "set", { key: KEPT, value: { v: 1, text, steps: stepsIn(input.steps ?? []) } });
    return { keep: true };
  },

  async "texttools.launcher.count.v1"(input) {
    const text = textIn(input?.text || input?.query || ""), c = count(text);
    return {
      screen: "detail", heading: c.words === 1 ? "1 word" : `${num(c.words)} words`,
      facts: [
        { label: "Characters", value: num(c.characters) }, { label: "Sentences", value: num(c.sentences) }, { label: "Reading", value: readingTime(c) },
        ...(c.longest.length ? [{ label: "Longest words", value: c.longest.slice(0, 3).join(", ").slice(0, 200) }] : []),
      ],
      actions: [{ do: "open", title: "Open in Text tools", view: "main", ...(text.length <= 3000 ? { params: { text } } : {}) }, { do: "copy", title: "Copy the count", text: countLine(c) }],
    };
  },
});

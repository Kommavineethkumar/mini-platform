// The actions, for the Agent, the launcher and the view. Nothing of a text is stored, except where the person turned on
// "Keep my text here".
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { isStill, leftAs } from "@mini/sdk/undo";
import type { LauncherAnswer } from "@mini/types";
import { compare, comparedLine, type Kind } from "./compare";
import { change, type Step, STEP_NAMES, stepProblem, STEPS_MAX, stepTitle, TEXT_MAX } from "./core";
import { count, countLine, type Counts, num, readingTime } from "./count";
import { cleanName, findSet, nameProblem, newestFirst, readSet, sameSteps, searchSets, SETS_MAX, type StepSet, stepsLine } from "./sets";

const APP = "dev.mini.texttools", KEPT = "kept", SET = "set:", CHANGES_MAX = 200, SCREEN_ROWS = 60, TRIES = 5;
export interface Undo { action: string; input: Record<string, unknown>; title: string }
export interface Kept { keep: boolean; text: string; steps: Step[] }
export type Actions = {
  "texttools.change.v1": { input: { text: string; steps?: Step[]; /** The name or id of saved steps, in place of `steps`. */ saved?: string }; output: { text: string; changed: boolean; steps: string[] } };
  "texttools.count.v1": { input: { text: string }; output: Counts & { summary: string } };
  "texttools.compare.v1": { input: { before: string; after: string }; output: { summary: string; same: boolean; added: number; removed: number; changes: { kind: Kind; text: string }[]; more: number } };
  "texttools.sets.list.v1": { input: { query?: string }; output: { summary: string; sets: StepSet[] } };
  "texttools.sets.save.v1": { input: { name?: string; steps?: Step[]; id?: string; expected?: Record<string, unknown> }; output: { set: StepSet; undo: Undo } };
  "texttools.sets.delete.v1": { input: { id?: string; name?: string }; output: { name: string; undo: Undo } };
  "texttools.launcher.sets.v1": { input: { query?: string }; output: LauncherAnswer };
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

const rawSets = async (ctx: WorkerCtx): Promise<{ key: string; value: unknown }[]> => ((await ctx.cap("storage.kv", "getPrefix", { prefix: SET, limit: 500 })) as { entries: { key: string; value: unknown }[] }).entries;
const readSets = (raw: readonly { value: unknown }[]): StepSet[] => raw.flatMap((e) => readSet(e.value) ?? []).sort(newestFirst);
const setsOf = async (ctx: WorkerCtx): Promise<StepSet[]> => readSets(await rawSets(ctx));
async function setNamed(ctx: WorkerCtx, which: unknown): Promise<StepSet> {
  const found = findSet(await setsOf(ctx), which);
  if (typeof found === "string") throw new Refusal(found, "not_found");
  return found;
}
const newId = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export default defineWorker<Actions>({
  async "texttools.change.v1"(input, ctx) {
    const text = textIn(input?.text), steps = input?.saved ? (await setNamed(ctx, input.saved)).steps : stepsIn(input?.steps);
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

  async "texttools.sets.list.v1"(input, ctx) {
    const all = await setsOf(ctx);
    return { summary: all.length ? `${num(all.length)} saved ${all.length === 1 ? "set" : "sets"} of steps` : "No saved steps yet", sets: searchSets(all, typeof input?.query === "string" ? input.query : "") };
  },

  /** With an id it changes that one, and only what is given; one that was deleted comes back whole, which is how a delete is undone. */
  async "texttools.sets.save.v1"(input, ctx) {
    for (let n = 0; n < TRIES; n++) {
      const raw = await rawSets(ctx), all = readSets(raw), id = typeof input?.id === "string" && /^[a-z\d]{4,40}$/.test(input.id) ? input.id : "", old = id ? all.find((s) => s.id === id) : undefined;
      // One that is gone comes back only whole; a new name or new steps alone were meant for what is not there.
      if (input?.id && (!id || (!old && (input.name === undefined || input.steps === undefined)))) throw new Refusal("These steps are not saved any more.", "not_found");
      if (old && !isStill(input?.expected, { name: old.name, steps: old.steps })) throw new Refusal(`“${old.name}” was changed again since, so it was left as it is.`, "conflict");
      const name = input?.name === undefined && old ? old.name : cleanName(input?.name), steps = input?.steps === undefined && old ? old.steps : stepsIn(input?.steps);
      if (!steps.length) throw new Refusal("Give at least one step to save.");
      const wrong = nameProblem(name, all.filter((s) => s.id !== id));
      if (wrong) throw new Refusal(wrong);
      if (!old && all.length >= SETS_MAX) throw new Refusal(`There is room for ${SETS_MAX} saved sets of steps. Delete one you no longer need.`, "conflict");
      const set: StepSet = { id: id || newId(), name, steps, at: old?.at ?? Date.now() };
      // Steps that were not changed stay as they are stored, also one that this version does not know. Somebody quicker is read again, never written over.
      const key = SET + set.id, there = raw.find((e) => e.key === key), was = old ? there?.value as { steps: unknown[] } : undefined;
      const value = { v: 1, ...was, ...set, ...(was && old && sameSteps(old.steps, steps) ? { steps: was.steps } : {}) };
      if (!((await ctx.cap("storage.kv", "compareExchangeMany", { checks: { [key]: there ? { present: true, value: there.value } : { present: false } }, entries: { [key]: value }, deleteKeys: [] })) as { swapped: boolean }).swapped) continue;
      return { set, undo: old ? { action: "texttools.sets.save.v1", input: { id: old.id, name: old.name, steps: old.steps, expected: leftAs({ name, steps }) }, title: `Put “${old.name}” back as it was` } : { action: "texttools.sets.delete.v1", input: { id: set.id }, title: `Delete “${name}”` } };
    }
    throw new Refusal("These steps are being changed somewhere else. Try again in a moment.", "conflict");
  },

  async "texttools.sets.delete.v1"(input, ctx) {
    const set = await setNamed(ctx, input?.id ?? input?.name);
    await ctx.cap("storage.kv", "delete", { key: SET + set.id });
    return { name: set.name, undo: { action: "texttools.sets.save.v1", input: { id: set.id, name: set.name, steps: set.steps }, title: `Bring back “${set.name}”` } };
  },

  async "texttools.launcher.sets.v1"(input, ctx) {
    const all = await setsOf(ctx);
    return {
      screen: "list", search: "app", placeholder: "Name of saved steps",
      items: searchSets(all, typeof input?.query === "string" ? input.query : "").slice(0, SCREEN_ROWS).map((s) => ({
        id: s.id, title: s.name, subtitle: stepsLine(s.steps), icon: "edit", actions: [{ title: "Use these steps", icon: "edit", do: "open", view: "main", params: { set: s.id } }],
      })),
      empty: all.length ? { title: "Nothing fits", text: "Try part of the name." } : { title: "No saved steps yet", text: "In Text tools, put some steps together and press Save these steps." },
    };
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

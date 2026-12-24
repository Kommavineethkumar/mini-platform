// One step of a recipe in the editor: what it does, what it is given, and its place among the others. Which steps there are
// and in what order is `useSteps`; the rules for what happens to a step's use of another one's result are ../stepOrder.ts.
import { Field, Checkbox, IconButton, Select } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type RecipeInput, STEP_EVENT } from "../core";
import { type FieldProblem, carryOver, fieldProblem, fieldsOf, offersFor, readInput, refProblems } from "../stepFields";
import { answerSchema, isQuestion, questionName } from "../question";
import { listsBefore } from "../stepEach";
import { type Change, orderAfter, reorder } from "../stepOrder";
import { type StepWhen, whenAsks, withNumber, withWords } from "../stepEach";
import { type WordsFor, pathProblem, pathsIn } from "../stepWords";
import { whenProblem } from "../whenCheck";
import { BotPicker } from "./BotPicker";
import type { BotDraft, StepDraft } from "./Editor";
import { QuestionStep } from "./QuestionStep";
import { StepFields } from "./StepFields";
import type { ActionInfo } from "./api";

export const MAX_STEPS = 10;

/** What stands in the way of saving, and at which step and field. */
export class StepError extends Error {
  constructor(readonly at: number, readonly key: string | undefined, message: string, readonly field?: FieldProblem) { super(message); }
}

type Kind = Change["kind"];
const DONE: Record<Kind, (n: number) => string> = {
  up: (n) => `Step ${n} is now step ${n - 1}.`, down: (n) => `Step ${n} is now step ${n + 1}.`,
  copy: (n) => `Step ${n} is duplicated as step ${n + 1}.`, remove: (n) => `Step ${n} is removed.`,
};

/**
 * The steps being edited. Each has an id for as long as the editor is open, so a step keeps its fields, and what is open in
 * it, when it moves. `prompt` reads and `setPrompt` writes the agent's text, which may use the steps' results too.
 */
export function useSteps(start: StepDraft[], prompt: () => string, setPrompt: (text: string) => void) {
  const made = useRef(0);
  const newKey = () => `s${++made.current}`;
  const [list, paint] = useState(() => ({ steps: start, keys: start.map(newKey) }));
  // Presses can come faster than paints: each goes on from what the one before it left.
  const now = useRef(list);
  const put = (next: typeof list) => { now.current = next; paint(next); };
  const [said, setSaid] = useState("");
  const goTo = useRef<{ key?: string | undefined; act?: Kind }>();
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const to = goTo.current;
    if (!to) return;
    goTo.current = undefined;
    const card = [...box.current?.querySelectorAll<HTMLElement>("[data-step]") ?? []].find((c) => c.dataset.step === to.key);
    // The button that was pressed, where the step is now; at the top or the bottom that one is off, so the other.
    const same = to.act && [to.act, to.act === "up" ? "down" : "up"].map((a) => card?.querySelector<HTMLButtonElement>(`[data-act="${a}"] button`)).find((b) => b && !b.disabled);
    const el = same || card?.querySelector<HTMLElement>("select, button") || box.current?.querySelector<HTMLElement>("[data-add] button:not(:disabled)");
    el?.focus();
    el?.scrollIntoView?.({ block: "nearest" }); // a button that kept the focus through the move is not brought back into sight by it
  }, [list]);
  return {
    ...list, box, said,
    /** Go to what a save stopped at: the field, or the text or the action when it is not about one. */
    show(e: StepError) {
      setTimeout(() => {
        const card = box.current?.querySelectorAll<HTMLElement>("[data-step]")[e.at];
        const inField = e.key !== undefined ? card?.querySelector(`[data-field="${CSS.escape(e.key)}"]`) : null;
        const el = inField?.querySelector<HTMLElement>("textarea, select") ?? inField?.querySelector<HTMLElement>("button") ?? card?.querySelector<HTMLElement>("[aria-invalid]") ?? card?.querySelector<HTMLElement>("select");
        for (let d = el?.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
        el?.focus();
      }, 0);
    },
    /** Other steps altogether, as an earlier version of the recipe had them. */
    replace(steps: StepDraft[]) { setSaid(""); put({ steps, keys: steps.map(newKey) }); },
    patch(key: string, patch: Partial<StepDraft>) {
      const { steps, keys } = now.current;
      put({ keys, steps: steps.map((s, i) => (keys[i] === key ? { ...s, ...patch } : s)) });
    },
    patchBot(key: string, patch: Partial<BotDraft>) {
      const { steps, keys } = now.current;
      put({ keys, steps: steps.map((s, i) => (keys[i] === key && s.bot ? { ...s, bot: { ...s.bot, ...patch } } : s)) });
    },
    add(step: StepDraft) {
      const { steps, keys } = now.current;
      if (steps.length >= MAX_STEPS) return;
      const key = newKey();
      goTo.current = { key }; // it is the last one, often out of sight
      put({ steps: [...steps, step], keys: [...keys, key] });
    },
    change(kind: Kind, key: string) {
      const { steps, keys } = now.current;
      const at = keys.indexOf(key), order = orderAfter(steps.length, { kind, at });
      if (!order || order.length > MAX_STEPS) return;
      const next = reorder(steps, prompt(), order);
      const nextKeys = order.map((old, i) => (order.indexOf(old) === i ? keys[old] : undefined) ?? newKey());
      goTo.current = kind === "remove" ? { key: nextKeys[Math.min(at, nextKeys.length - 1)] } : kind === "copy" ? { key: nextKeys[at + 1] } : { key, act: kind };
      put({ steps: next.steps, keys: nextKeys });
      if (next.prompt !== prompt()) setPrompt(next.prompt);
      const short = next.steps.flatMap((s, i) => (stepRefs([s.input, s.bot?.extra, s.each, ...whenAsks(s.when)], i, next.steps.length).length ? [i + 1] : []));
      setSaid([DONE[kind](at + 1), ...short.map((n) => `Step ${n} uses a result it can’t have.`)].join(" "));
    },
  };
}
/** Templates in `v` that use a step which gives nothing at this place. */
const stepRefs = (v: unknown, at: number, count: number) => pathsIn(v).filter((p) => p.startsWith("steps.") && pathProblem(p, at, { inputs: [], steps: Array<string>(count).fill("") }));

export type Steps = ReturnType<typeof useSteps>;

/** What a step is called when another one uses its result: its own label, else what it does. */
const nameOf = (s: StepDraft, title: (action: string) => string) => isQuestion(s) ? questionName(String(readInput(s.input)?.question ?? "")) || "A question" : s.label.trim() || (s.bot ? `Trigger ${s.bot.botTitle || "a Bot"}` : title(s.action));

/** The names of the inputs and the steps, for the words that stand for them. */
export function useWords(inputs: RecipeInput[], steps: StepDraft[], title: (action: string) => string): WordsFor & { inputs: RecipeInput[] } {
  const names = steps.map((s) => nameOf(s, title));
  return useMemo(() => ({ inputs, steps: names }), [JSON.stringify([inputs, names])]);
}

/** Where a step is in words, for a message: "Step 2, Write the note". */
export const stepAt = (n: number, name: string | undefined) => `Step ${n + 1}${name ? `, ${name}` : ""}`;

/** What the step sends, read from its text. Throws in words when it can't be. */
export function inputOf(s: StepDraft, at: number, w: WordsFor): Record<string, unknown> {
  const input = readInput(s.input);
  if (!input) throw new StepError(at, undefined, `${stepAt(at, w.steps[at])}: the text under Technical details can’t be read. Check its quotes, commas and brackets.`);
  return input;
}

/** The step's condition as it is kept. Throws in words when it says nothing, or looks at something that isn't there. */
export function whenOf(s: StepDraft, at: number, w: WordsFor): { when?: StepWhen } {
  if (!s.when) return {};
  const wrong = whenProblem(s.when, at, w);
  if (wrong && !wrong.warn) throw new StepError(at, `when.${wrong.at}`, `${stepAt(at, w.steps[at])}: ${wrong.text}`, { key: `when.${wrong.at}`, text: wrong.text });
  const { than, ...rest } = s.when;
  return { when: { ...rest, ...((withNumber(s.when.is) || withWords(s.when.is)) && than !== undefined ? { than } : {}) } };
}

/**
 * Throws for the first step the person made or changed that its action would refuse. One left as it was saved is not looked
 * at: what an app takes can change under a recipe, and that must not keep a new title from being saved.
 */
export function checkSteps(steps: StepDraft[], saved: StepDraft[], actions: ActionInfo[], w: WordsFor): void {
  const as = new Set(saved.map((s) => JSON.stringify([s.action, s.input])));
  steps.forEach((s, at) => {
    if (s.bot || as.has(JSON.stringify([s.action, s.input]))) return;
    const fields = fieldsOf(actions.find((a) => a.id === s.action)?.input);
    const wrong = fields && fieldProblem(fields, inputOf(s, at, w));
    if (wrong) throw new StepError(at, wrong.key, `${stepAt(at, w.steps[at])}: ${wrong.text}`, wrong);
  });
}

/** Said under the agent's own text when it uses a step that is gone. */
export function PromptRefs({ prompt, words }: { prompt: string; words: WordsFor }) {
  const why = [...new Set(pathsIn(prompt).filter((p) => p.startsWith("steps.")).map((p) => pathProblem(p, words.steps.length, words)).filter(Boolean))];
  return why.length ? <ul class="rc-step-refs">{why.map((t) => <li key={t}>The text for the agent {t}. Nothing would be put in there.</li>)}</ul> : null;
}

export function StepCard({ list, at, words, actions, choices, title, inputs, error, children }: {
  list: Steps; at: number; words: WordsFor & { inputs: RecipeInput[] }; actions: ActionInfo[];
  /** The actions a step can do: the ones ticked for this recipe. */
  choices: string[]; title: (action: string) => string; inputs: RecipeInput[]; error?: StepError | undefined;
  /** "When a step fails" (Labs). */
  children?: ComponentChildren;
}) {
  const s = list.steps[at], key = list.keys[at] ?? "", n = at + 1, count = list.steps.length;
  const schema = (id: string | undefined) => actions.find((a) => a.id === id)?.input;
  const own = schema(s?.action);
  const fields = useMemo(() => fieldsOf(own), [own]);
  const outputAt = (i: number): unknown => { const x = list.steps[i]; return !x ? undefined : isQuestion(x) ? answerSchema(readInput(x.input), (k) => (k < i ? outputAt(k) : undefined)) : actions.find((a) => a.id === x.action)?.output; };
  const outputs = list.steps.map((_, i) => outputAt(i));
  // What each action was given before another was picked, so picking it again brings that back.
  const before = useRef(new Map<string, string>());
  if (!s) return null;
  const acts = (
    <div class="rc-step-acts">
      {count > 1 && <span data-act="up"><IconButton icon="up" label={`Move step ${n} up`} disabled={at === 0} onClick={() => list.change("up", key)} /></span>}
      {count > 1 && <span data-act="down"><IconButton icon="down" label={`Move step ${n} down`} disabled={at === count - 1} onClick={() => list.change("down", key)} /></span>}
      <IconButton icon="copy" label={`Duplicate step ${n}`} disabled={count >= MAX_STEPS} onClick={() => list.change("copy", key)} />
      <IconButton icon="trash" label={`Remove step ${n}`} onClick={() => list.change("remove", key)} />
    </div>
  );
  const label = <Field label="Label" value={s.label} onInput={(v) => list.patch(key, { label: v })} placeholder="Optional" />;
  const card = (name: string, inside: ComponentChildren) => <div class="rc-step" data-step={key} role="group" aria-label={`Step ${n}: ${name}`}>{inside}{children}</div>;
  if (s.bot) {
    const bot = s.bot;
    return card("trigger a Bot", (
      <>
        <div class="rc-step-row">
          <BotPicker label={`Step ${n}: Bot to trigger`} value={bot.botId} savedTitle={bot.botTitle} onChange={(id, t) => list.patchBot(key, { botId: id, botTitle: t })} />
          {acts}
        </div>
        {refProblems([], bot.extra, at, words).map((r) => <ul key={r} class="rc-step-refs"><li>{r} Nothing would be put in there.</li></ul>)}
        <Field label="Event" value={bot.event} onInput={(v) => list.patchBot(key, { event: v })} placeholder={STEP_EVENT} mono />
        {label}
        {inputs.length > 0 && <div class="rc-sub">Send these inputs with the event:</div>}
        {inputs.map((i) => <Checkbox key={i.name} checked={bot.send.includes(i.name)} label={i.label || i.name} sub={`{{${i.name}}}`} onChange={(v) => list.patchBot(key, { send: v ? [...new Set([...bot.send, i.name])] : bot.send.filter((x) => x !== i.name) })} />)}
      </>
    ));
  }
  if (isQuestion(s)) {
    return card("ask me a question", (
      <>
        <div class="rc-step-row"><div class="rc-step-t">Step {n}: ask me a question</div>{acts}</div>
        <QuestionStep input={s.input} place={{ at, words }} problem={error?.field} offers={(k) => offersFor(k, at, words, outputs)} onInput={(input) => list.patch(key, { input })}
          lists={listsBefore(list.steps, at, (id) => actions.find((a) => a.id === id)?.output)} />
      </>
    ));
  }
  const pick = (action: string) => {
    before.current.set(s.action, s.input);
    list.patch(key, { action, input: before.current.get(action) ?? carryOver(s.input, fields, fieldsOf(schema(action))) });
  };
  return card(words.steps[at] ?? "", (
    <>
      <div class="rc-step-row">
        <Select label={`Step ${n}`} value={s.action} onChange={pick} options={[...new Set([...choices, s.action])].filter(Boolean).map((a) => ({ value: a, label: title(a) }))} />
        {acts}
      </div>
      {label}
      <StepFields key={s.action} n={n} input={s.input} fields={fields} place={{ at, words }} problem={error?.field} offers={(k) => offersFor(k, at, words, outputs)} onInput={(input) => list.patch(key, { input })} />
      <Checkbox checked={!!s.ask} label="Ask me first, every run" sub="Run asks about this step before anything runs; a routine skips it." onChange={(v) => list.patch(key, { ask: v })} />
    </>
  ));
}

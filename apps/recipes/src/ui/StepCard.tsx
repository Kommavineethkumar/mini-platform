// One step of a recipe in the editor: what it does, what it is given, and its place among the others. Which steps there are
// and in what order is `useSteps`; the rules for what happens to a step's use of another one's result are ../stepOrder.ts.
import { Button, Field, Checkbox, Icon, IconButton, Select } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type RecipeInput, STEP_EVENT, TEXT_LIST } from "../core";
import { itemFields, lineFor, startInput } from "../stepChoices";
import { listsBefore } from "../stepEach";
import { stepLine } from "../stepLine";
import { type FieldProblem, carryOver, fieldProblem, fieldsOf, offersFor, readInput, refProblems } from "../stepFields";
import { answerSchema, isQuestion, questionName } from "../question";
import { type Change, orderAfter, reorder } from "../stepOrder";
import { type WordsFor, pathProblem, pathsIn } from "../stepWords";
import { BotPicker } from "./BotPicker";
import type { BotDraft, StepDraft } from "./Editor";
import { QuestionStep } from "./QuestionStep";
import { StepFields } from "./StepFields";
import { StepMore } from "./StepMore";
import type { Place } from "./TokenField";
import type { ActionInfo } from "./api";

export const MAX_STEPS = 10;
/** Not an action: the row that opens the whole list. */
const ELSE = "+";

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
  // One step is open at a time, so a long recipe stays a short list. A recipe with one step has nothing to fold it for.
  const [open, setOpen] = useState<string | undefined>(() => (list.keys.length === 1 ? list.keys[0] : undefined));
  const goTo = useRef<{ key?: string | undefined; act?: Kind; /** Its own line has the keyboard. */ head?: true }>();
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const to = goTo.current;
    if (!to) return;
    goTo.current = undefined;
    const card = [...box.current?.querySelectorAll<HTMLElement>("[data-step]") ?? []].find((c) => c.dataset.step === to.key);
    // The button that was pressed, where the step is now; at the top or the bottom that one is off, so the other.
    const same = to.act && [to.act, to.act === "up" ? "down" : "up"].map((a) => card?.querySelector<HTMLButtonElement>(`[data-act="${a}"] button`)).find((b) => b && !b.disabled);
    const el = same || (to.head && card?.querySelector<HTMLElement>(".rc-step-h")) || card?.querySelector<HTMLElement>('[data-field="question"] textarea, [data-field="question"] input') || card?.querySelector<HTMLElement>(".rc-step-in:not([hidden]) select") || card?.querySelector<HTMLElement>("button") || box.current?.querySelector<HTMLElement>("[data-add] button:not(:disabled)");
    el?.focus();
    // After a step is added, what usually comes next is under it; the step itself stays in sight first.
    if (!to.act) box.current?.querySelector("[data-add]")?.scrollIntoView?.({ block: "nearest" });
    el?.scrollIntoView?.({ block: "nearest" }); // a button that kept the focus through the move is not brought back into sight by it
  }, [list]);
  return {
    ...list, box, said, open,
    toggle(key: string) { setOpen((now) => (now === key ? undefined : key)); },
    /** Go to what a save stopped at: the field, or the text or the action when it is not about one. */
    show(e: StepError) {
      setOpen(now.current.keys[e.at]);
      setTimeout(() => {
        const card = box.current?.querySelectorAll<HTMLElement>("[data-step]")[e.at];
        const inField = e.key !== undefined ? card?.querySelector(`[data-field="${CSS.escape(e.key)}"]`) : null;
        const el = inField?.querySelector<HTMLElement>("textarea, select") ?? inField?.querySelector<HTMLElement>("button") ?? card?.querySelector<HTMLElement>("[aria-invalid]") ?? card?.querySelector<HTMLElement>("select");
        for (let d = el?.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
        el?.focus();
      }, 0);
    },
    /** Other steps altogether, as an earlier version of the recipe had them. */
    replace(steps: StepDraft[]) { setSaid(""); const keys = steps.map(newKey); put({ steps, keys }); setOpen(keys.length === 1 ? keys[0] : undefined); },
    patch(key: string, patch: Partial<StepDraft>) {
      const { steps, keys } = now.current;
      put({ keys, steps: steps.map((s, i) => (keys[i] === key ? { ...s, ...patch } : s)) });
    },
    patchBot(key: string, patch: Partial<BotDraft>) {
      const { steps, keys } = now.current;
      put({ keys, steps: steps.map((s, i) => (keys[i] === key && s.bot ? { ...s, bot: { ...s.bot, ...patch } } : s)) });
    },
    add(...more: StepDraft[]) {
      const { steps, keys } = now.current;
      if (!more.length || steps.length + more.length > MAX_STEPS) return;
      const added = more.map(newKey);
      goTo.current = { key: added[added.length - 1] }; // it is the last one, often out of sight
      setOpen(added[added.length - 1]);
      put({ steps: [...steps, ...more], keys: [...keys, ...added] });
    },
    /** Put a step in before the one at `at`, which keeps its fields and its use of the others. */
    insert(at: number, step: StepDraft) {
      const { steps, keys } = now.current;
      if (steps.length >= MAX_STEPS) return;
      const order = [...steps.keys()], last = steps.length;
      order.splice(at, 0, last);
      const next = reorder([...steps, step], prompt(), order), all = [...keys, newKey()];
      put({ steps: next.steps, keys: order.map((i) => all[i] as string) });
      if (next.prompt !== prompt()) setPrompt(next.prompt);
      setSaid(`A step is added before it. It is now step ${at + 2}.`);
    },
    /** `head`: it was moved from its own line, which keeps the keyboard. */
    change(kind: Kind, key: string, head = false) {
      const { steps, keys } = now.current;
      const at = keys.indexOf(key), order = orderAfter(steps.length, { kind, at });
      if (!order || order.length > MAX_STEPS) return;
      const next = reorder(steps, prompt(), order);
      const nextKeys = order.map((old, i) => (order.indexOf(old) === i ? keys[old] : undefined) ?? newKey());
      goTo.current = kind === "remove" ? { key: nextKeys[Math.min(at, nextKeys.length - 1)] } : kind === "copy" ? { key: nextKeys[at + 1] } : head ? { key, head: true } : { key, act: kind };
      put({ steps: next.steps, keys: nextKeys });
      if (kind === "copy") setOpen(nextKeys[at + 1]);
      if (next.prompt !== prompt()) setPrompt(next.prompt);
      const short = next.steps.flatMap((s, i) => (stepRefs([s.input, s.bot?.extra], i, next.steps.length).length ? [i + 1] : []));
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

export function StepCard({ list, at, words, actions, choices, title, inputs, ask, error, stands, finds, found, onElse, onAllow, children }: {
  list: Steps; at: number; words: WordsFor & { inputs: RecipeInput[] }; actions: ActionInfo[];
  /** The actions a step can do: the ones ticked for this recipe. */
  choices: string[]; title: (action: string) => string; inputs: RecipeInput[]; /** "Ask me each time" (TokenField.tsx `Place`). */ ask?: Place["ask"]; error?: StepError | undefined;
  /** Why a run would leave this step out as the recipe is now, in words, and whether allowing its action is what it takes. */
  stands?: { why: string; allow?: boolean } | undefined;
  /** What it finds or would write now (StepFinds.tsx). */
  finds?: ComponentChildren;
  /** The same in a few words, for the folded line: "finds 3 now". */
  found?: string | undefined;
  /** "Something else…": choose from everything a step can do, then call back with it. */
  onElse: (pick: (action: string) => void) => void;
  /** These may be done by this recipe, since the person put them in as steps. */
  onAllow: (...actions: string[]) => void;
  /** "When a step fails" (Labs). */
  children?: ComponentChildren;
}) {
  const s = list.steps[at], key = list.keys[at] ?? "", n = at + 1, count = list.steps.length;
  const schema = (id: string | undefined) => actions.find((a) => a.id === id)?.input;
  const own = schema(s?.action);
  const fields = useMemo(() => fieldsOf(own), [own]);
  const output = (id: string) => actions.find((a) => a.id === id)?.output;
  const outputAt = (i: number): unknown => { const x = list.steps[i]; return !x ? undefined : isQuestion(x) ? answerSchema(readInput(x.input), (k) => (k < i ? outputAt(k) : undefined)) : output(x.action); };
  const outputs = list.steps.map((_, i) => outputAt(i));
  // What each action was given before another was picked, so picking it again brings that back.
  const before = useRef(new Map<string, string>());
  if (!s) return null;
  const open = list.open === key;
  const acts = (
    <div class="rc-step-acts">
      {count > 1 && <span data-act="up"><IconButton icon="up" label={`Move step ${n} up`} disabled={at === 0} onClick={() => list.change("up", key)} /></span>}
      {count > 1 && <span data-act="down"><IconButton icon="down" label={`Move step ${n} down`} disabled={at === count - 1} onClick={() => list.change("down", key)} /></span>}
      {open && <><IconButton icon="copy" label={`Duplicate step ${n}`} disabled={count >= MAX_STEPS} onClick={() => list.change("copy", key)} />
      <IconButton icon="trash" label={`Remove step ${n}`} onClick={() => list.change("remove", key)} /></>}
    </div>
  );
  const label = <Field label="Name of this step" value={s.label} onInput={(v) => list.patch(key, { label: v })} placeholder={title(s.action)} />;
  const rest = (technical?: ComponentChildren, show?: boolean) => <>
    {finds}
    <StepMore n={n} steps={list.steps} inputs={inputs} actions={actions} bot={!!s.bot} asks={s.ask} show={show} last={technical} onChange={(patch) => list.patch(key, patch)}>
      {label}
      {!s.bot && <Checkbox checked={!!s.ask} label="Ask me first, every run" sub="Run asks about this step before anything runs; a routine skips it." onChange={(v) => list.patch(key, { ask: v })} />}
      {children}
    </StepMore>
  </>;
  const wrong = !!stands || !!error || !readInput(s.input) || (!s.bot && !!fields && !!fieldProblem(fields, readInput(s.input) ?? {})) || refProblems(fields, s.bot?.extra ?? readInput(s.input) ?? {}, at, words).length > 0;
  /** Up and down go from step to step, and with Alt they move this one. */
  const keys = (e: KeyboardEvent) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    const down = e.key === "ArrowDown";
    if (e.altKey) { list.change(down ? "down" : "up", key, true); return; }
    const all = [...list.box.current?.querySelectorAll<HTMLElement>(".rc-step-h") ?? []];
    all[all.indexOf(e.currentTarget as HTMLElement) + (down ? 1 : -1)]?.focus();
  };
  const card = (name: string, inside: ComponentChildren) => (
    <div class="rc-step" data-step={key} role="group" aria-label={`Step ${n}: ${name}`}>
      <div class="rc-step-top">
        <button type="button" class="rc-step-h" aria-expanded={open} title={count > 1 ? "Alt and an arrow key moves this step" : undefined} onClick={() => list.toggle(key)} onKeyDown={keys}>
          <span class="rc-step-n">{open ? `Step ${n}` : n}</span>
          {!open && <span class="rc-step-t"><span class="rc-step-does">{name}</span><span class="rc-step-with">{wrong ? <><Icon name="warn" size={11} />Needs a look</> : [found, stepLine({ ...s, input: s.bot ? null : readInput(s.input) }, at, fields, words)].filter(Boolean).join(" · ")}</span></span>}
        </button>
        {acts}
      </div>
      <div class="rc-step-in" hidden={!open}>{inside}</div>
    </div>
  );
  if (s.bot) {
    const bot = s.bot;
    return card(words.steps[at] || "Trigger a Bot", (
      <>
        <BotPicker label={`Step ${n}: Bot to trigger`} value={bot.botId} savedTitle={bot.botTitle} onChange={(id, t) => list.patchBot(key, { botId: id, botTitle: t })} />
        {refProblems([], bot.extra, at, words).map((r) => <ul key={r} class="rc-step-refs"><li>{r} Nothing would be put in there.</li></ul>)}
        <Field label="Event" value={bot.event} onInput={(v) => list.patchBot(key, { event: v })} placeholder={STEP_EVENT} mono />
        {inputs.length > 0 && <div class="rc-sub">Send these inputs with the event:</div>}
        {inputs.map((i) => <Checkbox key={i.name} checked={bot.send.includes(i.name)} label={i.label || i.name} sub={`{{${i.name}}}`} onChange={(v) => list.patchBot(key, { send: v ? [...new Set([...bot.send, i.name])] : bot.send.filter((x) => x !== i.name) })} />)}
        {rest()}
      </>
    ));
  }
  if (isQuestion(s)) {
    return card(`Ask me: ${words.steps[at]}`, (
      <>
        <QuestionStep input={s.input} place={{ at, words }} problem={error?.field} offers={(k) => offersFor(k, at, words, outputs)} onInput={(input) => list.patch(key, { input })}
          lists={listsBefore(list.steps, at, output)} />
        <StepMore n={n} steps={list.steps} inputs={inputs} actions={actions} bot onChange={(patch) => list.patch(key, patch)} />
      </>
    ));
  }
  const pick = (action: string) => {
    before.current.set(s.action, s.input);
    // A name this step was given for what it did goes with it; one the person wrote stays.
    const label = s.label && s.label === title(s.action) ? title(action) : s.label;
    const carried = carryOver(s.input, fields, fieldsOf(schema(action))), a = actions.find((x) => x.id === action);
    const input = before.current.get(action) ?? (carried === "{}" && a ? JSON.stringify(startInput(a, list.steps.slice(0, at), output, s.each), null, 2) : carried);
    list.patch(key, { action, label, input });
    onAllow(action);
  };
  const lists = listsBefore(list.steps, at, output);
  const items = s.each ?? (s.action === TEXT_LIST ? readInput(s.input)?.items : undefined);
  const each = typeof items === "string" && items ? { fields: itemFields(items, list.steps, output) } : undefined;
  // In a list written as text, only how a line reads is about one thing of it.
  const eachFor = (field: string) => (s.each || field === "line" ? each : undefined);
  const asText = count >= MAX_STEPS ? undefined : (from: string) => {
    onAllow(TEXT_LIST);
    list.insert(at, { action: TEXT_LIST, label: "Write them as a list", input: JSON.stringify({ items: from, line: lineFor(from, list.steps, output) ?? "- {{item}}" }, null, 2) });
    return `steps.${at}.output.text`;
  };
  return card(words.steps[at] ?? "", (
    <>
      <Select ariaLabel={`Step ${n}`} value={s.action} onChange={(a) => { if (a === ELSE) { list.patch(key, {}); onElse(pick); } else pick(a); }}
        options={[...[...new Set([...choices, s.action])].filter(Boolean).map((a) => ({ value: a, label: title(a) })), { value: ELSE, label: "Something else…" }]} />
      {stands && <div class="rc-step-refs rc-stands"><span class="rc-stands-w">{stands.why}</span>{stands.allow && <Button size="sm" onClick={() => onAllow(s.action)}>Allow it</Button>}</div>}
      <StepFields key={s.action} n={n} input={s.input} fields={fields} place={{ at, words, lists, asText, ask }} problem={error?.field} offers={(k) => offersFor(k, at, words, outputs, asText ? lists : [], eachFor(k))} onInput={(input) => list.patch(key, { input })} rest={rest} />
    </>
  ));
}

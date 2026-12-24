// "More for this step" in the recipe editor (../stepEach.ts): do the step for each thing in a list a step before it finds, and do
// it only if something is so (OnlyIf.tsx). The lists are the ones the steps before it say they answer, in words; "Something
// else…" shows the text behind them for the rest. Folded unless the step uses either.
import { Field, Select } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { RecipeInput, RecipeStep } from "../core";
<<<<<<< HEAD
import { MAX_EACH, eachAsks, eachThing, extrasLine, listsBefore } from "../stepEach";
import type { FieldProblem } from "../stepFields";
import type { WordsFor } from "../stepWords";
import { whenProblem } from "../whenCheck";
import { OnlyIf } from "./OnlyIf";
=======
import { type StepWhen, type WhenIs, MAX_EACH, eachAsks, eachThing, extrasLine, findsBefore, listsBefore } from "../stepEach";
import { isQuestion } from "../question";
import { readInput } from "../stepFields";
>>>>>>> origin/main
import type { ActionInfo } from "./api";

type Extras = Pick<RecipeStep, "each" | "when">;
const ONCE = "once", OTHER = "other";

<<<<<<< HEAD
export function StepMore({ n, steps, words, actions, bot, problem, onChange }: {
  /** The step's place, from 1. */ n: number; steps: readonly ({ action: string; ask?: boolean } & Extras)[]; words: WordsFor & { inputs: RecipeInput[] }; actions: readonly ActionInfo[];
  /** It starts a Bot, which happens once a run. */ bot?: boolean; /** What a save said about the step. */ problem?: FieldProblem | undefined; onChange: (patch: Extras) => void;
=======
export function StepMore({ n, steps, inputs, actions, bot, onChange }: {
  /** The step's place, from 1. */ n: number; steps: readonly ({ action: string; ask?: boolean; input?: string } & Extras)[]; inputs: readonly RecipeInput[]; actions: readonly ActionInfo[];
  /** It starts a Bot or asks a question, which happens once a run. */ bot?: boolean; onChange: (patch: Extras) => void;
>>>>>>> origin/main
}) {
  const { inputs } = words;
  const step = steps[n - 1];
  const { each, when } = step ?? {};
  const [ownList, setOwnList] = useState(false);
  const [open, setOpen] = useState(() => !!each || !!when);
  const output = (id: string) => actions.find((a) => a.id === id)?.output;
  const lists = bot ? [] : listsBefore(steps, n - 1, output);
  // Moving a step can leave its condition with nothing to look at: that is not left folded away.
  const lost = !!when && whenProblem(when, n - 1, words)?.at === "value";
  useEffect(() => { if (lost) setOpen(true); }, [lost]);
  // A first step has nothing before it to go by but the recipe's inputs.
  if (!step || (n === 1 && !inputs.length && !each && !when)) return null;

  const otherList = ownList || (each !== undefined && !lists.some((l) => l.value === each));
  const eachNow = otherList ? OTHER : each ?? ONCE;
<<<<<<< HEAD
=======
  const looks = finds.flatMap(({ value, step: s }) => [{ value: `some ${value}`, label: `Step ${s + 1} found something` }, { value: `none ${value}`, label: `Step ${s + 1} found nothing` }]).concat(
    steps.slice(0, n - 1).flatMap((s, i) => (isQuestion(s) && readInput(s.input ?? "")?.kind === "yesno" ? [{ value: `some {{steps.${i}.output.yes}}`, label: `You answered yes to step ${i + 1}` }, { value: `none {{steps.${i}.output.yes}}`, label: `You answered no to step ${i + 1}` }] : [])));
  const whenKey = when && (when.is === "some" || when.is === "none") ? `${when.is} ${when.value}` : undefined;
  const otherLook = ownLook || (when !== undefined && !looks.some((l) => l.value === whenKey));
  const whenNow = otherLook ? OTHER : whenKey ?? ALWAYS;
  const look: StepWhen = when ?? { value: "", is: "some" };
  const setLook = (patch: Partial<StepWhen>) => onChange({ when: { ...look, ...patch } });
>>>>>>> origin/main
  const asks = eachAsks(step, actions.find((a) => a.id === step.action)?.sideEffect);
  const thing = each && !otherList ? eachThing(each) : "thing";
  const now = extrasLine({ ...(each ? { each } : {}), ...(when?.value && !lost ? { when } : {}) }, inputs, n - 1);

  return (
    <details class="rc-more" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>More for this step{now ? ` · ${now}` : ""}</summary>
      <div class="rc-more-body">
        {!bot && n > 1 && <Select label={`Do step ${n} for each…`} value={eachNow}
          hint={eachNow === ONCE ? undefined : `${asks ? "It sends something outside Mini, so turn on “Ask me first” above. " : ""}{{item}} in the input is the ${thing}, and {{item.name}} its name. At most ${MAX_EACH} in a run.`}
          onChange={(v) => { setOwnList(v === OTHER); onChange({ each: v === ONCE ? undefined : v === OTHER ? each ?? "" : v }); }}
          options={[{ value: ONCE, label: "Do it once" }, ...lists.map((l) => ({ value: l.value, label: `Each ${l.thing} step ${l.step + 1} finds` })), { value: OTHER, label: "Something else…" }]} />}
        {!bot && otherList && <Field label="The list to go through" value={each ?? ""} mono placeholder="{{steps.0.output.files}}" hint="Name a list that a step before this one finds." onInput={(v) => onChange({ each: v })} />}
        <OnlyIf n={n} steps={steps} words={words} output={output} value={when} problem={problem} onChange={(w) => onChange({ when: w })} />
      </div>
    </details>
  );
}

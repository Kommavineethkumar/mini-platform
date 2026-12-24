// "More for this step" in the recipe editor (../stepEach.ts): do the step for each thing in a list a step before it finds, and do
// it only if something is so (OnlyIf.tsx). The lists are the ones the steps before it say they answer, in words; "Something
// else…" shows the text behind them for the rest. Folded unless the step uses either.
import { Field, Select } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { RecipeInput, RecipeStep } from "../core";
import { MAX_EACH, eachAsks, eachThing, extrasLine, listsBefore } from "../stepEach";
import type { FieldProblem } from "../stepFields";
import type { WordsFor } from "../stepWords";
import { whenProblem } from "../whenCheck";
import { OnlyIf } from "./OnlyIf";
import type { ActionInfo } from "./api";

type Extras = Pick<RecipeStep, "each" | "when">;
const ONCE = "once", OTHER = "other";

export function StepMore({ n, steps, words, actions, bot, problem, onChange }: {
  /** The step's place, from 1. */ n: number; steps: readonly ({ action: string; ask?: boolean } & Extras)[]; words: WordsFor & { inputs: RecipeInput[] }; actions: readonly ActionInfo[];
  /** It starts a Bot, which happens once a run. */ bot?: boolean; /** What a save said about the step. */ problem?: FieldProblem | undefined; onChange: (patch: Extras) => void;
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

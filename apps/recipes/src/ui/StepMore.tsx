// "More for this step" in the recipe editor (../stepEach.ts): do the step for each thing in a list a step before it finds, and do
// it only if there is something to do. The choices are the lists the steps before it say they answer, in words; "Something
// else…" shows the text behind them for the rest. Folded unless the step uses either.
import { Field, Select } from "@mini/kit";
import { useState } from "preact/hooks";
import type { RecipeInput, RecipeStep } from "../core";
import { type StepWhen, type WhenIs, MAX_EACH, eachAsks, eachThing, extrasLine, findsBefore, listsBefore } from "../stepEach";
import { isQuestion } from "../question";
import { readInput } from "../stepFields";
import type { ActionInfo } from "./api";

type Extras = Pick<RecipeStep, "each" | "when">;
const ONCE = "once", ALWAYS = "always", OTHER = "other";
const IS: { value: WhenIs; label: string }[] = [
  { value: "some", label: "Has something" }, { value: "none", label: "Is empty" }, { value: "above", label: "Is more than" }, { value: "below", label: "Is less than" },
];

export function StepMore({ n, steps, inputs, actions, bot, onChange }: {
  /** The step's place, from 1. */ n: number; steps: readonly ({ action: string; ask?: boolean; input?: string } & Extras)[]; inputs: readonly RecipeInput[]; actions: readonly ActionInfo[];
  /** It starts a Bot or asks a question, which happens once a run. */ bot?: boolean; onChange: (patch: Extras) => void;
}) {
  const step = steps[n - 1];
  const { each, when } = step ?? {};
  const [ownList, setOwnList] = useState(false);
  const [ownLook, setOwnLook] = useState(false);
  const [open, setOpen] = useState(() => !!each || !!when);
  const output = (id: string) => actions.find((a) => a.id === id)?.output;
  const lists = bot ? [] : listsBefore(steps, n - 1, output);
  const finds = findsBefore(steps, n - 1, output);
  // A first step has nothing before it to go by but the recipe's inputs.
  if (!step || (n === 1 && !inputs.length && !each && !when)) return null;

  const otherList = ownList || (each !== undefined && !lists.some((l) => l.value === each));
  const eachNow = otherList ? OTHER : each ?? ONCE;
  const looks = finds.flatMap(({ value, step: s }) => [{ value: `some ${value}`, label: `Step ${s + 1} found something` }, { value: `none ${value}`, label: `Step ${s + 1} found nothing` }]).concat(
    steps.slice(0, n - 1).flatMap((s, i) => (isQuestion(s) && readInput(s.input ?? "")?.kind === "yesno" ? [{ value: `some {{steps.${i}.output.yes}}`, label: `You answered yes to step ${i + 1}` }, { value: `none {{steps.${i}.output.yes}}`, label: `You answered no to step ${i + 1}` }] : [])));
  const whenKey = when && (when.is === "some" || when.is === "none") ? `${when.is} ${when.value}` : undefined;
  const otherLook = ownLook || (when !== undefined && !looks.some((l) => l.value === whenKey));
  const whenNow = otherLook ? OTHER : whenKey ?? ALWAYS;
  const look: StepWhen = when ?? { value: "", is: "some" };
  const setLook = (patch: Partial<StepWhen>) => onChange({ when: { ...look, ...patch } });
  const asks = eachAsks(step, actions.find((a) => a.id === step.action)?.sideEffect);
  const thing = each && !otherList ? eachThing(each) : "thing";
  const now = extrasLine({ ...(each ? { each } : {}), ...(when?.value ? { when } : {}) }, inputs, n - 1);

  return (
    <details class="rc-more" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>More for this step{now ? ` · ${now}` : ""}</summary>
      <div class="rc-more-body">
        {!bot && n > 1 && <Select label={`Do step ${n} for each…`} value={eachNow}
          hint={eachNow === ONCE ? undefined : `${asks ? "It sends something outside Mini, so turn on “Ask me first” above. " : ""}{{item}} in the input is the ${thing}, and {{item.name}} its name. At most ${MAX_EACH} in a run.`}
          onChange={(v) => { setOwnList(v === OTHER); onChange({ each: v === ONCE ? undefined : v === OTHER ? each ?? "" : v }); }}
          options={[{ value: ONCE, label: "Do it once" }, ...lists.map((l) => ({ value: l.value, label: `Each ${l.thing} step ${l.step + 1} finds` })), { value: OTHER, label: "Something else…" }]} />}
        {!bot && otherList && <Field label="The list to go through" value={each ?? ""} mono placeholder="{{steps.0.output.files}}" hint="Name a list that a step before this one finds." onInput={(v) => onChange({ each: v })} />}
        <Select label={`Do step ${n} only if…`} value={whenNow} hint={whenNow === ALWAYS ? undefined : "Otherwise it is left out, and the run still counts as done."}
          onChange={(v) => {
            setOwnLook(v === OTHER);
            const [is = "", ...value] = v.split(" ");
            onChange({ when: v === ALWAYS ? undefined : v === OTHER ? look : { value: value.join(" "), is: is as WhenIs } });
          }}
          options={[{ value: ALWAYS, label: "Always do it" }, ...looks, { value: OTHER, label: "Something else…" }]} />
        {otherLook && <>
          <Field label="What to look at" value={look.value} mono placeholder={inputs[0] ? `{{${inputs[0].name}}}` : "{{steps.0.output.count}}"} hint="An input, or something a step before this one finds." onInput={(value) => setLook({ value })} />
          <div class={look.is === "above" || look.is === "below" ? "rc-two" : undefined}>
            <Select<WhenIs> label="Do it if this" value={look.is} options={IS} onChange={(is) => onChange({ when: { value: look.value, is, ...(is === "above" || is === "below" ? { than: look.than ?? 0 } : {}) } })} />
            {(look.is === "above" || look.is === "below") && <Field label="Number" type="number" value={look.than === undefined ? "" : String(look.than)} onInput={(v) => setLook({ than: v.trim() === "" ? undefined : Number(v) })} />}
          </div>
        </>}
      </div>
    </details>
  );
}

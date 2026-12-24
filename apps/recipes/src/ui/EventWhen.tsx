// "When" in the routine sheets: on a schedule, or when something happens; and, for a recipe, which of its answers come from
// what happened (../events.ts).
import { Checkbox, Segmented, Select } from "@mini/kit";
import type { Recipe } from "../core";
import { type EventRef, burstWords, fillFor, thingsFor } from "../events";
import { InputsForm } from "./Detail";

export type WhenKind = "schedule" | "event";

export function WhenSwitch({ value, onChange }: { value: WhenKind; onChange: (v: WhenKind) => void }) {
  return (
    <div>
      <div class="lbl">When</div>
      <Segmented<WhenKind> kind="choice" label="When" value={value} onChange={onChange}
        items={[{ value: "schedule", label: "On a schedule" }, { value: "event", label: "When something happens" }]} />
    </div>
  );
}

/** Said under the event that was picked, so a second one right after the first is no surprise. */
export function BurstLine({ event, cooldown }: { event: string; cooldown: string }) {
  const words = event ? burstWords(Number(cooldown) || 0) : "";
  return words ? <div class="rc-sub">{words}</div> : null;
}

/** The recipe's inputs; under one the event can answer, the choice to take it from there instead of writing it here. */
export function EventInputs({ recipe, event, fill, onFill, values, onChange, onComposition, gives }: {
  /** What the event carries, when it is less than it could (../chain.ts). */ gives?: readonly string[];
  recipe: Recipe; event: EventRef; fill: Record<string, string>; onFill: (fill: Record<string, string>) => void;
  values: Record<string, string>; onChange: (v: Record<string, string>) => void; onComposition?: (name: string, composing: boolean) => void;
}) {
  const set = (name: string, key: string) => { const { [name]: _was, ...rest } = fill; onFill(key ? { ...rest, [name]: key } : rest); };
  const now = fillFor(event, recipe.inputs, fill, gives);
  return (
    <>
      {recipe.inputs.map((i) => {
        const things = thingsFor(event, i, gives);
        const key = now[i.name] ?? "";
        const first = things[0];
        const label = `${i.label}${i.required ? "" : " (optional)"}`;
        return (
          <div key={i.name} class="rc-ev-in">
            {key ? <div class="lbl">{label}</div> : <InputsForm recipe={{ ...recipe, inputs: [i] }} values={values} onChange={onChange} onComposition={onComposition} />}
            {things.length > 1
              ? <Select<string> ariaLabel={`Where “${i.label}” comes from`} value={key} onChange={(v) => set(i.name, v)}
                  options={[{ value: "", label: "The same every time" }, ...things.map((t) => ({ value: t.key, label: `Use ${t.use}` }))]} />
              : first && <Checkbox checked={key === first.key} onChange={(v) => set(i.name, v ? first.key : "")} label={`Use ${first.use}`} />}
          </div>
        );
      })}
    </>
  );
}

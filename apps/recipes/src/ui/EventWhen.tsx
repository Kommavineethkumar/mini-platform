// "When" in the routine sheets: on a schedule, or when something happens; and, for a recipe, which of its answers come from
// what happened (../events.ts).
import { Checkbox, Segmented, Select } from "@mini/kit";
import type { JSX } from "preact";
import type { Recipe } from "../core";
import { perDayOf } from "../eventRest";
import { type EventRef, burstWords, fillFor, thingsFor } from "../events";
import { InputsForm } from "./Detail";

export type WhenKind = "schedule" | "event";
/** Under an answer that is what a web page says. */
export const WORDS_LINE = "These are the page’s own words. Mini puts them there as plain text and never follows them.";

export function WhenSwitch({ value, onChange }: { value: WhenKind; onChange: (v: WhenKind) => void }): JSX.Element;
/** `hand`: a recipe that may also only run when the person presses Run. */
export function WhenSwitch({ value, onChange, hand }: { value: WhenKind | "hand"; onChange: (v: WhenKind | "hand") => void; hand: true }): JSX.Element;
export function WhenSwitch({ value, onChange, hand }: { value: WhenKind | "hand"; onChange: (v: never) => void; hand?: true }) {
  return (
    <div>
      {!hand && <div class="lbl">When</div>}
      <Segmented<WhenKind | "hand"> kind="choice" label="When" value={value} onChange={(v) => onChange(v as never)}
        items={[...(hand ? [{ value: "hand" as const, label: "By hand" }] : []), { value: "schedule", label: "At a time" }, { value: "event", label: "When something happens" }]} />
    </div>
  );
}

/** Said under the event that was picked, so a second one right after the first is no surprise. */
export function BurstLine({ event, cooldown, perDay }: { event: string; cooldown: string; perDay: string }) {
  // The day's usual limit is far off for what comes now and then, so it is said once the person picked their own, or beside a pause.
  const pause = Number(cooldown) || 0, most = perDay || pause > 0 ? perDayOf({ ...(perDay ? { perDay: Number(perDay) } : {}), triggerOnEvent: event }) : undefined;
  const words = event ? burstWords(pause, event, most) : "";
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
            {things.find((t) => t.key === key)?.ticked && <div class="rc-sub">{WORDS_LINE}</div>}
          </div>
        );
      })}
    </>
  );
}

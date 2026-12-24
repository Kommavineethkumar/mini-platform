// "Only if…" on a step in the editor: the step's one condition as a sentence with fields. What it looks at is picked by name from
// the recipe's inputs, what the steps before found, and dates; "Something else…" shows the text behind it for the rest.
import { Checkbox, Field, Icon, Select } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import type { RecipeInput } from "../core";
import { type StepWhen, type WhenIs, WHEN_WORDS, findsBefore, wholePath, withNumber, withWords } from "../stepEach";
import type { FieldProblem } from "../stepFields";
import { type WordsFor, pathWords, piecesOf, shownOf } from "../stepWords";
import { givesBefore, whenOffers, whenProblem } from "../whenCheck";
import { InsertMenu, TokenField } from "./TokenField";

/** Asked the most first. */
const ASKS: readonly WhenIs[] = ["some", "none", "contains", "lacks", "equals", "above", "below"];
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
/** What kind of value a step before says it gives here, when it says. */
function kindOf(path: string, gives: readonly unknown[]): unknown {
  const [, n, key] = /^steps\.(\d+)\.output\.(\w+)$/.exec(path) ?? [];
  const schema = gives[Number(n)];
  const p = key && isRecord(schema) && isRecord(schema.properties) ? schema.properties[key] : undefined;
  return isRecord(p) ? p.type : undefined;
}
function hintFor(is: WhenIs, kind: unknown, path: string): string | undefined {
  if (withNumber(is)) return /^steps\.\d+\.output$/.test(path) ? "Everything from a step is not one number. Choose a number or a list from it." : kind === "array" ? "It counts the things in the list." : undefined;
  if (withWords(is)) return is === "equals" ? undefined : "Capitals and extra spaces make no difference.";
  return kind === "number" || kind === "integer" ? "A 0 counts as nothing." : undefined;
}
const START = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function OnlyIf({ n, steps, words, output, value, problem, onChange }: {
  /** The step's number, as the person counts. */ n: number; steps: readonly { action: string; each?: string }[];
  words: WordsFor & { inputs: RecipeInput[] }; output: (action: string) => unknown;
  value: StepWhen | undefined; /** What a save said about it. */ problem?: FieldProblem | undefined;
  onChange: (when: StepWhen | undefined) => void;
}) {
  const last = useRef<StepWhen>(); // ticked off and on again, it is as it was
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [typing, setTyping] = useState(false);
  const offers = whenOffers(steps, n - 1, words, output);
  const toggle = (on: boolean) => {
    if (!on) { last.current = value; onChange(undefined); return; }
    const found = findsBefore(steps, n - 1, output).pop()?.value;
    onChange(last.current ?? { value: found ?? `{{${([...offers.results].pop() ?? offers.inputs[0] ?? offers.date).path}}}`, is: "some" });
  };
  const box = <Checkbox checked={!!value} label="Only if…" sub={`Do step ${n} only if something is so.`} onChange={toggle} />;
  if (!value) return box;
  const path = wholePath(value.value) ?? "";
  const said = !value.value.trim() ? "Choose…" : path ? pathWords(path, words) : shownOf(piecesOf(value.value, words));
  // A step that comes later, was removed or has no such input shows at once: moving a step can bring it about.
  const now = whenProblem(value, n - 1, words);
  const wrong = value.value.trim() && now?.at === "value" ? now.text : null;
  const set = (patch: Partial<StepWhen>) => {
    const next = { ...value, ...patch };
    onChange({ value: next.value, is: next.is, ...(next.than !== undefined ? { than: next.than } : {}), ...(next.otherwise ? { otherwise: next.otherwise } : {}) });
  };
  const at = (key: "value" | "than") => (problem?.key === `when.${key}` ? START(problem.text) : undefined);
  const hint = hintFor(value.is, kindOf(path, givesBefore(steps, output)), path);
  const compares = withNumber(value.is) || withWords(value.is);
  const open = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); };
  return (
    <fieldset class="rc-fields rc-only">
      <legend class="sr-only">When step {n} is done</legend>
      {box}
      <div class="rc-only-body">
        {wrong && <ul class="rc-step-refs"><li>{START(wrong)}</li></ul>}
        <div class="rc-only-row">
          <div data-field="when.value">
            <button type="button" class="inp rc-only-of" aria-label={`Look at: ${said}`} aria-haspopup="menu" aria-expanded={!!menu} aria-invalid={wrong || at("value") ? true : undefined} onClick={open}>
              <span>{said}</span><Icon name="down" size={12} />
            </button>
            {at("value") && !wrong && <div class="hint rc-err">{at("value")}</div>}
          </div>
          <Select<WhenIs> ariaLabel="What must be so" value={value.is} options={ASKS.map((is) => ({ value: is, label: WHEN_WORDS[is] }))} onChange={(is) => set({ is })} />
        </div>
        {typing && <Field label="What to look at" value={value.value} mono placeholder="{{steps.0.output.count}}" hint="An input, or something a step before this one finds." onInput={(v) => set({ value: v })} />}
        {compares && (
          <div data-field="when.than">
            <TokenField label={withNumber(value.is) ? "Number" : "Words"} name={withNumber(value.is) ? "Number to compare with" : "Words to compare with"} value={String(value.than ?? "")} numeric={withNumber(value.is)}
              place={{ at: n - 1, words }} offers={() => offers} required hint={hint} error={at("than")} onInput={(v) => set({ than: v })} />
          </div>
        )}
        {!compares && hint && <div class="hint">{hint}</div>}
        <Select<"skip" | "stop"> label="Otherwise" value={value.otherwise ?? "skip"} options={[{ value: "skip", label: "Leave this step out" }, { value: "stop", label: "End the run here" }]}
          hint={value.otherwise === "stop" ? "The steps after it are not done, and the run still counts as done." : "The run goes on, and still counts as done."} onChange={(v) => set({ otherwise: v === "stop" ? "stop" : undefined })} />
      </div>
      {menu && <InsertMenu {...menu} label="What to look at" offers={offers} onPick={(o) => { setMenu(null); setTyping(false); set({ value: `{{${o.path}}}` }); }} onOther={() => { setMenu(null); setTyping(true); }} onClose={() => setMenu(null)} />}
    </fieldset>
  );
}

// "What it asks you" in the recipe editor: each question in the person's words, and the kind of answer. The name its steps use is
// made from the question (../inputNames.ts) and is under Advanced.
import { Button, Checkbox, Field, IconButton, Select } from "@mini/kit";
import { type StateUpdater, useLayoutEffect, useRef } from "preact/hooks";
import { type InputType, type RecipeInput, SEVERAL_TYPES } from "../core";
import { KINDS, asking } from "../inputNames";
import { useEditedRows } from "./editedRows";
import { focusFell } from "./focus";

export type EditedInput = RecipeInput & { optionsText?: string };
const MAX_INPUTS = 8;
const SEVERAL: Partial<Record<InputType, string>> = { text: "The answer can have several lines", url: "Several addresses, one on each line", path: "Several files, one on each line" };

export function AskInputs({ inputs, setInputs, keeps }: { inputs: EditedInput[]; setInputs: (next: StateUpdater<EditedInput[]>) => void; /** Something depends on this name, so it stays when the question changes. */ keeps: (name: string) => boolean }) {
  const rows = useEditedRows(inputs);
  // A removed question takes its button with it: focus goes to the one now in its place, or to the button that adds one after the
  // last. One just added is there to be written.
  const goTo = useRef<{ gone: number } | "new">();
  useLayoutEffect(() => {
    const to = goTo.current;
    goTo.current = undefined;
    if (!to) return;
    if (to === "new") { [...rows.ref.current?.querySelectorAll<HTMLElement>("[data-ask]") ?? []].at(-1)?.querySelector("input")?.focus(); return; }
    if (!focusFell()) return;
    const left = rows.ref.current?.querySelectorAll<HTMLElement>("[data-gone] button") ?? [];
    (left[Math.min(to.gone, left.length - 1)] ?? rows.ref.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  }, [inputs]);
  const add = () => {
    goTo.current = "new";
    setInputs((now) => {
      if (now.length >= MAX_INPUTS) return now;
      let n = now.length + 1;
      while (now.some((i) => i.name === `input${n}`)) n++;
      return [...now, { name: `input${n}`, label: "", type: "text" }];
    });
  };
  const set = (at: number, patch: Partial<EditedInput>) => setInputs((now) => now.map((x, i) => (i === at ? { ...x, ...patch } : x)));
  const ask = (at: number, label: string) => setInputs((now) => now.map((x, i) => (i === at ? asking(x, label, now.filter((_, j) => j !== at).map((o) => o.name), keeps(x.name)) : x)));
  return (
    <div ref={rows.ref} class="rc-group">
      <div class="rc-steps-head"><span class="cap">What it asks you</span><Button size="sm" icon="plus" onClick={add} disabled={inputs.length >= MAX_INPUTS}>Add a question</Button></div>
      {inputs.length === 0 && <div class="rc-sub">Nothing: it runs as it is.</div>}
      {inputs.map((i, n) => (
        <div key={rows.ids[n]} data-flip-key={rows.ids[n]} data-ask class="rc-asked">
          <div class="rc-edit-row">
            <Field label="What should it ask you?" value={i.label} onInput={(v) => ask(n, v)} placeholder="Which page?" />
            <Select<InputType> label="The answer is" value={i.type} onChange={(v) => set(n, { type: v })} options={[...KINDS]} />
            <span data-gone><IconButton icon="trash" label={`Remove the question ${i.label.trim() ? `“${i.label.trim()}”` : n + 1}`} onClick={() => { goTo.current = { gone: n }; setInputs((now) => now.filter((row) => row !== i)); }} /></span>
          </div>
          {i.type === "choice" && <Field label="The choices" value={i.optionsText ?? ""} onInput={(v) => set(n, { optionsText: v })} placeholder="Short, Long" hint="Put a comma between them." />}
          <Checkbox checked={!!i.required} onChange={(v) => set(n, { required: v })} label="It needs an answer to run" />
          <details class="rc-more">
            <summary>Advanced</summary>
            <div class="rc-more-body">
              {SEVERAL_TYPES.has(i.type) && <Checkbox checked={!!i.multiline} onChange={(v) => set(n, { multiline: v ? true : undefined })} label={SEVERAL[i.type] ?? "Several, one on each line"} />}
              <Field label="Name" value={i.name} onInput={(v) => set(n, { name: v })} mono hint="What the steps call the answer. It is made from the question and stays once a step uses it." />
            </div>
          </details>
        </div>
      ))}
    </div>
  );
}

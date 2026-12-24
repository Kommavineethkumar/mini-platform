// The steps of a task (steps.ts) under its notes in the sheet: tick one, or write the next. They change the notes like typing there does,
// so Save keeps them and Cancel lets them go.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox } from "@mini/kit";
import { addSteps, stepLines, stepsIn, tickStep } from "./steps";

const FULL = "The notes are full, so this step was not added.";

export function Steps({ notes, canEdit, disabled, unsent, onChange }: {
  notes: string; canEdit: boolean;
  /** The task is being saved, or its notes are half typed. */
  disabled: boolean;
  /** Whether words wait in the box, so closing the sheet asks first. */
  unsent: { current: boolean };
  /** `change` gets the notes as they are now, which may be newer than the ones shown. */
  onChange: (change: (notes: string) => string) => void;
}) {
  const steps = stepsIn(notes);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  unsent.current = !!text.trim();
  useEffect(() => () => { unsent.current = false; }, [unsent]);
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  useEffect(() => { if (adding) input.current?.focus(); }, [adding]);
  if (!steps.length && !canEdit) return null;
  if (!steps.length && !adding) return <div class="steps-add"><Button size="sm" kind="ghost" icon="list" disabled={disabled} onClick={() => setAdding(true)}>Add steps</Button></div>;
  const add = (words: string) => {
    const lines = stepLines(words);
    if (!lines.length || disabled) return;
    if (addSteps(notes, lines) === null) { setProblem(FULL); return; }
    onChange((now) => addSteps(now, lines) ?? now);
    setText(""); setProblem("");
  };
  const done = steps.filter((s) => s.done).length;
  return (
    <section class="steps" aria-label="Steps">
      <h3 class="cap">Steps{steps.length > 0 && <span class="num"> · {done} of {steps.length} done</span>}</h3>
      {steps.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul role="list">{steps.map((s) => (
          <li key={s.line} data-done={s.done ? "" : undefined}><Checkbox checked={s.done} disabled={!canEdit || disabled} label={s.text} onChange={(on) => onChange((now) => tickStep(now, s, on))} /></li>
        ))}</ul>
      )}
      {canEdit && <input ref={input} class="inp" aria-label="Add a step" placeholder="Add a step" value={text} disabled={disabled} maxLength={500} aria-describedby={problem ? "ts-step-problem" : undefined}
        onInput={(e) => { setText(e.currentTarget.value); setProblem(""); }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; setText(e.currentTarget.value); }}
        onPaste={(e) => {
          // A list pasted here is that many steps, not one long line.
          const pasted = e.clipboardData?.getData("text/plain") ?? "";
          if (stepLines(pasted).length < 2) return;
          e.preventDefault();
          add(`${text}${pasted}`);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || composing.current || e.isComposing || e.keyCode === 229 || !text.trim()) return;
          e.preventDefault();
          if (!e.repeat) add(text);
        }}
        onBlur={(e) => {
          // Going on to Save with a step still in the box means it. Another window coming to the front does not.
          if (!composing.current && document.activeElement !== e.currentTarget) add(e.currentTarget.value);
        }} />}
      {problem && <span id="ts-step-problem" class="hint err" role="alert">{problem}</span>}
    </section>
  );
}

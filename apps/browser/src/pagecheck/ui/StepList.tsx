// The steps of a page check as sentences: numbered while they are looked through, with their state in words and an icon once run.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Field, Icon, IconButton, Spinner } from "@mini/kit";
import { blankName, blanksIn, editable, stepLine, withText, type Blank, type Step } from "../core/steps";
import type { StepResult, StepState } from "../core/replay";

export const STATE_WORD: Record<StepState, string> = { passed: "Passed", failed: "Failed", skipped: "Not run", waiting: "Waiting", running: "Running" };
const msSaid = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

function Num({ n, state }: { n: number; state?: StepState }) {
  const sign = state === "passed" ? <Icon name="check" size={12} /> : state === "failed" ? <Icon name="x" size={12} /> : state === "running" ? <Spinner size={14} label="" color="var(--accent)" /> : n;
  return <span class="pc-num num" data-state={state}><span aria-hidden="true" style={{ display: "contents" }}>{sign}</span><span class="sr-only">{state ? `Step ${n}, ${STATE_WORD[state]}:` : `Step ${n}:`}</span></span>;
}

/** Steps with how each went. */
export function RanSteps({ steps }: { steps: readonly StepResult[] }) {
  return (
    <ol class="pc-steps">
      {steps.map((s, i) => (
        <li key={i} class="pc-step" data-state={s.state}>
          <Num n={i + 1} state={s.state} />
          <div class="pc-say"><span>{s.say}</span>{s.note && <span class="pc-more">{s.note}</span>}</div>
          {(s.state === "passed" || s.state === "failed") && <span class="pc-ms num">{msSaid(s.ms)}</span>}
        </li>
      ))}
    </ol>
  );
}

export interface StepEdits { change(steps: Step[], blanks: Blank[]): void; /** Said after a step was taken out, with the way back. */ removed(line: string, undo: () => void): void }

/** Steps to look through. With `edits` each can be changed or taken out; without, they are only read. */
export function PlainSteps({ steps, blanks, edits }: { steps: readonly Step[]; blanks: readonly Blank[]; edits?: StepEdits }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ol class="pc-steps">
      {steps.map((s, i) => {
        const line = stepLine(s), text = editable(s);
        return (
          <li key={s.id} class="pc-step" data-check={s.do === "check" ? "" : undefined}>
            <Num n={i + 1} />
            <div class="pc-say"><span>{line}</span></div>
            {edits && <span class="pc-row-acts">
              {text !== null && <IconButton icon="edit" size={14} label={`Change step ${i + 1}`} expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)} />}
              <IconButton icon="trash" size={14} label={`Delete step ${i + 1}`} onClick={() => {
                const before = [...steps], had = [...blanks];
                edits.change(steps.filter((x) => x.id !== s.id), had);
                edits.removed(`Step ${i + 1} deleted.`, () => edits.change(before, had));
              }} />
            </span>}
            {edits && open === s.id && text !== null && <EditStep step={s} text={text} blanks={blanks} onDone={(next, more) => {
              setOpen(null);
              if (next) edits.change(steps.map((x) => (x.id === s.id ? next : x)), more ? [...blanks.filter((b) => b.name !== more.name), more] : [...blanks]);
            }} />}
          </li>
        );
      })}
    </ol>
  );
}

const FIELD_NAME: Partial<Record<Step["do"], string>> = { type: "Text to type", choose: "Option to choose", open: "Page address", answer: "Answer", check: "What it must show" };

function EditStep({ step, text, blanks, onDone }: { step: Step; text: string; blanks: readonly Blank[]; onDone(next: Step | null, blank?: Blank): void }) {
  const [v, setV] = useState(text);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState<string | null>(null);
  const target = "target" in step ? step.target.name : "";
  const blankable = (step.do === "type" || step.do === "choose") && !blanksIn(v).length;
  // Focus goes to the field by hand: a frame's `autofocus` is refused by some engines.
  const box = useRef<HTMLFieldSetElement>(null);
  useEffect(() => { const el = box.current?.querySelector("input"); el?.focus(); el?.select(); }, [asking === null]);
  const save = () => { const next = withText(step, v); if (typeof next === "string") setError(next); else onDone(next); };
  const makeBlank = () => {
    const name = blankName(asking ?? "");
    if (!name) { setError("Give it a name that starts with a letter."); return; }
    const taken = blanks.find((b) => b.name === name);
    if (taken && taken.default !== undefined && taken.default !== v) { setError("Another value has that name already."); return; }
    const checked = withText(step, v), next = withText(step, `{{${name}}}`);
    if (typeof checked === "string" || typeof next === "string") { setError(typeof checked === "string" ? checked : String(next)); return; }
    onDone(next, { name, default: v });
  };
  const keys = (go: () => void) => (e: KeyboardEvent) => { if (e.isComposing) return; if (e.key === "Enter") { e.preventDefault(); go(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onDone(null); } };
  if (asking !== null) return (
    <fieldset ref={box} class="pc-edit pc-set" aria-label="Name this value" onKeyDown={keys(makeBlank)}>
      <Field label="Name for this value" value={asking} onInput={(x) => { setAsking(x); setError(""); }} error={error} />
      <Button size="sm" onClick={makeBlank}>Use this name</Button>
      <Button size="sm" kind="ghost" onClick={() => { setAsking(null); setError(""); }}>Back</Button>
      <p class="pc-note">Each run can then be given another value. This one stays the usual one.</p>
    </fieldset>
  );
  return (
    <fieldset ref={box} class="pc-edit pc-set" aria-label="Change this step" onKeyDown={keys(save)}>
      <Field label={step.do === "check" && step.must.is === "count" ? "How many rows" : FIELD_NAME[step.do] ?? "Text"} value={v} onInput={(x) => { setV(x); setError(""); }} error={error} />
      <Button size="sm" onClick={save}>Save step</Button>
      {blankable && <Button size="sm" kind="ghost" onClick={() => setAsking(blankName(target) || "value")}>Use a different value each run…</Button>}
    </fieldset>
  );
}

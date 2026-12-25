// A question to the person, as a step in the recipe editor (../question.ts): what it asks, and what kind of answer it takes.
// Like the other steps' fields, they read from the step's text and write it back, so an answer kind tried and left keeps what
// was typed for it until the recipe is saved.
import { Field, Select, TextArea } from "@mini/kit";
import { useState } from "preact/hooks";
import type { QuestionKind } from "../question";
import { keyLabel } from "../readable";
import type { FoundList } from "../stepEach";
import { type FieldProblem, type Offers, readInput, refProblems, withValue } from "../stepFields";
import { under } from "./StepFields";
import { type Place, TokenField } from "./TokenField";

const OTHER = "other", NONE = "";
const FIELDS = { question: "Question", from: "Choose from", start: "Start with" } as const;
const named = Object.entries(FIELDS).map(([key, label]) => ({ key, label, kind: "text" as const, required: false }));

export function QuestionStep({ input, place, offers, lists, problem, onInput }: {
  input: string; place: Place; offers: (key: string) => Offers;
  /** The lists the steps before it find. */ lists: readonly FoundList[];
  problem?: FieldProblem | undefined; onInput: (text: string) => void;
}) {
  const now = readInput(input) ?? {};
  const text = (key: string) => (typeof now[key] === "string" ? now[key] as string : "");
  const set = (key: string, value: unknown) => onInput(withValue(now, key, value));
  const kind = (["words", "yesno", "choice", "list"].includes(text("kind")) ? text("kind") : "words") as QuestionKind;
  const [own, setOwn] = useState(false);
  const from = text("from");
  const other = own || (from !== "" && !lists.some((l) => l.value === from));
  const options = Array.isArray(now.options) ? now.options.map(String) : [];
  // What is typed stays as typed, blank lines and all, while it stands for the same choices.
  const [typed, setTyped] = useState(() => options.join("\n"));
  const read = (t: string) => t.split("\n").map((o) => o.trim()).filter(Boolean);
  const shown = JSON.stringify(read(typed)) === JSON.stringify(options) ? typed : options.join("\n");
  const wrong = (key: string) => (problem?.key === key ? problem.text : undefined);
  const refs = refProblems(named, Object.fromEntries(["question", ...(kind === "list" ? ["from"] : kind === "words" ? ["start"] : [])].flatMap((k) => (now[k] === undefined ? [] : [[k, now[k]]]))), place.at, place.words);
  return (
    <>
      {refs.length > 0 && <ul class="rc-step-refs">{refs.map((r) => <li key={r}>{r} Nothing would be put in there.</li>)}</ul>}
      <div data-field="question"><TokenField label="What to ask you" name="What to ask you" value={text("question")} place={place} offers={() => offers("question")} required error={wrong("question")}
        hint="Like “Save it to which notebook?”. Insert puts in what an earlier step found." onInput={(v) => set("question", v)} /></div>
      <Select<QuestionKind> label="The answer is" value={kind} onChange={(v) => set("kind", v)} options={[
        { value: "words", label: "Words I type" }, { value: "yesno", label: "Yes or no" }, { value: "choice", label: "One of my own choices" },
        ...(lists.length || kind === "list" ? [{ value: "list" as const, label: "One of the things a step found" }] : []),
      ]} />
      {kind === "choice" && <div data-field="options"><TextArea label="Choices, one on each line" value={shown} rows={Math.min(8, Math.max(3, shown.split("\n").length))} placeholder={"Work\nHome"} error={wrong("options")} onInput={(v) => { setTyped(v); set("options", read(v)); }} /></div>}
      {kind === "list" && <div data-field="from">
        <Select label="Choose from" value={other ? OTHER : from} hint={wrong("from") && under(undefined, wrong("from"))} invalid={!!wrong("from")} onChange={(v) => { setOwn(v === OTHER); if (v !== OTHER) set("from", v || undefined); }}
          options={[...(!from && !other ? [{ value: NONE, label: "Choose…" }] : []), ...lists.map((l) => ({ value: l.value, label: `The ${keyLabel(l.key).toLowerCase()} step ${l.step + 1} finds` })), { value: OTHER, label: "Something else…" }]} />
      </div>}
      {kind === "list" && other && <Field label="The list to choose from" value={from} mono placeholder="{{steps.0.output.files}}" hint="Name a list that a step before this one finds." onInput={(v) => set("from", v)} />}
      {kind === "words" && <div data-field="start"><TokenField label="Start with" name="Start with" value={text("start")} place={place} offers={() => offers("start")} error={wrong("start")}
        hint="Optional. It is there when the question opens, to keep or change." onInput={(v) => set("start", v === "" ? undefined : v)} /></div>}
      <div class="rc-sub">The run stops here until you answer, for up to a day. Later steps can use the answer with Insert.</div>
    </>
  );
}

// The steps that need words: find and replace, "only lines with…", and words for each line.
import { Button, Checkbox, Dialog, Field } from "@mini/kit";
import { useMemo, useState } from "preact/hooks";
import { applyStep, howMany, type Step, stepProblem } from "./core";
import { counted } from "./count";

export function StepDialog({ kind, start, text, onAdd, onClose }: { kind: "replace" | "keep" | "add"; /** The step whose words are being changed. */ start?: Step; /** The text as the steps so far left it. */ text: string; onAdd: (s: Step) => void; onClose: () => void }) {
  const [find, setFind] = useState(start?.find ?? ""), [put, setPut] = useState(start?.with ?? ""), [whole, setWhole] = useState(!!start?.wholeWords);
  const step: Step = { do: kind, find, ...(kind !== "keep" ? { with: put } : {}), ...(whole ? { wholeWords: true } : {}) };
  const given = !!find || (kind === "add" && !!put), problem = given ? stepProblem(step) : null, ready = given && !problem;
  const found = useMemo(() => {
    if (!ready) return "";
    if (kind === "add") { const [first = ""] = applyStep(text, step).split("\n").filter((l) => l.trim()); return first && `The first line becomes: ${[...first].slice(0, 80).join("")}`; }
    if (kind === "replace") { const n = howMany(text, step); return n ? `Found in ${counted(n, "place")}` : "Not found in the text"; }
    const kept = applyStep(text, step);
    return kept ? `${counted(kept.split("\n").length, "line")} would stay` : "No line has this";
  }, [text, find, put, whole, ready]);
  const add = () => { if (ready) onAdd(step); };
  return (
    <Dialog title={{ replace: "Find and replace", keep: "Only lines with…", add: "Add words to each line" }[kind]} width={400} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ready} onClick={add}>{kind === "replace" ? (put ? "Replace all" : "Remove all") : kind === "add" ? "Add to each line" : "Keep these lines"}</Button></>}>
      <div class="form">
        <Field label={{ replace: "Find", keep: "Words in the line", add: "In front" }[kind]} value={find} onInput={setFind} onEnter={add} autoFocus error={problem ?? undefined} />
        {kind === "replace" && <Field label="Replace with" value={put} onInput={setPut} onEnter={add} placeholder="Leave empty to remove it" />}
        {kind === "add" && <Field label="Behind" value={put} onInput={setPut} onEnter={add} />}
        {kind !== "add" && <Checkbox checked={whole} onChange={setWhole} label="Whole words only" />}
        <p class="muted" role="status">{found || (kind === "add" ? "Fill in one of them, or both. Empty lines stay empty." : "Capital and small letters count as the same.")}</p>
      </div>
    </Dialog>
  );
}

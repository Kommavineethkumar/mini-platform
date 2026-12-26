// The steps that need words: find and replace, and "only lines with…".
import { Button, Checkbox, Dialog, Field } from "@mini/kit";
import { useMemo, useState } from "preact/hooks";
import { applyStep, howMany, type Step, stepProblem } from "./core";
import { counted } from "./count";

export function StepDialog({ kind, start, text, onAdd, onClose }: { kind: "replace" | "keep"; /** The step whose words are being changed. */ start?: Step; /** The text as the steps so far left it. */ text: string; onAdd: (s: Step) => void; onClose: () => void }) {
  const [find, setFind] = useState(start?.find ?? ""), [put, setPut] = useState(start?.with ?? ""), [whole, setWhole] = useState(!!start?.wholeWords);
  const step: Step = { do: kind, find, ...(kind === "replace" ? { with: put } : {}), ...(whole ? { wholeWords: true } : {}) };
  const problem = find ? stepProblem(step) : null, ready = !!find && !problem;
  const found = useMemo(() => {
    if (!ready) return "";
    if (kind === "replace") { const n = howMany(text, step); return n ? `Found in ${counted(n, "place")}` : "Not found in the text"; }
    const kept = applyStep(text, step);
    return kept ? `${counted(kept.split("\n").length, "line")} would stay` : "No line has this";
  }, [text, find, whole, ready]);
  const add = () => { if (ready) onAdd(step); };
  return (
    <Dialog title={kind === "replace" ? "Find and replace" : "Only lines with…"} width={400} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ready} onClick={add}>{kind === "replace" ? (put ? "Replace all" : "Remove all") : "Keep these lines"}</Button></>}>
      <div class="form">
        <Field label={kind === "replace" ? "Find" : "Words in the line"} value={find} onInput={setFind} onEnter={add} autoFocus error={problem ?? undefined} />
        {kind === "replace" && <Field label="Replace with" value={put} onInput={setPut} onEnter={add} placeholder="Leave empty to remove it" />}
        <Checkbox checked={whole} onChange={setWhole} label="Whole words only" />
        <p class="muted" role="status">{found || "Capital and small letters count as the same."}</p>
      </div>
    </Dialog>
  );
}

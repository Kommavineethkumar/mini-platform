import { useEffect, useState } from "preact/hooks";
import { Checkbox } from "@mini/kit";
import type { Row } from "./core";
import { MoreOptions } from "./MoreOptions";

const text = (v: unknown) => (typeof v === "string" ? v : "");

/** The close-out of one hour. Shown with the hour's id as its key, so each hour starts from its own plan and never from what was
 *  written for the last one. */
export function CloseOut({ hour, energy, setEnergy, onSave, onCancel }: {
  hour: Row | undefined;
  energy: string; setEnergy: (value: string) => void;
  /** `next` is the follow-up, when it goes on the backlog too. */
  onSave: (answers: object, next?: string) => void;
  onCancel: () => void;
}) {
  const [activity, setActivity] = useState(text(hour?.intention));
  const [output, setOutput] = useState(text(hour?.expectedOutput));
  const [score, setScore] = useState(3), [focus, setFocus] = useState(3), [interruptions, setInterruptions] = useState(0);
  const [notes, setNotes] = useState(""), [followUp, setFollowUp] = useState(""), [keep, setKeep] = useState(false);
  // What was planned is most often what was done: it is filled in and selected, so typing replaces it.
  useEffect(() => { const el = document.getElementById("close-activity"); if (el instanceof HTMLInputElement) { el.focus(); el.select(); } }, []);
  const name = text(hour?.intention) || "this hour";
  return <section><h2>Close out</h2>
    <form class="close-form" aria-label={`Close out ${name}`} onSubmit={e => { e.preventDefault(); onSave({ actualActivity: activity, output, score, focus, energy, interruptions, notes, followUp }, keep && followUp.trim() ? followUp.trim() : undefined); }}
      onKeyDown={e => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onCancel(); } }}>
      <label>Actual activity<input id="close-activity" required value={activity} onInput={e => setActivity(e.currentTarget.value)}/></label>
      <label>Output<input value={output} onInput={e => setOutput(e.currentTarget.value)}/></label>
      <label>Value (1–5)<input type="number" min="1" max="5" value={score} onInput={e => setScore(Number(e.currentTarget.value))}/></label>
      <label>Focus (1–5)<input type="number" min="1" max="5" value={focus} onInput={e => setFocus(Number(e.currentTarget.value))}/></label>
      <MoreOptions hasValue={energy !== "Medium" || interruptions > 0 || notes !== "" || followUp !== ""}>
        <label>Energy<select value={energy} onChange={e => setEnergy(e.currentTarget.value)}>{["Low", "Medium", "High"].map(x => <option key={x}>{x}</option>)}</select></label>
        <label>Interruptions<input type="number" min="0" value={interruptions} onInput={e => setInterruptions(Number(e.currentTarget.value))}/></label>
        <label>Follow-up<input value={followUp} onInput={e => setFollowUp(e.currentTarget.value)}/></label>
        {followUp.trim() !== "" && <Checkbox checked={keep} onChange={setKeep} label="Put the follow-up on the backlog"/>}
        <label class="wide">Notes<textarea value={notes} onInput={e => setNotes(e.currentTarget.value)}/></label>
      </MoreOptions>
      <div class="form-acts"><button type="submit" class="primary">Save close-out</button><button type="button" onClick={onCancel}>Cancel</button></div>
    </form></section>;
}

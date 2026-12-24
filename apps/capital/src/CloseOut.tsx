import { useEffect, useRef, useState } from "preact/hooks";
import { Checkbox } from "@mini/kit";
import type { Row } from "./core";
import { withSuggestion } from "./day/closing";
import { HourKnown } from "./day/HourKnown";
import { useHourSuggestion } from "./day/useDay";
import { MoreOptions } from "./MoreOptions";

const text = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown, or: number) => (typeof v === "number" ? v : or);

/** The close-out of one hour. Shown with the hour's id as its key, so each hour starts from its own plan and never from what was
 *  written for the last one. What the day recorded about the hour is offered under "What happened" and put there, after the
 *  person's own words, only by "Use this". An hour that is closed already starts from what was written then, to put it right. */
export function CloseOut({ hour, lookedAt, energy: last, setEnergy: setLast, onSave, onCancel }: {
  hour: Row;
  /** When Today last looked at the other apps (day/useDay.ts). */
  lookedAt: number;
  /** What was picked for the last hour. A closed one shows its own. */ energy: string; setEnergy: (value: string) => void;
  /** `next` is the follow-up, when it goes on the backlog too. */
  onSave: (answers: object, next?: string) => void;
  onCancel: () => void;
}) {
  const again = hour.status === "completed", [own, setOwn] = useState(text(hour.energy) || "Medium");
  const energy = again ? own : last, setEnergy = again ? setOwn : setLast;
  const [activity, setActivity] = useState(again && text(hour.actualActivity) || text(hour.intention));
  const [output, setOutput] = useState(text(again ? hour.output : hour.expectedOutput));
  const [score, setScore] = useState(num(hour.score, 3)), [focus, setFocus] = useState(num(hour.focus, 3)), [interruptions, setInterruptions] = useState(num(hour.interruptions, 0));
  const [notes, setNotes] = useState(text(hour.notes)), [followUp, setFollowUp] = useState(text(hour.followUp)), [keep, setKeep] = useState(false);
  // What was planned is most often what was done: it is filled in, with the cursor after it. It is not selected: the shell shows
  // its card for selected text, which would cover the form.
  useEffect(() => { const el = document.getElementById("close-activity"); if (el instanceof HTMLInputElement) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, []);
  const suggestion = useHourSuggestion(hour, lookedAt), known = activity.includes(suggestion) ? "" : suggestion;
  const useKnown = () => { setActivity(withSuggestion(activity, known)); document.getElementById("close-activity")?.focus(); };
  // The whole form in sight when it opens and when its suggestion comes, not only the field that has focus.
  const form = useRef<HTMLElement>(null), offered = known !== "";
  useEffect(() => { if (form.current?.contains(document.activeElement)) form.current.scrollIntoView?.({ block: "nearest" }); }, [offered]);
  const name = text(hour.intention) || "this hour";
  return <section ref={form} data-flip-key={`close/${text(hour.id)}`}><h2>{again ? "Change this hour" : "Close out"}</h2>
    <form class="close-form" aria-label={`${again ? "Change" : "Close out"} ${name}`} onSubmit={e => { e.preventDefault(); onSave({ actualActivity: activity, output, score, focus, energy, interruptions, notes, followUp }, keep && followUp.trim() ? followUp.trim() : undefined); }}
      onKeyDown={e => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onCancel(); } }}>
      <label class="close-activity">What happened<input id="close-activity" required value={activity} onInput={e => setActivity(e.currentTarget.value)}/></label>
      <HourKnown words={known} onUse={useKnown}/>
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
      <div class="form-acts"><button type="submit" class="primary">{again ? "Save changes" : "Save close-out"}</button><button type="button" onClick={onCancel}>Cancel</button></div>
    </form></section>;
}

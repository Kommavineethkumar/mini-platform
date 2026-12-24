import { useEffect, useState } from "preact/hooks";
import type { Act } from "./actions";
import type { Row } from "./core";
import { focusSoon } from "./focusSoon";
import { MoreOptions } from "./MoreOptions";

/** What happened in one hour. It starts afresh for each hour. */
export function CloseOutForm({ id, hours, act, energy, setEnergy, onClosed }: { id: string; hours: Row[]; act: Act; energy: string; setEnergy: (value: string) => void; onClosed: () => void }) {
  const [activity, setActivity] = useState(""), [output, setOutput] = useState(""), [score, setScore] = useState(3), [focus, setFocus] = useState(3);
  const [interruptions, setInterruptions] = useState(0), [notes, setNotes] = useState(""), [followUp, setFollowUp] = useState("");
  useEffect(() => { document.getElementById("close-activity")?.focus(); }, []);
  const closing = String(hours.find(h => h.id === id)?.intention ?? "this hour");
  const save = async () => {
    if (!await act("hour.close", { id, actualActivity: activity, output, score, focus, energy, interruptions, notes, followUp })) return;
    onClosed();
    focusSoon(() => document.querySelector<HTMLElement>("[data-close-out]") ?? document.getElementById("intention"));
  };
  return <section>
    <h2>Close out</h2>
    <form aria-label={`Close out ${closing}`} onSubmit={e => { e.preventDefault(); void save(); }}>
      <label>Actual activity<input id="close-activity" required value={activity} onInput={e => setActivity(e.currentTarget.value)}/></label>
      <label>Output<input value={output} onInput={e => setOutput(e.currentTarget.value)}/></label>
      <label>Value (1–5)<input type="number" min="1" max="5" value={score} onInput={e => setScore(Number(e.currentTarget.value))}/></label>
      <label>Focus (1–5)<input type="number" min="1" max="5" value={focus} onInput={e => setFocus(Number(e.currentTarget.value))}/></label>
      <MoreOptions hasValue={energy !== "Medium" || interruptions > 0 || notes !== "" || followUp !== ""}>
        <label>Energy<select value={energy} onChange={e => setEnergy(e.currentTarget.value)}>{["Low", "Medium", "High"].map(x => <option key={x}>{x}</option>)}</select></label>
        <label>Interruptions<input type="number" min="0" value={interruptions} onInput={e => setInterruptions(Number(e.currentTarget.value))}/></label>
        <label>Notes<textarea value={notes} onInput={e => setNotes(e.currentTarget.value)}/></label>
        <label>Follow-up<input value={followUp} onInput={e => setFollowUp(e.currentTarget.value)}/></label>
      </MoreOptions>
      <button type="submit" class="primary">Save close-out</button>
    </form>
  </section>;
}

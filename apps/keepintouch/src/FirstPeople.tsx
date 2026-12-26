// The first people: their names typed or pasted, one on each line. Everyone gets the same rhythm unless their line says another,
// and one press beside a name says when they last talked, which is all that is needed to say whose turn it is.
import { BusyButton, Button, Chip, ChipGroup, ErrorNote, Select, TextArea, textPx } from "@mini/kit";
import { useState } from "preact/hooks";
import { addDays, addMonths, type Every } from "./days";
import type { Contact } from "./incoming";
import { readPeople, RHYTHM_CHOICES, saysOf } from "./typed";
import { explain } from "./usePeople";

/** The keyboard goes to the names, once they are drawn. */
export const focusNames = (): void => { requestAnimationFrame(() => document.querySelector<HTMLElement>(".kt-names textarea")?.focus()); };

/** So many get a line of their own; the rest are counted. */
const SHOWN = 8;
type Last = "week" | "month" | "months";
const LAST: readonly { id: Last; label: string; day: (today: string) => string }[] = [
  { id: "week", label: "A week ago", day: (t) => addDays(t, -7) }, { id: "month", label: "A month ago", day: (t) => addMonths(t, -1) }, { id: "months", label: "3 months ago", day: (t) => addMonths(t, -3) },
];

export function FirstPeople({ today, onAdd, onForm, onImport }: { today: string; onAdd: (people: Contact[]) => Promise<void>; /** The whole form, for a press with nothing typed. */ onForm: () => void; onImport: () => void }) {
  const [text, setText] = useState(""), [every, setEvery] = useState<Every>("month"), [last, setLast] = useState<Readonly<Record<string, Last | undefined>>>({});
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const people = readPeople(text), n = people.length;
  async function add() {
    if (busy || !n) return;
    setBusy(true); setError("");
    try {
      await onAdd(people.map((p) => { const said = LAST.find((l) => l.id === last[p.name]); return { ...p, every: p.every ?? every, ...(said ? { talks: [{ date: said.day(today) }] } : {}) }; }));
    } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <div class="kt-names">
      <TextArea ariaLabel="Their names, one on each line" rows={3} value={text} onInput={(v) => { setText(v); setError(""); }} placeholder={"Maya\nTheo, every 2 weeks\nGrandma, family"} />
      {n > 0 && <>
        <p class="muted">When did you last talk? Leave it out if you don't know.</p>
        <ul class="kt-asks">
          {people.slice(0, SHOWN).map((p) => (
            <li key={p.name}>
              <span class="kt-ask-who"><b>{p.name}</b><span class="muted">{saysOf(p, every)}</span></span>
              <ChipGroup label={`Last talked to ${p.name}`}>{LAST.map((l) => <Chip key={l.id} size="sm" pressed={last[p.name] === l.id} onClick={() => setLast((was) => ({ ...was, [p.name]: was[p.name] === l.id ? undefined : l.id }))}>{l.label}</Chip>)}</ChipGroup>
            </li>
          ))}
        </ul>
        {n > SHOWN && <p class="muted">{`And ${n - SHOWN} more.`}</p>}
        <div class="kt-every"><span>{n === 1 ? "Talk to them" : "Talk to each"}</span><Select ariaLabel="How often you want to talk" value={every} onChange={setEvery} width={textPx(150)} options={RHYTHM_CHOICES} /></div>
      </>}
      <ErrorNote error={error} />
      <div class="kt-do">
        {n > 0 ? <BusyButton kind="primary" busy={busy} busyLabel="Adding…" onClick={() => void add()}>{n === 1 ? `Add ${people[0]?.name}` : `Add ${n} people`}</BusyButton> : <Button kind="primary" haspopup="dialog" onClick={onForm}>Add person</Button>}
        {n === 0 && <Button haspopup="dialog" onClick={onImport}>Import contacts</Button>}
      </div>
    </div>
  );
}

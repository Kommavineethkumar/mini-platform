// "Repeat this invoice": how often and from when. What is on it is taken over as it is, so nothing else is asked.
import { BusyButton, Button, Checkbox, Dialog, ErrorNote } from "@mini/kit";
import { useState } from "preact/hooks";
import type { InvoiceOut } from "./answers";
import { dayOf } from "./days";
import { type Terms, termsOf } from "./invoice";
import { dayIn, filled, following, periodIn, periodOf } from "./repeat";
import type { RepeatDid } from "./repeatActions";
import { dueIn, endsIn, rhythmOf, RhythmFields, type RhythmText, startAfter, wrongIn } from "./RhythmFields";
import { api, messageOf } from "./shared";

export function RepeatDialog({ of, usual, onSaved, onClose }: { of: InvoiceOut; /** The terms the person bills with. */ usual?: Terms; onSaved: (r: RepeatDid) => void; onClose: () => void }) {
  const today = dayOf(new Date()), terms = termsOf(of.date, of.due, usual), [t, setT] = useState<RhythmText>(() => ({ every: 1, unit: "month", first: startAfter(of.date, 1, "month", today), lastDay: false, ends: "never", endOn: "", endAfter: 12, dueDays: terms.dueDays, monthEnd: !!terms.dueEndOfNextMonth }));
  const [chosen, setChosen] = useState(false), [follow, setFollow] = useState(true), [wrong, setWrong] = useState<{ at: string; text: string } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  function put(change: Partial<RhythmText>): void {
    setWrong(null); setError("");
    if (change.first !== undefined) setChosen(true);
    const next = { ...t, ...change };
    // Until a day is chosen, the first date is one step after the invoice.
    setT(chosen || change.first !== undefined ? next : { ...next, first: startAfter(of.date, next.every || 1, next.unit, today) });
  }
  const day = chosen ? undefined : dayIn(of.date), step = rhythmOf(t, day), texts = [...of.lines.map((l) => l.what), of.note], period = wrongIn(t) ? null : periodIn(texts, step, of.date);
  /** A line that names the month of this invoice, as it would read on the next one. */
  const words = period && texts.map((x) => { const its = following(x, periodOf({ ...step, period }, of.date)); return its === x ? "" : its; }).find(Boolean), moved = words && filled(words, { ...step, period }, t.first);
  async function save(): Promise<void> {
    const bad = wrongIn(t);
    if (bad || busy) { setWrong(bad); return; }
    setBusy(true); setError("");
    try {
      onSaved(await api.call("invoices.repeat.save.v1", { invoice: of.id, every: t.every ?? 1, unit: t.unit, ...(chosen || t.lastDay ? { first: t.first } : {}), ...(t.lastDay ? { lastDay: true } : {}), ...(t.ends === "never" ? {} : endsIn(t)), ...dueIn(t), ...(moved && !follow ? { followMonth: false } : {}) }));
    } catch (e) { setError(messageOf(e)); setBusy(false); }
  }
  return (
    <Dialog title="Repeat this invoice" sub={`${of.client}, with the lines of ${of.number}. You get a draft each time, and send it yourself.`} width={420} onClose={onClose} typed={[t, follow]}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Repeat invoice</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <ErrorNote error={error} />
        <RhythmFields value={t} onChange={put} today={today} day={day} firstLabel="First date" wrong={wrong} isNew />
        {moved && <Checkbox checked={follow} onChange={setFollow} label={`Keep the ${!/\{(month|quarter|dates)\}/.test(words) ? "year" : "month"} in the text up to date`} sub={`The next one says “${moved}”.`} />}
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

// The small windows of a quote: what the client answered, and the day it was sent.
import { BusyButton, Button, DateField, Dialog, ErrorNote, Field, Segmented } from "@mini/kit";
import { useState } from "preact/hooks";
import { dayOf, daysBetween, longDay } from "./days";
import { useWork } from "./dialogs";
import { type Answer, REASON_MAX } from "./quote";
import type { QuoteRowOut } from "./quoteAnswers";
import { api, type Desk } from "./shared";

/** `is`: the answer that was pressed. One that has an answer already is changed. */
export function AnswerDialog({ of, is, desk, onClose }: { of: QuoteRowOut; is: Answer; desk: Desk; onClose: () => void }) {
  const today = dayOf(new Date()), was = of.state === "accepted" || of.state === "declined" ? of : null;
  const [answer, setAnswer] = useState<Answer>(is), [date, setDate] = useState(was?.answeredOn ?? today), [reason, setReason] = useState(was?.reason ?? ""), { busy, error, run, clear } = useWork(), late = daysBetween(of.until, date);
  const save = (): void => run(async () => { const r = await api.call("invoices.quote.status.v1", { id: of.id, status: answer, date, reason }); onClose(); desk.did(r); await desk.reload(); });
  return (
    <Dialog title={`Answer to ${of.number}`} sub={of.client} width={380} onClose={onClose} typed={[answer, date, reason]}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} onClick={save}>{answer === "accepted" ? "Mark as accepted" : "Mark as declined"}</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <ErrorNote error={error} />
        <Segmented kind="choice" label="What the client said" value={answer} onChange={(v) => { clear(); setAnswer(v); }} items={[{ value: "accepted", label: "Accepted" }, { value: "declined", label: "Declined" }]} />
        <DateField label={answer === "accepted" ? "Accepted on" : "Declined on"} value={date} min={of.sentOn} max={today} onInput={(v) => { clear(); setDate(v); }} hint={answer === "accepted" && late > 0 ? `It held until ${longDay(of.until)}. You can still accept it.` : undefined} />
        <Field label={answer === "accepted" ? "What they said, if you like" : "Why, if they said"} value={reason} onInput={(v) => { clear(); setReason(v.slice(0, REASON_MAX)); }} hint="Only for you. It is not on the quote." />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

export function SentDayDialog({ of, desk, onClose }: { of: QuoteRowOut; desk: Desk; onClose: () => void }) {
  const today = dayOf(new Date()), [date, setDate] = useState(of.sentOn ?? today), { busy, error, run, clear } = useWork();
  const save = (): void => { if (date === of.sentOn) onClose(); else run(async () => { const r = await api.call("invoices.quote.status.v1", { id: of.id, status: "sent", date }); onClose(); desk.did(r); await desk.reload(); }); };
  return (
    <Dialog title={`When ${of.number} was sent`} sub={of.client} width={360} onClose={onClose} typed={date}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} onClick={save}>Save the day</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <ErrorNote error={error} />
        <DateField label="Sent on" value={date} max={today} onInput={(v) => { clear(); setDate(v); }} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

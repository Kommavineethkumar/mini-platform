// A payment between two people, new or to change. What is left after it is said while the person types.
import { BusyButton, Button, DateField, Dialog, ErrorNote, Field, Select, TextArea } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { type PaymentFields, paymentFrom, type Place } from "./costs";
import { currencyOf } from "@mini/types/currencies";
import { ME, NOTE_MAX } from "./group";
import { decimalsToShow, example } from "./money";
import { useSaid } from "./motion";
import { type Desk, type EntryOut, type GroupFull, messageOf, minorOf, personCalled, within } from "./shared";
import { useSaving } from "./useSaving";
import { called, capital, stateWords } from "./words";

export function PaymentForm({ desk, group: g, entry, onSave, onDelete, onClose }: {
  desk: Desk; group: GroupFull; entry?: EntryOut; onSave: (fields: PaymentFields) => Promise<void>; onDelete?: () => void; onClose: () => void;
}) {
  const [next] = g.payments, write = (n: number): string => n.toFixed(decimalsToShow(minorOf(n, g.currency), g.currency));
  // Held by their ids: somebody may be called something else while the form is open.
  const idOf = (name: string | undefined): string | undefined => personCalled(g, name)?.id, nameOf = (id: string): string => g.people.find((p) => p.id === id)?.name ?? "";
  const [fromId, setFrom] = useState(idOf(entry?.from ?? next?.from) ?? g.people[0]?.id ?? ""), [toId, setTo] = useState(idOf(entry?.to ?? next?.to) ?? g.people[1]?.id ?? ""), from = nameOf(fromId), to = nameOf(toId);
  const [amount, setAmount] = useState(entry ? write(entry.amount) : next ? write(next.amount) : ""), [date, setDate] = useState(entry?.date ?? desk.today), [note, setNote] = useState(entry?.note ?? "");
  /** What `f` is to give `t` by the group's own sums, as it is typed; empty when that is nothing. */
  const owed = (f: string, t: string): string => { const p = g.payments.find((x) => x.from === f && x.to === t); return p ? write(p.amount) : ""; };
  /** The amount the form put in itself: it follows the two people until another one is typed. */
  const [offered, setOffered] = useState(entry ? null : amount);
  const [problem, setProblem] = useState<{ at: Place | "all"; help: string } | null>(null), { busy, begin, end } = useSaving(), form = useRef<HTMLFormElement>(null);
  const fields: PaymentFields = { from: fromId, to: toId, amount, date, note };
  const [asOpened] = useState(fields);
  const read = paymentFrom(fields, within(g), desk.today, { id: "", at: 0 });

  /** Each one's balance once this is written down. A payment being changed no longer counts as it was. */
  const left = (name: string, way: 1 | -1): string => {
    const p = personCalled(g, name), was = !entry ? 0 : asOpened.from === p?.id ? entry.amount : asOpened.to === p?.id ? -entry.amount : 0;
    return `${called(p)} ${stateWords(minorOf((p?.balance ?? 0) - was, g.currency) + ("ok" in read ? way * read.ok.amount : 0), !!p?.me, g.currency, desk.say)}`;
  };
  async function save(): Promise<void> {
    if ("help" in read) {
      setProblem(read);
      setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
      return;
    }
    if (!begin()) return;
    // Of a payment there is already, only what was changed here: what another window or the Agent changed meanwhile stays.
    try { await onSave(entry ? Object.fromEntries(Object.entries(fields).filter(([k, v]) => v !== asOpened[k as keyof PaymentFields])) : fields); } catch (e) { setProblem({ at: "all", help: messageOf(e) }); end(); }
  }
  /** Nobody pays themselves: picking the other one turns the two round. */
  function between(f: string, t: string): void {
    setProblem(null); setFrom(idOf(f) ?? ""); setTo(idOf(t) ?? "");
    if (offered !== null && amount === offered) { setAmount(owed(f, t)); setOffered(owed(f, t)); }
  }
  const change = (run: () => void): void => { setProblem(null); run(); };
  const marks = (at: Place) => (problem?.at === at ? { invalid: true, describedBy: "payment-says" } : {});
  const after = "ok" in read ? `${capital(`after this ${left(from, 1)}`)}; ${left(to, -1)}.` : "", said = useSaid(problem ? "" : after);
  const people = g.people.map((p) => ({ value: p.name, label: p.me ? ME : p.name }));
  return (
    <Dialog title={entry ? "Edit payment" : "Record a payment"} sub="Write down money one of you gave another. Mini moves no money." width={440} typed={[fromId, toId, amount, date, note]} onClose={onClose} footer={
      <>
        <p id="payment-says" class="sentence" data-problem={problem ? "" : undefined}>{problem?.help ?? after}</p>
        <p class="sr-only" role="status">{said}</p>
        <p class="sr-only" role="alert">{problem && problem.at !== "all" ? problem.help : ""}</p>
        {onDelete && <Button kind="ghost" class="to-start" icon="trash" onClick={onDelete}>Delete</Button>}
        <Button onClick={onClose}>Cancel</Button>
        <BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{entry ? "Save" : "Record payment"}</BusyButton>
      </>
    }>
      <form ref={form} class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {problem?.at === "all" && <ErrorNote error={problem.help} />}
        <div class="pair">
          <Select label="Who paid" value={from} options={people} onChange={(v) => between(v, v === to ? from : to)} {...marks("paid")} />
          <Select label="Who got it" value={to} options={people} onChange={(v) => between(v === from ? to : from, v)} {...(problem?.at === "to" ? { invalid: true } : {})} />
        </div>
        <div class="pair">
          <Field label={`Amount (${currencyOf(g.currency).symbol})`} value={amount} placeholder={example(g.currency)} onInput={(v) => change(() => setAmount(v))} {...marks("amount")} />
          <DateField label="Day" value={date} onInput={(v) => change(() => setDate(v))} {...marks("date")} />
        </div>
        <TextArea label="Note" value={note} onInput={setNote} rows={2} maxLength={NOTE_MAX} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

// One entry in plain fields. The refund switch and the note wait under "More details", open when one of them is in use.
import { BusyButton, Button, DateField, Dialog, Disclosure, ErrorNote, Field, Select, SettingRow, TextArea, Toggle } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { EntryOut } from "./answers";
import { NOTE_MAX } from "./book";
import { readMoney } from "./entryText";
import { decimalsToShow, toDecimal } from "./money";
import { type Desk, messageOf, minorOf, spending } from "./shared";

export function EntryForm({ desk, entry, onTyped, onClose }: { desk: Desk; entry: EntryOut; /** Whether it holds something that is not saved. */ onTyped?: (on: boolean) => void; onClose: () => void }) {
  const { setup, money } = desk;
  const was = minorOf(entry.amount, money);
  const written = toDecimal(was, money.cash).toFixed(decimalsToShow(was, money.cash, true));
  const [amount, setAmount] = useState(written);
  const [what, setWhat] = useState(entry.what);
  const [category, setCategory] = useState(entry.category);
  const [date, setDate] = useState(entry.date);
  const [back, setBack] = useState(entry.moneyBack);
  const [note, setNote] = useState(entry.note ?? "");
  const [problem, setProblem] = useState<{ amount?: string; date?: string; other?: string }>({});
  const [busy, setBusy] = useState(false);

  const fields = [amount, what, category, date, back, note], holds = JSON.stringify(fields), [first] = useState(holds);
  useEffect(() => { onTyped?.(holds !== first); return () => onTyped?.(false); }, [holds !== first]);

  async function save(): Promise<void> {
    // An amount left as it was is not read again: it may have more decimals than the currency has now.
    const read = amount === written ? { minor: was } : readMoney(amount, money.cash);
    if ("help" in read) { setProblem({ amount: read.help }); return; }
    if (!date) { setProblem({ date: "Choose the day." }); return; }
    setBusy(true);
    setProblem({});
    try {
      const r = await spending.call("spending.update.v1", { id: entry.id, amount: toDecimal(read.minor, money.cash), what, category, date, moneyBack: back, note });
      onClose();
      desk.tell("Entry saved.", r.undo);
      await desk.refresh();
    } catch (e) {
      setProblem({ other: messageOf(e) });
      setBusy(false);
    }
  }

  // What was typed is shown as it is understood, since 8.400 means eight thousand four hundred.
  const typed = amount === written ? null : readMoney(amount, money.cash);
  const categories = setup.categories.filter((c) => !c.hidden || c.name === entry.category);
  return (
    <Dialog title="Edit entry" width={420} typed={fields} onClose={onClose} footer={
      <>
        <Button kind="ghost" class="to-start" icon="trash" onClick={() => { onClose(); desk.remove(entry); }}>Delete</Button>
        <Button onClick={onClose}>Cancel</Button>
        <BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton>
      </>
    }>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <ErrorNote error={problem.other} />
        <div class="pair">
          <Field label={`Amount (${setup.currency.symbol})`} value={amount} onInput={(v) => { setProblem({}); setAmount(v); }} error={problem.amount} hint={typed && "minor" in typed ? money.say(typed.minor) : undefined} />
          <DateField label="Day" value={date} onInput={setDate} error={problem.date} />
        </div>
        <Field label="What it was for" value={what} onInput={setWhat} />
        <Select label="Category" value={category} options={categories.map((c) => ({ value: c.name, label: c.name }))} onChange={setCategory} />
        <Disclosure title="More details" defaultOpen={entry.moneyBack || !!entry.note}>
          <div class="fields">
            <SettingRow first title="Money back" sub="A refund: it lowers the total" control={<Toggle on={back} onChange={setBack} label="Money back" />} />
            <TextArea label="Note" value={note} onInput={setNote} rows={2} maxLength={NOTE_MAX} />
          </div>
        </Disclosure>
        {entry.addedBy && <p class="written-by muted">{`Written here by ${entry.addedBy}. Once you change the amount, the day or the words, it is yours: ${entry.addedBy === "another app" ? "the app" : entry.addedBy} leaves it alone.`}</p>}
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

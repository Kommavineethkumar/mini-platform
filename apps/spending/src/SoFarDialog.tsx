// A rough sum for each category, all at once: the first thing Spending can show is then the whole month, not one coffee.
import { BusyButton, Button, Dialog, ErrorNote, Field } from "@mini/kit";
import { useState } from "preact/hooks";
import { monthName, monthOf } from "./days";
import { type Desk, messageOf, spending, type Undo } from "./shared";
import { askedCategories, readSoFar, SO_FAR_NOTE } from "./soFar";

export function SoFarDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const { setup, money, today } = desk, names = askedCategories(setup.categories).map((c) => c.name), month = monthName(monthOf(today), today);
  const [typed, setTyped] = useState<Record<string, string>>({}), [tried, setTried] = useState(false), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const read = readSoFar(typed, names, money.cash), wrong = tried && "help" in read ? read : null;
  async function save(): Promise<void> {
    if (busy) return;
    setTried(true);
    if ("help" in read) return;
    if (!read.entries.length) { setError("Type an amount beside at least one of them."); return; }
    setBusy(true);
    const undo: Undo[] = [];
    try {
      for (const e of read.entries) {
        const r = await spending.call("spending.add.v1", { ...e, date: today, note: SO_FAR_NOTE });
        if (r.undo) undo.push(r.undo);
      }
      onClose();
      desk.tell(`Added ${money.say(read.minor)} for ${month} so far.`, undo);
    } catch (e) {
      // What was written before it stopped is there already: the dialog goes, so that nothing is written twice.
      if (undo.length) { onClose(); desk.fail(e); } else { setError(messageOf(e)); setBusy(false); }
    }
    await desk.refresh();
  }
  return (
    <Dialog title={`${month} so far`} sub="Roughly what you have spent this month. Leave out what you do not know." width={460} typed={names.map((n) => typed[n] ?? "")} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Adding…" onClick={() => void save()}>{"minor" in read && read.minor ? `Add ${money.say(read.minor)}` : "Add"}</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div class="pair so-far">
          {names.map((n, i) => <Field key={n} label={n} value={typed[n] ?? ""} placeholder="0" autoFocus={i === 0} error={wrong?.category === n ? wrong.help : undefined}
            onInput={(v) => { setError(""); setTried(false); setTyped((t) => ({ ...t, [n]: v })); }} />)}
        </div>
        <ErrorNote error={error} />
        <p class="hint">{`Each becomes one entry of today, in ${setup.currency.name}. You can change or delete them like any other.`}</p>
        <button type="submit" hidden>Add</button>
      </form>
    </Dialog>
  );
}

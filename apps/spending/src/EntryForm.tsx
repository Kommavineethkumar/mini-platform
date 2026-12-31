// One entry in plain fields. The refund switch and the note wait under "More details", open when one of them is in use.
import { BusyButton, Button, DateField, Dialog, Disclosure, ErrorNote, Field, Select, SettingRow, TextArea, Toggle, toWrongField } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { EntryOut } from "./answers";
import { toBelongings } from "./toBelongings";
import { NOTE_MAX } from "./book";
import { readMoney } from "./entryText";
import { sameWords } from "./guess";
import { decimalsToShow, toDecimal } from "./money";
import { type Desk, messageOf, minorOf, spending } from "./shared";

/** As many as one step moves (worker.ts). */
const ALIKE_MAX = 500;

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
  const [handing, setHanding] = useState(false), [notKept, setNotKept] = useState("");

  const fields = [amount, what, category, date, back, note], holds = JSON.stringify(fields), [first] = useState(holds);
  useEffect(() => { onTyped?.(holds !== first); return () => onTyped?.(false); }, [holds !== first]);
  /** After one entry of a shop went to another category: the rest of them, often from the same statement, still in the old one. */
  async function alike(e: EntryOut): Promise<string[]> {
    if (!e.what) return [];
    const { entries } = await spending.call("spending.search.v1", { query: e.what.replace(/\d+/g, " ").trim() || e.what, limit: ALIKE_MAX });
    return entries.filter((x) => x.id !== e.id && x.category === e.category && sameWords(x.what, e.what)).map((x) => x.id);
  }
  async function move(ids: string[], to: string): Promise<void> {
    try { const r = await spending.call("spending.categories.set.v1", { entries: ids.map((id) => ({ id, category: to })) }); desk.tell(r.message, r.undo); await desk.refresh(); } catch (e) { desk.fail(e); }
  }

  async function save(): Promise<void> {
    if (busy) return;
    // An amount left as it was is not read again: it may have more decimals than the currency has now.
    const read = amount === written ? { minor: was } : readMoney(amount, money.cash);
    if ("help" in read) { setProblem({ amount: read.help }); toWrongField(); return; }
    if (!date) { setProblem({ date: "Choose the day." }); toWrongField(); return; }
    setBusy(true);
    setProblem({});
    try {
      // Only what was changed here is sent: what an import, another window or the Agent changed meanwhile stays.
      const r = await spending.call("spending.update.v1", {
        id: entry.id, ...(amount === written ? {} : { amount: toDecimal(read.minor, money.cash) }), ...(what === entry.what ? {} : { what }), ...(category === entry.category ? {} : { category }),
        ...(date === entry.date ? {} : { date }), ...(back === entry.moneyBack ? {} : { moneyBack: back }), ...(note === (entry.note ?? "") ? {} : { note }),
      });
      onClose();
      const more = category !== entry.category && r.entry.what === entry.what ? await alike(entry).catch(() => []) : [];
      desk.tell(more.length ? `Entry saved. ${more.length === 1 ? "1 more like it is" : `${more.length} more like it are`} in ${entry.category}.` : "Entry saved.", r.undo ?? undefined,
        more.length ? { label: `Move ${more.length === 1 ? "it" : "them"} to ${r.entry.category}`, run: () => void move(more, r.entry.category) } : undefined);
      await desk.refresh();
    } catch (e) {
      setProblem({ other: messageOf(e) });
      setBusy(false);
    }
  }

  const now = useRef(holds);
  now.current = holds;
  /** Belongings has its form open with it, so this one is done, unless something was typed here meanwhile. */
  async function keep(): Promise<void> {
    if (handing) return;
    setHanding(true);
    setNotKept("");
    try { if (await toBelongings(entry) && now.current === first) onClose(); } catch (e) { setNotKept(messageOf(e)); }
    setHanding(false);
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
            {/* What is saved is handed over, so not while something here is not. */}
            {!entry.moneyBack && holds === first && <SettingRow title="Something that lasts?" sub="Keep its price, the day you bought it and its warranty" control={<Button size="sm" disabled={busy || handing} onClick={() => void keep()}>Keep it in Belongings</Button>} />}
            <ErrorNote error={notKept} />
          </div>
        </Disclosure>
        {entry.addedBy && <p class="written-by muted">{`Written here by ${entry.addedBy}. Once you change the amount, the day or the words, it is yours: ${entry.addedBy === "another app" ? "the app" : entry.addedBy} leaves it alone.`}</p>}
        {entry.partOf !== undefined && <p class="written-by muted">{`Part of ${money.say(minorOf(entry.partOf, money))}, which you split over categories.`}</p>}
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

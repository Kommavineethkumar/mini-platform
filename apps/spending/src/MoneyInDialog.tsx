// Money that came in during a month: what there is, and one form to write down or change a payment. It opens from the line under the
// month's total, from the menu, from a search and from Mini's bar.
import { BusyButton, Button, DateField, Dialog, ErrorNote, Field, IconButton, ListRow, Skeleton, toWrongField } from "@mini/kit";
import { columnDecimals } from "@mini/sdk/view-money";
import { useEffect, useRef, useState } from "preact/hooks";
import { dayTitle, monthName, monthOf } from "./days";
import { readMoney } from "./entryText";
import { IN_MONTH_MAX, type IncomeMonths, type IncomeOut, moreWords } from "./income";
import { decimalsToShow, toDecimal } from "./money";
import { type Desk, messageOf, minorOf, spending } from "./shared";

export function MoneyInDialog({ desk, month, open, version, onTyped, onClose }: { desk: Desk; month: string; /** One to open at once, by its id. */ open?: string | undefined; version: number; /** Whether its form holds something that is not saved. */ onTyped?: (on: boolean) => void; onClose: () => void }) {
  const { money, today } = desk, minor = (n: number): number => minorOf(n, money);
  const [data, setData] = useState<IncomeMonths | null>(null), [error, setError] = useState(""), [form, setForm] = useState<IncomeOut | "new" | null>(null);
  const first = useRef(true), list = useRef<HTMLDivElement>(null);
  /** Those being deleted: a second press of a double click would fail, and put its words in place of Undo. */
  const going = useRef(new Set<string>());
  useEffect(() => {
    let on = true;
    spending.call("spending.income.list.v1", { month, limit: IN_MONTH_MAX }).then((d) => {
      if (!on) return;
      setData(d);
      setError("");
      // With none there yet, writing one down is what it was opened for.
      if (first.current) setForm(d.entries.find((e) => e.id === open) ?? (d.count ? null : "new"));
      first.current = false;
    }, (e) => { if (on) setError(messageOf(e)); });
    return () => { on = false; };
  }, [month, version]);

  function remove(e: IncomeOut): void {
    if (going.current.has(e.id)) return;
    going.current.add(e.id);
    spending.call("spending.income.delete.v1", { id: e.id }).then((r) => {
      if (data?.count === 1) onClose(); else list.current?.querySelector<HTMLElement>(".mini-lr-main")?.focus();
      desk.tell(`Deleted ${money.say(minor(e.amount))} that came in${e.what ? ` for ${e.what}` : ""}.`, r.undo);
      return desk.refresh();
    }).catch(desk.fail).finally(() => going.current.delete(e.id));
  }
  if (form) return <IncomeForm desk={desk} was={form === "new" ? null : form} day={month === monthOf(today) ? today : `${month}-01`} onTyped={onTyped} onBack={data?.count ? () => setForm(null) : onClose} onSaved={(e) => { if (monthOf(e.date) !== month || !data?.count) onClose(); else setForm(null); }} remove={(e) => { setForm(null); remove(e); }} />;

  const decimals = columnDecimals(data?.entries.map((e) => minor(e.amount)) ?? [], money.cash);
  return (
    <Dialog title={`Money in, ${monthName(month, today)}`} width={440} onClose={onClose} footer={<><Button icon="plus" class="to-start" onClick={() => setForm("new")}>Add money in</Button><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <div ref={list} class="money-in">
        <ErrorNote error={error} />
        {!data && !error && <Skeleton height={44} />}
        {data && <p role="status">{data.count ? `${moreWords(minor(data.total), minor(data.more), money.say)}.` : "Nothing that came in is written down."}</p>}
        {!!data?.count && (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          <ul role="list" class="mini-home-list">
            {data.entries.map((e) => (
              <li key={e.id}><ListRow wrap title={e.what || "Money in"} sub={dayTitle(e.date, today)} onClick={() => setForm(e)} trail={<span class="num">{money.column(minor(e.amount), decimals)}</span>}
                actions={<IconButton icon="trash" label={`Delete ${e.what || "money in"}, ${money.say(minor(e.amount))}`} onClick={() => remove(e)} />} /></li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

function IncomeForm({ desk, was, day, onTyped, onBack, onSaved, remove }: { desk: Desk; was: IncomeOut | null; /** The day of a new one. */ day: string; onTyped?: ((on: boolean) => void) | undefined; onBack: () => void; onSaved: (e: IncomeOut) => void; remove: (e: IncomeOut) => void }) {
  const { money, setup } = desk, kept = was ? minorOf(was.amount, money) : 0, written = was ? toDecimal(kept, money.cash).toFixed(decimalsToShow(kept, money.cash, true)) : "";
  const [amount, setAmount] = useState(written), [what, setWhat] = useState(was?.what ?? ""), [date, setDate] = useState(was?.date ?? day);
  const [problem, setProblem] = useState<{ amount?: string; date?: string; other?: string }>({}), [busy, setBusy] = useState(false);
  const changed = amount !== written || what !== (was?.what ?? "") || date !== (was?.date ?? day);
  useEffect(() => { onTyped?.(changed); return () => onTyped?.(false); }, [changed]);
  async function save(): Promise<void> {
    if (busy) return;
    const read = was && amount === written ? { minor: kept } : readMoney(amount, money.cash);
    if ("help" in read) { setProblem({ amount: read.help }); toWrongField(); return; }
    if (!date) { setProblem({ date: "Choose the day." }); toWrongField(); return; }
    setBusy(true);
    setProblem({});
    try {
      const value = toDecimal(read.minor, money.cash);
      // Only what was changed here is sent, so that what another window changed meanwhile stays.
      const r = was ? await spending.call("spending.income.update.v1", { id: was.id, ...(amount === written ? {} : { amount: value }), ...(what === was.what ? {} : { what }), ...(date === was.date ? {} : { date }) }) : await spending.call("spending.income.add.v1", { amount: value, what, date });
      desk.tell(was ? "Money in saved." : `Added ${money.say(read.minor)} that came in${r.entry.what ? ` for ${r.entry.what}` : ""}.`, r.undo ?? undefined);
      await desk.refresh();
      onSaved(r.entry);
    } catch (e) {
      setProblem({ other: messageOf(e) });
      setBusy(false);
    }
  }
  const typed = amount === written ? null : readMoney(amount, money.cash);
  return (
    <Dialog title={was ? "Edit money in" : "Add money in"} sub={was ? undefined : "Pay, a sale or a gift. It changes no budget and is not counted as spending."} width={420} typed={[amount, what, date]} onClose={onBack} footer={
      <>
        {was && <Button kind="ghost" class="to-start" icon="trash" onClick={() => remove(was)}>Delete</Button>}
        <Button onClick={onBack}>Cancel</Button>
        <BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{was ? "Save" : "Add"}</BusyButton>
      </>
    }>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <ErrorNote error={problem.other} />
        <div class="pair">
          <Field label={`Amount (${setup.currency.symbol})`} value={amount} autoFocus={!was} onInput={(v) => { setProblem({}); setAmount(v); }} error={problem.amount} hint={typed && "minor" in typed ? money.say(typed.minor) : undefined} />
          <DateField label="Day" value={date} onInput={setDate} error={problem.date} />
        </div>
        <Field label="What it was" value={what} placeholder="Salary" onInput={setWhat} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

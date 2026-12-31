// The two dialogs of the budgets: one budget (of a category, or for the whole month), and several at once from what is usually spent.
import { BusyButton, Button, Checkbox, Dialog, ErrorNote, Field, LinkButton, Select, toWrongField } from "@mini/kit";
import { useState } from "preact/hooks";
import type { BudgetsOut } from "./budgetsOut";
import { monthName, monthOf } from "./days";
import { readMoney } from "./entryText";
import { decimalsToShow, toDecimal } from "./money";
import { type Desk, messageOf, minorOf, spending, type Undo } from "./shared";

/** Which budget: the whole month's, a category's, or one of a category still to be chosen from `names`. */
export type Asked = { whole: true } | { category: string } | { names: string[] };

/** An amount as a person types it: "5200", "12.50". */
function typedOf(amount: number, desk: Desk): string {
  const { cash } = desk.money, minor = minorOf(amount, desk.money);
  return toDecimal(minor, cash).toFixed(decimalsToShow(minor, cash, true));
}
/** "a month in the last 3 full months", or "last month" when there is only that one. */
const sinceWords = (n: number): string => (n === 1 ? "last month" : `a month in the last ${n} full months`);

export function BudgetDialog({ desk, data, asked, onClose }: { desk: Desk; data: Pick<BudgetsOut, "budgets" | "without" | "usual" | "usualFrom">; asked: Asked; onClose: () => void }) {
  const { setup, money, today } = desk, names = "names" in asked ? asked.names : [];
  const [chosen, setChosen] = useState("category" in asked ? asked.category : names[0] ?? "");
  const whole = "whole" in asked, name = whole ? "" : chosen, kept = setup.categories.find((c) => c.name === name);
  const was = whole ? setup.limit : kept?.limit ?? null, wasCarried = !!kept?.carryOver;
  const written = was === null ? "" : typedOf(was, desk), [text, setText] = useState(written), [carries, setCarries] = useState(wasCarried);
  const [help, setHelp] = useState<string | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const usual = whole ? data.usual : [...data.budgets, ...data.without].find((b) => b.category === name)?.usual ?? null;
  // An amount left as it was is not read again: kept with more decimals than the currency has now, 12.505 would be read as thousands.
  const read = was !== null && text === written ? { minor: minorOf(was, money) } : text.trim() ? readMoney(text, money.cash) : null, month = monthName(monthOf(today), today);

  async function write(limit: number | null, carryOver: boolean, done: string): Promise<void> {
    setBusy(true);
    try {
      const r = await spending.call("spending.limit.set.v1", { limit, ...(whole ? {} : { category: name }), ...(limit !== null && carryOver !== wasCarried ? { carryOver } : {}) });
      onClose();
      desk.tell(done, r.undo);
      await desk.refresh();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }
  function save(): void {
    if (busy) return;
    if (!read) { setHelp("Type how much it may be in a month."); toWrongField(); return; }
    if ("help" in read) { setHelp(read.help); toWrongField(); return; }
    if (was !== null && read.minor === minorOf(was, money) && carries === wasCarried) { onClose(); return; }
    void write(toDecimal(read.minor, money.cash), carries, `${whole ? "The whole month" : name} has a budget of ${money.say(read.minor)}.`);
  }
  return (
    <Dialog title={whole ? "Budget for the whole month" : "names" in asked ? "Add a budget" : `Budget for ${name}`} sub={`It counts from ${month} on. Earlier months keep what they had.`} width={420} typed={[text.trim(), carries, chosen]} onClose={onClose}
      footer={<>
        {was !== null && <Button kind="ghost" class="to-start" icon="trash" disabled={busy} onClick={() => void write(null, false, whole ? "Removed the budget for the whole month." : `Removed the budget for ${name}.`)}>Remove</Button>}
        <Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>Save</BusyButton>
      </>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <ErrorNote error={error} />
        {names.length > 0 && <Select label="Category" value={chosen} onChange={(v) => { setChosen(v); setHelp(null); }} options={names.map((n) => ({ value: n, label: n }))} />}
        <div class="budget-amount">
          <Field label={`Each month (${setup.currency.symbol})`} value={text} autoFocus={!names.length} error={help ?? undefined} hint={read && "minor" in read ? money.say(read.minor) : undefined} onInput={(v) => { setHelp(null); setText(v); }} />
          {usual !== null && <p class="hint">{`You spent about ${money.say(minorOf(usual, money))} ${sinceWords(data.usualFrom)}. `}<LinkButton size="inline" onClick={() => { setHelp(null); setText(typedOf(usual, desk)); }}>Use this</LinkButton></p>}
        </div>
        {!whole && <Checkbox checked={carries} onChange={setCarries} label="Move what is left into the next month" sub={wasCarried ? "What goes over is taken off the next month." : `Counted from ${month}. What goes over is taken off the next month.`} />}
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

/** Several at once: what is usually spent in each category without a budget, to change before it is saved. */
export function FillDialog({ desk, data, onClose }: { desk: Desk; data: Pick<BudgetsOut, "without" | "usualFrom">; onClose: () => void }) {
  const { money, setup } = desk;
  const [rows] = useState(() => data.without.flatMap((c) => (c.usual === null || setup.categories.some((x) => x.hidden && x.name === c.category) ? [] : [{ name: c.category, usual: c.usual }])));
  const [typed, setTyped] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.name, typedOf(r.usual, desk)])));
  const [bad, setBad] = useState<{ name: string; help: string } | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  /** What is saved already when it stopped halfway: it can be taken back once the dialog goes. */
  const [done, setDone] = useState<{ names: string[]; undo: Undo[] }>({ names: [], undo: [] });
  const left = rows.filter((r) => !done.names.includes(r.name)).map((r) => ({ ...r, read: typed[r.name]?.trim() ? readMoney(typed[r.name] ?? "", money.cash) : null }));
  const good = left.flatMap((r) => (r.read && "minor" in r.read ? [{ name: r.name, minor: r.read.minor }] : [])), many = (n: number): string => `${n} ${n === 1 ? "budget" : "budgets"}`;

  function leave(now = done): void {
    onClose();
    if (now.names.length) desk.tell(`Set ${many(now.names.length)}.`, now.undo);
  }
  async function save(): Promise<void> {
    if (busy) return;
    for (const r of left) if (r.read && "help" in r.read) { setBad({ name: r.name, help: r.read.help }); return; }
    if (!good.length) { setError("Leave an amount beside at least one of them."); return; }
    setBusy(true);
    const now = { names: [...done.names], undo: [...done.undo] };
    try {
      for (const g of good) { now.undo.push((await spending.call("spending.limit.set.v1", { category: g.name, limit: toDecimal(g.minor, money.cash) })).undo); now.names.push(g.name); }
      leave(now);
    } catch (e) {
      setDone(now); setBusy(false);
      setError(now.names.length ? `${messageOf(e)} Set already: ${now.names.join(", ")}. The rest is still here.` : messageOf(e));
    }
    await desk.refresh();
  }
  return (
    <Dialog title="Budgets from what you spend" sub={`About what you spent ${sinceWords(data.usualFrom)}. Change any of them, or empty one to leave it out.`} width={460} typed={rows.map((r) => typed[r.name] ?? "")} onClose={() => leave()}
      footer={<><Button onClick={() => leave()}>{done.names.length ? "Close" : "Cancel"}</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{good.length ? `Set ${many(good.length)}` : "Set budgets"}</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div class="pair so-far">
          {left.map((r, i) => <Field key={r.name} label={r.name} value={typed[r.name] ?? ""} placeholder="No budget" autoFocus={i === 0} error={bad?.name === r.name ? bad.help : undefined} onInput={(v) => { setBad(null); setError(null); setTyped((t) => ({ ...t, [r.name]: v })); }} />)}
        </div>
        <ErrorNote error={error} />
        <p class="hint" role="status">{`Together ${money.say(good.reduce((n, g) => n + g.minor, 0))} a month.`}</p>
        <button type="submit" hidden>Set budgets</button>
      </form>
    </Dialog>
  );
}

// One payment: what it came to, and for a bill paid by hand whether it is paid. “Paid” on a bill that changes each time opens it
// too, with the amount ready to be typed over.
import { mini } from "@mini/sdk";
import { BusyButton, Button, DateField, Dialog, ErrorNote, Field, SettingRow, Toggle } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { sayAmount, typedAmount, useMoney } from "./amounts";
import { currencyOf } from "@mini/types/currencies";
import { fullDate, isDay } from "./days";
import { readMoney, toDecimal } from "@mini/sdk/money";
import type { BillOut, PastPayment } from "./outlook";
import { explain } from "./useBills";
import type { Spending } from "./useSpending";

export interface PaymentChange { date: string; amount?: number; paid?: boolean; /** The day it was paid, when that was not today. */ paidOn?: string; /** Put into Spending, or take out of it. */ inSpending?: boolean }

export function PaymentDialog({ bill, payment, paying, today, spending, onSave, onClose }: { bill: Pick<BillOut, "name">; today: string; spending: Spending; payment: PastPayment; /** Opened by “Paid”: saving marks it. */ paying?: boolean; onSave: (v: PaymentChange) => Promise<void>; onClose: () => void }) {
  const m = useMoney(), was = typedAmount(m, payment.amount), box = useRef<HTMLDivElement>(null);
  const [amount, setAmount] = useState(was);
  const [paid, setPaid] = useState(paying || payment.paid || false);
  const there = !!payment.inSpending, [into, setInto] = useState(there);
  const wasOn = payment.paidOn ?? today, [on, setOn] = useState(wasOn), [wrongDay, setWrongDay] = useState("");
  const [wrong, setWrong] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // The amount is selected to be typed over, not to be asked about: Mini's card for selected words would cover this dialog.
    const stop = mini.ui.selectionFrom(() => ({ private: true })), input = box.current?.querySelector("input");
    input?.focus(); input?.select();
    return stop;
  }, []);

  const canWrite = !paying && spending.there && (payment.paid === undefined ? payment.date <= today : paid);

  const read = amount === was ? null : readMoney(amount, m.cash);
  async function save() {
    if (busy) return;
    if (read && "help" in read) { setWrong(read.help); box.current?.querySelector("input")?.focus(); return; }
    const moved = payment.paid !== undefined && paid && on !== wasOn;
    if (moved && (!isDay(on) || on > today)) { setWrongDay(isDay(on) ? "This day is still to come." : "Choose the day you paid it."); return; }
    // An estimate that is saved is what it came to.
    const came = read ? toDecimal(read.minor, m.cash) : payment.estimated ? payment.amount : undefined;
    const marked = payment.paid !== undefined && (paid !== payment.paid || came !== undefined || moved), put = canWrite && into !== there;
    if (came === undefined && !marked && !put) { onClose(); return; }
    setBusy(true); setError("");
    try { await onSave({ date: payment.date, ...(came === undefined ? {} : { amount: came }), ...(marked ? { paid } : {}), ...(moved ? { paidOn: on } : {}), ...(put ? { inSpending: into } : {}) }); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title={paying ? `Paid: ${bill.name}` : bill.name} sub={`Payment of ${fullDate(payment.date)}`} width={380} typed={[amount, paid, on, into]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{paying ? "Mark as paid" : "Save"}</BusyButton></>}>
      <div ref={box} class="bi-form">
        <Field label={`What it came to (${currencyOf(m.cash.code).symbol})`} value={amount} error={wrong || undefined} onInput={(v) => { setWrong(""); setAmount(v); }} onEnter={() => void save()}
          hint={read && "minor" in read && /[.,'\s]/.test(amount) ? sayAmount(m, toDecimal(read.minor, m.cash)) : undefined} />
        {!paying && payment.paid !== undefined && <SettingRow first title="Paid" control={<Toggle on={paid} onChange={setPaid} label="Paid" />} />}
        {payment.paid !== undefined && paid && <DateField label="Paid on" value={on} max={today} error={wrongDay || undefined} onInput={(v) => { setWrongDay(""); setOn(v); }} />}
        {canWrite && <SettingRow first={payment.paid === undefined} title="In Spending" sub={spending.there && !spending.ready ? spending.why : undefined} control={spending.there && spending.ready ? <Toggle on={into} onChange={setInto} label="In Spending" /> : undefined} />}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

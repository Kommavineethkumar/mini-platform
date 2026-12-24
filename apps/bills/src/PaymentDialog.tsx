// One payment: what it came to, and for a bill paid by hand whether it is paid. “Paid” on a bill that changes each time opens it
// too, with the amount ready to be typed over.
import { BusyButton, Button, Dialog, ErrorNote, Field, SettingRow, Toggle } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { sayAmount, typedAmount, useMoney } from "./amounts";
import { currencyOf } from "./currencies";
import { fullDate } from "./days";
import { readMoney, toDecimal } from "./money";
import type { BillOut, PastPayment } from "./outlook";
import { bills, explain } from "./useBills";
import type { Spending } from "./useSpending";

export interface PaymentChange { date: string; amount?: number; paid?: boolean; /** Put into Spending, or take out of it. */ inSpending?: boolean }

export function PaymentDialog({ bill, payment, paying, today, spending, onSave, onClose }: { bill: Pick<BillOut, "id" | "name">; today: string; spending: Spending; payment: PastPayment; /** Opened by “Paid”: saving marks it. */ paying?: boolean; onSave: (v: PaymentChange) => Promise<void>; onClose: () => void }) {
  const m = useMoney(), was = typedAmount(m, payment.amount), box = useRef<HTMLDivElement>(null);
  const [amount, setAmount] = useState(was);
  const [paid, setPaid] = useState(paying || payment.paid || false);
  // What Bills remembers shows at once; Spending is asked too, since the entry may have been deleted there.
  const [there, setThere] = useState(!!payment.inSpending), [into, setInto] = useState(there);
  const [wrong, setWrong] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { const input = box.current?.querySelector("input"); input?.focus(); input?.select(); }, []);

  const canWrite = !paying && spending.there && (payment.paid === undefined ? payment.date <= today : paid);
  useEffect(() => {
    if (!there || !canWrite) return;
    bills.call("bills.spending.state.v1", { id: bill.id }).then((s) => { if (s.ready && !s.dates.includes(payment.date)) { setThere(false); setInto(false); } }, () => {});
  }, []);

  const read = amount === was ? null : readMoney(amount, m.cash);
  async function save() {
    if (busy) return;
    if (read && "help" in read) { setWrong(read.help); box.current?.querySelector("input")?.focus(); return; }
    // An estimate that is saved is what it came to.
    const came = read ? toDecimal(read.minor, m.cash) : payment.estimated ? payment.amount : undefined;
    const marked = payment.paid !== undefined && (paid !== payment.paid || came !== undefined), moved = canWrite && into !== there;
    if (came === undefined && !marked && !moved) { onClose(); return; }
    setBusy(true); setError("");
    try { await onSave({ date: payment.date, ...(came === undefined ? {} : { amount: came }), ...(marked ? { paid } : {}), ...(moved ? { inSpending: into } : {}) }); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title={paying ? `Paid: ${bill.name}` : bill.name} sub={`Payment of ${fullDate(payment.date)}`} width={380} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{paying ? "Mark as paid" : "Save"}</BusyButton></>}>
      <div ref={box} class="bi-form">
        <Field label={`What it came to (${currencyOf(m.cash.code).symbol})`} value={amount} error={wrong || undefined} onInput={(v) => { setWrong(""); setAmount(v); }} onEnter={() => void save()}
          hint={read && "minor" in read && /[.,'\s]/.test(amount) ? sayAmount(m, toDecimal(read.minor, m.cash)) : undefined} />
        {!paying && payment.paid !== undefined && <SettingRow first title="Paid" control={<Toggle on={paid} onChange={setPaid} label="Paid" />} />}
        {canWrite && <SettingRow first={payment.paid === undefined} title="In Spending" sub={spending.there && !spending.ready ? spending.why : undefined} control={spending.there && spending.ready ? <Toggle on={into} onChange={setInto} label="In Spending" /> : undefined} />}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

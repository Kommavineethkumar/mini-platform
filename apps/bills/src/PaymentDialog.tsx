// One payment: what it came to, and for a bill paid by hand whether it is paid. “Paid” on a bill that changes each time opens it
// too, with the amount ready to be typed over.
import { BusyButton, Button, Dialog, ErrorNote, Field, SettingRow, Toggle } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { sayAmount, typedAmount, useMoney } from "./amounts";
import { currencyOf } from "./currencies";
import { fullDate } from "./days";
import { readMoney, toDecimal } from "./money";
import type { PastPayment } from "./outlook";
import { explain } from "./useBills";

export interface PaymentChange { date: string; amount?: number; paid?: boolean }

export function PaymentDialog({ name, payment, paying, onSave, onClose }: { name: string; payment: PastPayment; /** Opened by “Paid”: saving marks it. */ paying?: boolean; onSave: (v: PaymentChange) => Promise<void>; onClose: () => void }) {
  const m = useMoney(), was = typedAmount(m, payment.amount), box = useRef<HTMLDivElement>(null);
  const [amount, setAmount] = useState(was);
  const [paid, setPaid] = useState(paying || payment.paid || false);
  const [wrong, setWrong] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { const input = box.current?.querySelector("input"); input?.focus(); input?.select(); }, []);

  const read = amount === was ? null : readMoney(amount, m.cash);
  async function save() {
    if (busy) return;
    if (read && "help" in read) { setWrong(read.help); box.current?.querySelector("input")?.focus(); return; }
    // An estimate that is saved is what it came to.
    const came = read ? toDecimal(read.minor, m.cash) : payment.estimated ? payment.amount : undefined;
    if (came === undefined && paid === payment.paid) { onClose(); return; }
    if (came === undefined && payment.paid === undefined) { onClose(); return; }
    setBusy(true); setError("");
    try { await onSave({ date: payment.date, ...(came === undefined ? {} : { amount: came }), ...(payment.paid === undefined ? {} : { paid }) }); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title={paying ? `Paid: ${name}` : name} sub={`Payment of ${fullDate(payment.date)}`} width={380} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{paying ? "Mark as paid" : "Save"}</BusyButton></>}>
      <div ref={box} class="bi-form">
        <Field label={`What it came to (${currencyOf(m.cash.code).symbol})`} value={amount} error={wrong || undefined} onInput={(v) => { setWrong(""); setAmount(v); }} onEnter={() => void save()}
          hint={read && "minor" in read && /[.,'\s]/.test(amount) ? sayAmount(m, toDecimal(read.minor, m.cash)) : undefined} />
        {!paying && payment.paid !== undefined && <SettingRow first title="Paid" control={<Toggle on={paid} onChange={setPaid} label="Paid" />} />}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

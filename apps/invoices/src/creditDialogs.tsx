// The small windows of credit notes: how much of which line is taken back, and money that was given back to the client. What it comes to
// is worked out by the worker each time (`invoices.credit.preview.v1`), so the window and the credit note say the same.
import { BusyButton, Button, DateField, Dialog, ErrorNote, Field, LinkButton, Skeleton, toWrongField } from "@mini/kit";
import { currencyOf } from "@mini/types/currencies";
import { useEffect, useRef, useState } from "preact/hooks";
import { type InvoiceOut, minorOf } from "./answers";
import { REASON_MAX } from "./credit";
import type { CreditLook } from "./creditActions";
import type { CreditOut } from "./creditAnswers";
import { dayOf } from "./days";
import { useWork } from "./dialogs";
import { inField, readAmount, readQuantity, toDecimal } from "./money";
import { api, type Desk, messageOf, w } from "./shared";

const LOOK_MS = 120;

export function CreditDialog({ of, desk, onMade, onClose }: { of: Pick<InvoiceOut, "id" | "number" | "client" | "currency" | "date" | "sentOn">; desk: Desk; onMade: (c: CreditOut) => void; onClose: () => void }) {
  const today = dayOf(new Date()), first = of.sentOn && of.sentOn < of.date ? of.sentOn : of.date;
  const [look, setLook] = useState<CreditLook | null>(null), [typed, setTyped] = useState<Record<number, string>>({}), [asOpened, setAsOpened] = useState<Record<number, string>>({}), [reason, setReason] = useState(""), [date, setDate] = useState(today);
  const [wrong, setWrong] = useState<{ line: number; text: string } | null>(null), [unread, setUnread] = useState(""), { busy, error, run, clear } = useWork(), form = useRef<HTMLFormElement>(null), asked = useRef(0);
  /** The lines of which something is left, and what is typed for each: an empty box is none of it. */
  const lines = look?.lines.filter((l) => l.left > 0) ?? [], money = (n: number): string => w.full(minorOf(n, of.currency), of.currency);
  function read(from: Record<number, string>): { line: number; quantity: number }[] | { line: number; text: string } {
    const out: { line: number; quantity: number }[] = [];
    for (const l of lines) {
      const text = (from[l.line] ?? "").trim(), quantity = readQuantity(text || "0");
      if ("help" in quantity) return { line: l.line, text: quantity.help };
      if (quantity.value > l.left * 1000) return { line: l.line, text: `Only ${w.number(l.left)} can be taken back.` };
      if (quantity.value) out.push({ line: l.line, quantity: quantity.value / 1000 });
    }
    return out;
  }
  useEffect(() => {
    let live = true;
    api.call("invoices.credit.preview.v1", { id: of.id }).then((r) => { if (!live) return; const all = Object.fromEntries(r.lines.filter((l) => l.left > 0).map((l) => [l.line, String(l.left)])); setLook(r); setTyped(all); setAsOpened(all); }, (e: unknown) => { if (live) setUnread(messageOf(e)); });
    return () => { live = false; };
  }, []);
  const there = !!look;
  useEffect(() => { const box = there && form.current?.querySelector<HTMLInputElement>("input"); if (box) { box.focus(); box.select(); } }, [there]);
  function change(next: Record<number, string>): void {
    clear(); setTyped(next);
    const got = read(next), turn = ++asked.current;
    if (!Array.isArray(got)) { setWrong(got); return; }
    setWrong(null);
    setTimeout(() => { if (turn === asked.current) api.call("invoices.credit.preview.v1", { id: of.id, lines: got }).then((r) => { if (turn === asked.current) setLook(r); }, () => { /* said when it is made */ }); }, LOOK_MS);
  }
  const save = (): void => {
    const got = read(typed);
    if (!look) return;
    if (!Array.isArray(got)) { setWrong(got); toWrongField(); return; }
    if (!got.length) { setWrong({ line: lines[0]?.line ?? 0, text: "Say how much of which line to take back." }); toWrongField(); return; }
    run(async () => { const r = await api.call("invoices.credit.v1", { id: of.id, lines: got, date, ...(reason.trim() ? { reason } : {}) }); onClose(); if (r.undo) desk.did({ ...r, undo: r.undo }); else desk.say(r.message); onMade(r.creditNote); await desk.reload(); });
  };
  const all = lines.every((l) => (typed[l.line] ?? "").trim() === String(l.left)), amount = (line: number): number => look?.lines.find((l) => l.line === line)?.amount ?? 0;
  return (
    <Dialog title={`Credit note for ${of.number}`} sub="It takes back all or a part of an invoice that the client has already." width={480} onClose={onClose} typed={[typed === asOpened ? {} : typed, reason, date]}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} disabled={!look} onClick={save}>Make credit note</BusyButton></>}>
      <form ref={form} class="fields" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <ErrorNote error={error || unread} />
        {!look ? !unread && <Skeleton height={120} /> : <>
          <div class="credit-lines">
            <div class="credit-head"><span class="lbl">How much to take back</span>{lines.length > 1 && <LinkButton size="inline" onClick={() => change(all ? Object.fromEntries(lines.map((l) => [l.line, "0"])) : Object.fromEntries(lines.map((l) => [l.line, String(l.left)])))}>{all ? "Set all to 0" : "Take back everything"}</LinkButton>}</div>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul role="list">{lines.map((l) => (
              <li key={l.line} class="credit-line">
                <span class="credit-what">{l.what || "Item"}</span>
                <Field ariaLabel={`${l.what || "Item"}, how much of ${w.number(l.left)}`} value={typed[l.line] ?? ""} onInput={(v) => change({ ...typed, [l.line]: v })} error={wrong?.line === l.line ? wrong.text : undefined} />
                <span class="muted credit-of">{`of ${w.number(l.left)}`}</span>
                <output class="money" aria-label={`${l.what || "Item"}, amount`}>{money(amount(l.line))}</output>
              </li>
            ))}</ul>
          </div>
          <p class="credit-sum" aria-live="polite"><span>{look.discount || look.taxes.some((t) => t.amount) ? `Comes to, with its part of the ${[look.discount ? "discount" : "", look.taxes.some((t) => t.amount) ? "tax" : ""].filter(Boolean).join(" and ")}` : "Comes to"}</span><b class="money">{money(look.total)}</b>
            <span class="muted credit-after">{look.toGiveBack ? `${money(look.toGiveBack)} is then to be given back to ${of.client}.` : look.toPay ? `${money(look.toPay)} is still to pay after this.` : "Nothing is left to pay after this."}</span></p>
          <Field label="Reason, if you like" value={reason} onInput={(v) => { clear(); setReason(v.slice(0, REASON_MAX)); }} hint="It stands on the credit note." />
          <DateField label="Date" value={date} min={first > today ? undefined : first} max={today} onInput={(v) => { clear(); setDate(v); }} />
        </>}
        <button type="submit" hidden>Make credit note</button>
      </form>
    </Dialog>
  );
}

/** Notes that money went back to the client, all of it or a part. */
export function RefundDialog({ of, desk, onClose }: { of: Pick<InvoiceOut, "id" | "number" | "client" | "currency" | "toGiveBack" | "payments">; desk: Desk; onClose: () => void }) {
  const code = of.currency, back = minorOf(of.toGiveBack ?? 0, code), today = dayOf(new Date());
  const [amount, setAmount] = useState(inField(back, code)), [date, setDate] = useState(today), [wrong, setWrong] = useState(""), { busy, error, run, clear } = useWork(), read = readAmount(amount, code), some = "value" in read ? read.value : null;
  const save = (): void => {
    if ("help" in read) { setWrong(read.help); toWrongField(); return; }
    run(async () => { const r = await api.call("invoices.refunded.v1", { id: of.id, amount: toDecimal(read.value, code), date }); onClose(); desk.did(r); await desk.reload(); });
  };
  return (
    <Dialog title={`Given back for ${of.number}`} sub="Mini moves no money itself. Pay it back the way you do, and note it here." width={380} onClose={onClose} typed={[amount, date]}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} onClick={save}>Mark as given back</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <ErrorNote error={error} />
        <Field label={`Amount (${currencyOf(code).symbol})`} value={amount} onInput={(v) => { clear(); setWrong(""); setAmount(v); }} error={wrong || undefined} hint={some !== null && some < back ? `${w.say(back - some, code)} is still to give back after this.` : `${w.say(back, code)} is to be given back.`} autoFocus />
        <DateField label="Given back on" value={date} min={of.payments.map((p) => p.date).sort()[0]} max={today} onInput={(v) => { clear(); setDate(v); }} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

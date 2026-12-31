// The small windows: a payment, a sent invoice that is about to change, the person's details, the clients that are kept, and a year.
import { BusyButton, Button, Checkbox, DateField, Dialog, Disclosure, ErrorNote, Field, FilePicker, IconButton, ListRow, NumberField, Segmented, Select, TextArea, useKeepFocus, textPx, toWrongField } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { minorOf, type RowOut } from "./answers";
import { CURRENCIES, currencyOf } from "@mini/types/currencies";
import { dayOf, shortDay } from "./days";
import { inField, readAmount, toDecimal } from "./money";
import { LOGO_ACCEPT, readLogo } from "./logo";
import { moveRows } from "./InvoiceList";
import { api, type Desk, messageOf, saveFile, w } from "./shared";
import { invoicesWord, MONTH_END } from "./words";
import type { SetupInput, SetupOut, YearOut } from "./worker";
import { QUARTERS, type YearBy } from "./year";

/** Runs the change of a dialog: a problem stays in it, beside what was typed. */
export function useWork(): { busy: boolean; error: string; run: (work: () => Promise<void>) => void; clear: () => void } {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), on = useRef(false);
  const run = (work: () => Promise<void>): void => {
    if (on.current) return;
    on.current = true;
    setBusy(true); setError("");
    work().catch((e: unknown) => setError(messageOf(e))).finally(() => { on.current = false; setBusy(false); });
  };
  return { busy, error, run, clear: () => setError("") };
}

export type Payable = Pick<RowOut, "id" | "number" | "client" | "currency" | "left">;

export function PaymentDialog({ of, desk, onClose }: { of: Payable; desk: Desk; onClose: () => void }) {
  const code = of.currency, left = minorOf(of.left, code), today = dayOf(new Date());
  const [amount, setAmount] = useState(inField(left, code)), [date, setDate] = useState(today), [wrong, setWrong] = useState(""), { busy, error, run, clear } = useWork();
  const read = readAmount(amount, code), some = "value" in read ? read.value : null;
  const save = (): void => {
    if ("help" in read) { setWrong(read.help); toWrongField(); return; }
    run(async () => { const r = await api.call("invoices.paid.v1", { id: of.id, amount: toDecimal(read.value, code), date }); onClose(); desk.did(r); await desk.reload(); });
  };
  return (
    <Dialog title={`Payment for ${of.number}`} sub={of.client} width={360} onClose={onClose} typed={[amount, date]}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} onClick={save}>{some !== null && some < left ? "Save part payment" : "Mark as paid"}</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <ErrorNote error={error} />
        <Field label={`Amount (${currencyOf(code).symbol})`} value={amount} onInput={(v) => { clear(); setWrong(""); setAmount(v); }} error={wrong || undefined} hint={some !== null && some < left ? `${w.say(left - some, code)} is still to pay after this.` : `${w.say(left, code)} is to be paid.`} autoFocus />
        <DateField label="Paid on" value={date} max={today} onInput={(v) => { clear(); setDate(v); }} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

/** Changing what a client already has is asked first, for an invoice and a quote alike. */
export function SentDialog({ of, onCorrect, onAnyway, onClose }: { of: Pick<RowOut, "number" | "client" | "sentOn" | "date">; onCorrect: () => void; onAnyway: () => void; onClose: () => void }) {
  return (
    <Dialog title={`${of.number} was sent on ${shortDay(of.sentOn ?? of.date, dayOf(new Date()))}`} width={420} onClose={onClose} first=".btn.primary"
      footer={<><Button onClick={onAnyway}>Change it anyway</Button><Button kind="primary" onClick={onCorrect}>Make a corrected copy</Button></>}>
      <p class="plain">{`${of.client} has it as it is now. A corrected copy gets its own number, and ${of.number} no longer counts once you mark the copy as sent.`}</p>
    </Dialog>
  );
}

// ------------------------------------------------------------------ the person's details

export const currencyOptions = [...CURRENCIES].sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ value: c.code, label: `${c.name.charAt(0).toUpperCase()}${c.name.slice(1)} (${c.symbol === c.code ? c.code : `${c.symbol}, ${c.code}`})` }));

export function DetailsDialog({ setup: given, desk, onClose }: { setup: SetupOut; desk: Desk; onClose: () => void }) {
  // As they were when the window opened: only what is changed here is saved, so what changes elsewhere meanwhile stays.
  const [setup] = useState(given), was = setup.details;
  const [now, setNow] = useState({ name: was.name, address: was.address, taxLabel: was.taxLabel, taxNumber: was.taxNumber, howToPay: was.howToPay, title: was.title, currency: setup.currency.code, nextNumber: setup.nextNumber, nextQuoteNumber: setup.quotes.nextNumber, nextCreditNumber: setup.creditNotes?.nextNumber ?? "" });
  const [days, setDays] = useState<number | null>(setup.dueDays), [monthEnd, setMonthEnd] = useState(!!setup.dueEndOfNextMonth), [logo, setLogo] = useState<string | null | undefined>(undefined), [kept, setKept] = useState<string | null>(null), [bad, setBad] = useState("");
  const { busy, error, run, clear } = useWork(), picture = logo === undefined ? kept : logo;
  useEffect(() => { if (was.logo) void api.call("invoices.logo.v1", { logo: was.logo }).then((r) => setKept(r.image), () => { /* the dialog works without it */ }); }, [was.logo]);
  const put = (key: keyof typeof now) => (v: string): void => { clear(); setNow((n) => ({ ...n, [key]: v })); };
  const choose = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    const image = await readLogo(file).catch(() => null);
    if (image) { setBad(""); setLogo(image); } else setBad("That picture cannot be opened here. Try a PNG or JPEG.");
  };
  const save = (): void => run(async () => {
    const before: Record<string, unknown> = { ...was, currency: setup.currency.code, nextNumber: setup.nextNumber, nextQuoteNumber: setup.quotes.nextNumber, nextCreditNumber: setup.creditNotes?.nextNumber ?? "" };
    const input: SetupInput = { ...Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== before[k])), ...(monthEnd !== !!setup.dueEndOfNextMonth ? { dueEndOfNextMonth: monthEnd } : {}), ...(!monthEnd && days !== null && days !== setup.dueDays ? { dueDays: days } : {}), ...(logo === undefined ? {} : { logo }) };
    if (Object.keys(input).length) { const r = await api.call("invoices.setup.save.v1", input); onClose(); desk.did(r); await desk.reload(); } else onClose();
  });
  return (
    <Dialog title="Your details" sub="They stand on every new invoice. Sent ones with a name on them stay as they were." width={460} onClose={onClose} typed={[now, days, monthEnd, logo]}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>Save details</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <ErrorNote error={error} />
        <Field label="Your name or business" value={now.name} onInput={put("name")} autoFocus />
        <TextArea label="Address" value={now.address} onInput={put("address")} rows={3} hint="An email address or phone number can stand here too." />
        <TextArea label="How to pay you" value={now.howToPay} onInput={put("howToPay")} rows={3} placeholder="Bank account, UPI or a payment link" />
        <div class="pair">
          <Field label="Tax number, if you have one" value={now.taxNumber} onInput={put("taxNumber")} />
          <Field label="What it is called" value={now.taxLabel} onInput={put("taxLabel")} placeholder="VAT number, GSTIN, ABN" />
        </div>
        <div class="logo">
          {picture && <img src={picture} alt="Your logo" />}
          <FilePicker label="Logo" accept={LOGO_ACCEPT} buttonLabel={picture ? "Choose another" : "Choose a picture"} emptyText="" onFiles={(f) => void choose(f[0])} />
          {picture && <Button size="sm" kind="ghost" onClick={() => setLogo(null)}>Remove logo</Button>}
          {bad && <p class="bad" role="alert">{bad}</p>}
        </div>
        <Disclosure title="For new invoices" sub={`${now.nextNumber}, ${monthEnd ? "due at the end of next month" : `due in ${days ?? 0} day${days === 1 ? "" : "s"}`}, ${currencyOf(now.currency).name}`}>
          <div class="fields">
            <div class="pair">
              <Field label="Next number" value={now.nextNumber} onInput={put("nextNumber")} hint="It counts up by itself. A year in it moves on with the year." />
              {!monthEnd && <NumberField label="Due after" unit="days" value={days} onInput={(v) => { clear(); setDays(v); }} min={0} max={365} />}
            </div>
            <Checkbox checked={monthEnd} onChange={(v) => { clear(); setMonthEnd(v); }} label={MONTH_END} />
            {setup.quotes.count > 0 && <Field label="Next number of a quote" value={now.nextQuoteNumber} onInput={put("nextQuoteNumber")} />}
            {setup.creditNotes && <Field label="Next number of a credit note" value={now.nextCreditNumber} onInput={put("nextCreditNumber")} />}
            <Select label="Currency" value={now.currency} onChange={put("currency")} options={currencyOptions} />
            <Field label="Title on the paper" value={now.title} onInput={put("title")} hint="Some countries ask for another word, like Tax invoice." />
          </div>
        </Disclosure>
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------------------ clients

export function ClientsDialog({ setup, desk, onOpen, onClose }: { setup: SetupOut; desk: Desk; /** To the page of one. */ onOpen: (name: string) => void; onClose: () => void }) {
  const list = useRef<HTMLUListElement>(null), { error, run } = useWork();
  useKeepFocus(list);
  return (
    <Dialog title="Clients" sub="Everyone you wrote an invoice or a quote for. Choose one to see what they owe, or to change their details." width={420} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <ErrorNote error={error} />
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul ref={list} class="people" role="list" onKeyDown={moveRows}>
        {setup.clients.map((c) => (
          <li key={c.id} class="person"><ListRow title={c.name} data-col="open" onClick={() => onOpen(c.name)} sub={[c.address.replace(/\n/g, ", "), c.taxNumber].filter(Boolean).join(" · ") || undefined}
            actions={<IconButton icon="trash" label={`Remove ${c.name}`} onClick={() => run(async () => { desk.did(await api.call("invoices.client.forget.v1", { client: c.id })); await desk.reload(); })} />} /></li>
        ))}
      </ul>
      {!setup.clients.length && <p class="muted plain">No clients are kept.</p>}
    </Dialog>
  );
}

// ------------------------------------------------------------------ a year

/** "2026", "January to March 2026" */
const span = (y: Pick<YearOut, "year" | "quarter">): string => (y.quarter ? `${QUARTERS[y.quarter - 1]} ${y.year}` : String(y.year));

export function YearDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [year, setYear] = useState<number | undefined>(undefined), [quarter, setQuarter] = useState(0), [by, setBy] = useState<YearBy>("invoiced"), [got, setGot] = useState<YearOut | null>(null), [unread, setUnread] = useState(""), { error, run } = useWork();
  useEffect(() => {
    let live = true;
    api.call("invoices.year.v1", { ...(year ? { year } : {}), ...(quarter ? { quarter } : {}), by }).then((r) => {
      if (!live) return;
      // Opened while nothing is in the new year, the one to add up is the year that just ended. Once something is shown, only the person chooses.
      const [, last] = r.years;
      if (!got && !year && !quarter && !r.count && last === r.year - 1) { setYear(last); return; }
      setGot(r); setUnread("");
    }, (e: unknown) => { if (live) setUnread(messageOf(e)); });
    return () => { live = false; };
  }, [year, quarter, by]);
  const save = (): void => run(async () => {
    const { file } = await api.call("invoices.year.v1", { ...(got ? { year: got.year } : {}), ...(quarter ? { quarter } : {}), by, file: true });
    if (!file || !saveFile(file.name, file.text, "text/csv;charset=utf-8")) throw new Error("The file could not be saved from this window.");
    onClose();
    desk.say(`Saved ${file.name}.`);
  });
  return (
    <Dialog title="Total for a year" sub="Each currency by itself. Drafts and cancelled invoices do not count." width={440} onClose={onClose}
      footer={<><Button onClick={onClose}>Close</Button><Button kind="primary" icon="download" disabled={!got?.count} onClick={save}>Save as CSV</Button></>}>
      <div class="fields">
        <ErrorNote error={error || unread} />
        <div class="year-pick">
          <Select label="Year" value={String(got?.year ?? "")} onChange={(v) => setYear(Number(v))} options={(got?.years ?? []).map((y) => ({ value: String(y), label: String(y) }))} width={textPx(110)} />
          <Select label="Part of it" value={String(quarter)} onChange={(v) => setQuarter(Number(v))} options={["The whole year", ...QUARTERS].map((label, i) => ({ value: String(i), label }))} width={textPx(210)} />
          <Segmented kind="choice" label="What counts" value={by} onChange={setBy} items={[{ value: "invoiced", label: "By invoice date" }, { value: "paid", label: "By payment date" }]} />
        </div>
        <div class="year" aria-live="polite">
          {got && !got.count && <p class="muted">{by === "paid" ? `Nothing was paid ${got.quarter ? "from" : "in"} ${span(got)}.` : `No invoices are from ${span(got)}.`}</p>}
          {got?.totals.map((t) => {
            const money = (n: number): string => w.full(minorOf(n, t.currency), t.currency);
            return (
              <table key={t.currency}>
                <caption>{`${got.by === "paid" ? `${t.count} payment${t.count === 1 ? "" : "s"}` : invoicesWord(t.count)}${t.takenBack ? (got.by === "paid" ? ", less what was given back," : ` and ${t.takenBack} credit note${t.takenBack === 1 ? "" : "s"}`) : ""} in ${currencyOf(t.currency).name}`}</caption>
                <tbody>
                  {t.taxes.length > 0 && <tr><th scope="row">Before tax</th><td>{money(t.beforeTax)}</td></tr>}
                  {t.taxes.map((x) => <tr key={`${x.name} ${x.rate}`}><th scope="row">{`${x.name} ${x.rate}%`}</th><td>{money(x.amount)}</td></tr>)}
                  <tr class="in-all"><th scope="row">{got.by === "paid" ? "Paid" : "Invoiced"}</th><td>{money(t.total)}</td></tr>
                </tbody>
              </table>
            );
          })}
        </div>
      </div>
    </Dialog>
  );
}

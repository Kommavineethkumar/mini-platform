// Adding a bill, and changing one. A name chooses the kind; what few people need waits under "More details", open when something is
// filled in there. Only what was changed is sent, so a price or a date nobody touched keeps its history.
import { BusyButton, Button, Checkbox, DateField, Dialog, Disclosure, ErrorNote, Field, NumberField, Segmented, Select, SettingRow, TextArea, Toggle } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { sayAmount, typedAmount, useMoney } from "./amounts";
import { type BillInput, hasCardNumber, NOTE_MAX, type PriceInput } from "./core";
import { currencyOf } from "./currencies";
import { dayOfMonth, fullDate, isDay, lastDayOf, monthOf, type Unit } from "./days";
import { guessKind, type Kind, KINDS } from "./kinds";
import { readMoney, toDecimal } from "./money";
import type { BillOut } from "./outlook";
import { pageAddress } from "./pricePage";
import type { Starter } from "./starters";
import { explain } from "./useBills";
import type { Spending } from "./useSpending";

export type FormValues = BillInput & PriceInput;
const USUAL = ["1 week", "2 week", "1 month", "3 month", "6 month", "1 year", "once"] as const;
const WORDS: Record<string, string> = { "1 week": "Every week", "2 week": "Every 2 weeks", "1 month": "Every month", "3 month": "Every 3 months", "6 month": "Every 6 months", "1 year": "Every year", once: "Just once" };
type Often = (typeof USUAL)[number] | "other";
type Problem = { at?: "name" | "amount" | "every" | "next" | "from" | "paidWith" | "page"; text: string };

export function BillForm({ bill, starter, spending, watches, onSave, onClose }: { bill?: BillOut; starter?: Starter; spending: Spending; /** There is a Browser that can look at a price page. */ watches?: boolean; onSave: (v: FormValues) => Promise<void>; onClose: () => void }) {
  const m = useMoney(), box = useRef<HTMLFormElement>(null);
  const wasAmount = bill ? typedAmount(m, bill.amount) : "";
  const wasEvery = bill?.every ?? starter?.every ?? 1, wasUnit: Unit = bill?.unit ?? starter?.unit ?? "month", wasNext = bill?.next ?? "";
  const [name, setName] = useState(bill?.name ?? starter?.name ?? "");
  const [amount, setAmount] = useState(wasAmount);
  const [varies, setVaries] = useState(bill?.changesEachTime ?? starter?.changesEachTime ?? false);
  const [often, setOften] = useState<Often>(bill?.howOften === "once" ? "once" : USUAL.find((u) => u === `${wasEvery} ${wasUnit}`) ?? "other");
  const [every, setEvery] = useState<number | null>(wasEvery);
  const [unit, setUnit] = useState<Unit>(wasUnit);
  const [next, setNext] = useState(wasNext);
  const [lastDay, setLastDay] = useState(bill?.lastDayOfMonth ?? false);
  const [mine, setMine] = useState(bill?.payMyself ?? false);
  const [chosenKind, setKind] = useState<Kind | null>(bill?.kind ?? null);
  const [paidWith, setPaidWith] = useState(bill?.paidWith ?? "");
  const [trial, setTrial] = useState(bill?.freeTrial ?? false);
  const [days, setDays] = useState<number | null>(bill?.cancelDaysBefore ?? null);
  const [ends, setEnds] = useState(bill?.ends ?? "");
  const [into, setInto] = useState(!!bill?.intoSpending);
  const [address, setAddress] = useState(bill?.pricePage?.url ?? "");
  const [note, setNote] = useState(bill?.note ?? "");
  const [price, setPrice] = useState<"new" | "mistake">("new");
  const [from, setFrom] = useState(wasNext);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<Problem | null>(null);

  // A starter has its name: the amount is what is left to type.
  useEffect(() => { if (starter) box.current?.querySelectorAll("input")[1]?.focus(); }, []);

  const kind = chosenKind ?? guessKind(name), rhythm = often === "other" ? (every === null ? "" : `${every} ${unit}`) : often, once = rhythm === "once";
  const monthly = /month|year/.test(rhythm);
  /** Only what costs the same each time has a price to compare. */
  const priced = !once && !varies && (watches || !!bill?.pricePage);
  // The 28th of February or the 30th of April: only the person knows whether that day or the month's last one is meant.
  const shortEnd = monthly && isDay(next) && next === lastDayOf(monthOf(next)) && dayOfMonth(next) < 31;
  const read = amount === wasAmount ? null : readMoney(amount, m.cash), newAmount = read && "minor" in read ? toDecimal(read.minor, m.cash) : undefined;
  const askPrice = bill !== undefined && newAmount !== undefined && !varies && !bill.changesEachTime && !once;
  const err = (at: Problem["at"]) => (wrong?.at === at ? wrong?.text : undefined);
  /** Setting one field clears what was said about any. */
  const put = <T,>(set: (v: T) => void) => (v: T) => { setWrong(null); set(v); };

  function refuse(p: Problem) {
    setWrong(p);
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  }
  function check(): Problem | null {
    if (!name.trim()) return { at: "name", text: "Give the bill a name, like “Rent” or “Music”." };
    if (!amount.trim()) return { at: "amount", text: varies ? "Type the last amount, or a guess." : "Type the amount." };
    if (read && "help" in read) return { at: "amount", text: read.help };
    if (!rhythm) return { at: "every", text: "Say how often, as a number of days, weeks, months or years." };
    if (!next && !(bill && !wasNext)) return { at: "next", text: once ? "Choose the day it is due." : trial ? "Choose the day of the first payment." : "Choose the day of the next payment." };
    if (askPrice && price === "new" && !from) return { at: "from", text: "Choose the first day of the new price." };
    if (hasCardNumber(paidWith, true)) return { at: "paidWith", text: "That looks like a whole card number. Leave it out: “Visa card” is enough." };
    const page = priced && address.trim() ? pageAddress(address) : null;
    if (page && "help" in page) return { at: "page", text: page.help };
    return null;
  }
  /** Everything for a new bill, only the differences for one that exists. */
  function values(): FormValues {
    const all: FormValues = {
      name, amount: newAmount ?? amount, changesEachTime: varies, howOften: rhythm, next, lastDayOfMonth: shortEnd ? lastDay : undefined, payMyself: mine, kind, paidWith, freeTrial: trial, cancelDaysBefore: days, ends: ends || null, note, intoSpending: into && !mine, pricePage: priced ? address.trim() || null : undefined,
    };
    if (!bill) return all;
    const was: FormValues = {
      name: bill.name, amount: wasAmount, changesEachTime: bill.changesEachTime, howOften: bill.howOften === "once" ? "once" : `${bill.every} ${bill.unit}`, next: wasNext, lastDayOfMonth: bill.lastDayOfMonth, payMyself: bill.payMyself, kind: bill.kind,
      paidWith: bill.paidWith ?? "", freeTrial: bill.freeTrial, cancelDaysBefore: bill.cancelDaysBefore ?? null, ends: bill.ends ?? null, note: bill.note ?? "", intoSpending: !!bill.intoSpending, pricePage: bill.pricePage?.url ?? null,
    };
    const changed = Object.fromEntries(Object.entries(all).filter(([k, v]) => v !== undefined && v !== was[k as keyof BillInput])) as FormValues;
    // Another day that ends a short month has to say again which of the two it means.
    if (changed.next && shortEnd) changed.lastDayOfMonth = lastDay;
    return { ...changed, ...(askPrice ? (price === "new" ? { priceFrom: from } : { correction: true }) : once && newAmount !== undefined ? { correction: true } : {}) };
  }
  async function save() {
    if (busy) return;
    const p = check();
    if (p) { refuse(p); return; }
    setBusy(true); setWrong(null);
    try { await onSave(values()); } catch (e) { setWrong({ text: explain(e) }); setBusy(false); }
  }

  const symbol = currencyOf(m.cash.code).symbol;
  const intoWords = !spending.there ? "Spending is not here now, so payments wait." : !spending.ready ? spending.why
    : `${bill?.intoSpending ? `Since ${fullDate(bill.intoSpending)}` : "From today"}, on the day it is paid.${varies ? " The amount is an estimate until you type what it came to." : ""}`;
  return (
    <Dialog title={bill ? "Edit bill" : "Add bill"} width={440} onClose={onClose}
      typed={[name, amount, varies, often, every, unit, next, lastDay, mine, chosenKind, paidWith, trial, days, ends, into, address, note, price, from]}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{bill ? "Save changes" : "Add bill"}</BusyButton></>}>
      <form ref={box} class="bi-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Name" value={name} onInput={put(setName)} placeholder="Rent, electricity, music" error={err("name")} autoFocus />
        <div class="bi-field">
          <Field label={varies ? `Last amount (${symbol})` : `Amount (${symbol})`} value={amount} onInput={put(setAmount)} error={err("amount")}
            hint={newAmount !== undefined && /[.,'\s]/.test(amount) ? sayAmount(m, newAmount) : varies ? "Used as an estimate until you enter the next one." : undefined} />
          {!once && <Checkbox checked={varies} onChange={put(setVaries)} label="It changes each time" />}
        </div>
        {askPrice && (
          <div class="bi-field bi-price">
            <Segmented kind="choice" label="Why the amount changes" value={price} onChange={put(setPrice)} items={[{ value: "new", label: "The price changed" }, { value: "mistake", label: "Fix a mistake" }]} />
            {price === "new" ? <DateField label="First day of the new price" value={from} onInput={put(setFrom)} error={err("from")} hint={`${sayAmount(m, Number(wasAmount))} stays in the history before that day.`} />
              : <p class="hint">{`${sayAmount(m, Number(wasAmount))} is replaced everywhere, as if it had always been this.`}</p>}
          </div>
        )}
        <div class="bi-pair">
          <Select label="How often" value={often} onChange={(v) => { put(setOften)(v); if (v === "once") { setMine(true); setVaries(false); } }} options={[...USUAL.map((u) => ({ value: u as Often, label: WORDS[u] ?? u })), { value: "other", label: "Something else" }]} />
          <DateField label={once ? "Due on" : trial ? "First payment" : "Next payment"} value={next} onInput={put(setNext)} error={err("next")} />
        </div>
        {often === "other" && (
          <fieldset class="bi-field">
            <legend class="lbl">Every</legend>
            <div class="bi-every">
              <NumberField ariaLabel="Every how many" value={every} onInput={put(setEvery)} min={1} max={365} steppers width={84} invalid={!!err("every")} describedBy="bi-says" />
              <Select ariaLabel="Days, weeks, months or years" value={unit} onChange={put(setUnit)} width={112} options={(["day", "week", "month", "year"] as const).map((u) => ({ value: u, label: every === 1 ? u : `${u}s` }))} />
            </div>
          </fieldset>
        )}
        {shortEnd && <Checkbox checked={lastDay} onChange={put(setLastDay)} label="Always on the last day of the month" />}
        <Checkbox checked={mine} onChange={put(setMine)} label="I pay this myself" sub="It stays in sight until you press Paid. Otherwise it counts as paid on its day." />
        <Disclosure title="More details" defaultOpen={!!bill && !!(bill.paidWith || bill.note || bill.ends || bill.freeTrial || bill.intoSpending || bill.pricePage || bill.cancelDaysBefore !== undefined)}>
          <div class="bi-form">
            <div class="bi-pair">
              <Select label="Kind" value={kind} onChange={put(setKind)} options={KINDS.map((k) => ({ value: k, label: k }))} />
              <Field label="How it is paid" value={paidWith} onInput={put(setPaidWith)} placeholder="Visa card" error={err("paidWith")} hint="Do not write card numbers." />
            </div>
            {!once && <SettingRow first title="Free trial" sub="Nothing is paid before the first payment" control={<Toggle on={trial} onChange={put(setTrial)} label="Free trial" />} />}
            {!mine && (spending.there || into) && <SettingRow title="Write each payment into Spending" sub={intoWords} control={(spending.there && spending.ready) || into ? <Toggle on={into} onChange={put(setInto)} label="Write each payment into Spending" /> : undefined} />}
            {!once && <div class="bi-pair">
              <NumberField label="Last day to cancel" unit="days before" value={days} onInput={put(setDays)} min={0} max={365} placeholder="Not set" />
              <DateField label="Ends on" value={ends} onInput={put(setEnds)} />
            </div>}
            {priced && <Field label="Price page" type="url" value={address} onInput={put(setAddress)} placeholder="https://example.com/pricing" error={err("page")} hint="Bills looks at this public page and tells you when the price changes." />}
            <TextArea label="Note" value={note} onInput={put(setNote)} rows={2} maxLength={NOTE_MAX} placeholder="Customer number, where to cancel" />
          </div>
        </Disclosure>
        <ErrorNote id="bi-says" error={wrong && (!wrong.at || wrong.at === "every") ? wrong.text : ""} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

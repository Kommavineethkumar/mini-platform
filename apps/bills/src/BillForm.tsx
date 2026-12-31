// Adding a bill, and changing one. A name chooses the kind; what few people need waits under "More details", open when something is
// filled in there. Only what was changed is sent, so a price or a date nobody touched keeps its history.
import { Banner, BusyButton, Button, Checkbox, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, LinkButton, NumberField, Segmented, Select, SettingRow, TextArea, Toggle, textPx } from "@mini/kit";
import { mini } from "@mini/sdk";
import { TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import { useRef, useState } from "preact/hooks";
import { sayAmount, typedAmount, useMoney } from "./amounts";
import { type BillInput, hasCardNumber, NOTE_MAX, type PriceInput } from "./core";
import { currencyOf } from "@mini/types/currencies";
import { dayOfMonth, fullDate, isDay, lastDayOf, localDay, monthOf, rhythmText, type Unit } from "./days";
import { alreadyHere, daysSaid, isTheirs, pageAmount, type PageBill, trialFrom } from "./fromPage";
import { guessKind, type Kind, KINDS } from "./kinds";
import { readMoney, toDecimal } from "@mini/sdk/money";
import type { BillOut } from "./outlook";
import { sayThere } from "./PricePagePart";
import { inTheirs, pageAddress, type PlanPrice } from "./pricePage";
import { TELL_CHOICES, tellWords, usualTell } from "./tellAhead";
import { explain } from "./useBills";
import type { Spending } from "./useSpending";

export type FormValues = BillInput & PriceInput;
const USUAL = ["1 week", "2 week", "1 month", "3 month", "6 month", "1 year", "once"] as const;
const WORDS: Record<string, string> = { "1 week": "Every week", "2 week": "Every 2 weeks", "1 month": "Every month", "3 month": "Every 3 months", "6 month": "Every 6 months", "1 year": "Every year", once: "Just once" };
type Often = (typeof USUAL)[number] | "other";
const oftenOf = (every: number, unit: Unit): Often => USUAL.find((u) => u === `${every} ${unit}`) ?? "other";
/** "Solo, €11.99 every month" */
const planText = (p: PlanPrice): string => `${p.plan ? `${p.plan}, ` : ""}${sayThere(pageAmount(p), p.currency)} ${rhythmText(p.every, p.unit)}${p.each ? " for each person" : ""}`;
type Problem = { at?: "name" | "amount" | "every" | "next" | "from" | "paidWith" | "page"; text: string };

export function BillForm({ bill, page, day = "", bills = [], spending, watches, reminding, onRemind, onOpen, onSave, onClose }: { bill?: BillOut; /** What was read on a web page, for a new bill: filled in, to be checked. */ page?: PageBill; /** The day its next payment is on, for a new bill from the calendar. */ day?: string; /** The bills there are, to say when one is there already. */ bills?: readonly BillOut[]; onOpen?: (b: BillOut) => void; spending: Spending; /** There is a Browser that can look at a price page. */ reminding?: boolean; /** Turns the morning reminder on. */ onRemind?: () => Promise<void>; watches?: boolean; onSave: (v: FormValues) => Promise<void>; onClose: () => void }) {
  const m = useMoney(), box = useRef<HTMLFormElement>(null), code = m.cash.code;
  // The one price of the page is the bill's. Of several, only the person knows which is theirs.
  const prices = (page?.prices ?? []).map((p) => inTheirs(p, code)), first = prices.length === 1 ? prices[0] : undefined, due = page?.due && inTheirs(page.due, code);
  /** An amount of the page as it is typed here, or nothing when it is in another currency. */
  const own = (p?: { amount: number; currency: string }): string => (p && isTheirs(p, code) ? typedAmount(m, pageAmount(p)) : "");
  const wasAmount = bill ? typedAmount(m, bill.amount) : "";
  const wasEvery = bill?.every ?? first?.every ?? 1, wasUnit: Unit = bill?.unit ?? first?.unit ?? "month", wasNext = bill?.next ?? "";
  const [name, setName] = useState(bill?.name ?? page?.name ?? "");
  const [amount, setAmount] = useState(wasAmount || own(first ?? due));
  const [plan, setPlan] = useState(first ? "0" : "");
  const [varies, setVaries] = useState(bill?.changesEachTime ?? false);
  const [often, setOften] = useState<Often>(bill?.howOften === "once" || due ? "once" : oftenOf(wasEvery, wasUnit));
  const [every, setEvery] = useState<number | null>(wasEvery);
  const [unit, setUnit] = useState<Unit>(wasUnit);
  const [next, setNext] = useState(wasNext || (page?.next ?? day));
  const [lastDay, setLastDay] = useState(bill?.lastDayOfMonth ?? false);
  const [mine, setMine] = useState(bill?.payMyself ?? !!due);
  const [chosenKind, setKind] = useState<Kind | null>(bill?.kind ?? null);
  const [paidWith, setPaidWith] = useState(bill?.paidWith ?? "");
  const [trial, setTrial] = useState(bill?.freeTrial ?? (!!page?.trial && "until" in page.trial));
  const [days, setDays] = useState<number | null>(bill?.cancelDaysBefore ?? null);
  const [chosenTell, setTell] = useState<number | null>(bill?.tellAhead ?? null), [ringError, setRingError] = useState("");
  const [ends, setEnds] = useState(bill?.ends ?? "");
  const [into, setInto] = useState(!!bill?.intoSpending);
  const [address, setAddress] = useState(bill?.pricePage?.url ?? "");
  const [note, setNote] = useState(bill?.note ?? "");
  const [price, setPrice] = useState<"new" | "mistake">("new");
  const [from, setFrom] = useState(wasNext);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<Problem | null>(null);
  // Kept while it is typed, so that Mini closing loses none of it. What a page said is not: the page says it again.
  const kept = useKeptForm(mini, bill ? `edit:${bill.id}` : page ? undefined : "add", name.trim(), { name, amount, varies, often, every, unit, next, lastDay, mine, kind: chosenKind, paidWith, trial, days, tell: chosenTell, ends, into, address, note, price, from }, (v) => {
    setName(v.name); setAmount(v.amount); setVaries(v.varies); setOften(v.often); setEvery(v.every); setUnit(v.unit); setNext(v.next); setLastDay(v.lastDay); setMine(v.mine); setKind(v.kind); setPaidWith(v.paidWith);
    setTrial(v.trial); setDays(v.days); setTell(v.tell); setEnds(v.ends); setInto(v.into); setAddress(v.address); setNote(v.note); setPrice(v.price); setFrom(v.from);
  }, !bill && day ? { next: "" } : undefined);

  const kind = chosenKind ?? guessKind(name), rhythm = often === "other" ? (every === null ? "" : `${every} ${unit}`) : often, once = rhythm === "once";
  const monthly = /month|year/.test(rhythm);
  /** Only what costs the same each time has a price to compare. */
  const priced = !once && !varies && (watches || !!bill?.pricePage);
  // The 28th of February or the 30th of April: only the person knows whether that day or the month's last one is meant.
  const shortEnd = monthly && isDay(next) && next === lastDayOf(monthOf(next)) && dayOfMonth(next) < 31;
  const read = amount === wasAmount ? null : readMoney(amount, m.cash), newAmount = read && "minor" in read ? toDecimal(read.minor, m.cash) : undefined;
  const askPrice = bill !== undefined && newAmount !== undefined && !varies && !bill.changesEachTime && !once;
  // What is usual for this rhythm, until the person says otherwise.
  const [many, of] = rhythm.split(" "), usual = !once && usualTell({ every: Number(many) || 1, unit: (of || "month") as Unit, byHand: mine, decides: trial || days !== null }) || 0;
  const tell = chosenTell ?? usual, tells = TELL_CHOICES.some(([n]) => n === tell) ? TELL_CHOICES : [...TELL_CHOICES, [tell, tellWords(tell)] as const].sort(([a], [b]) => a - b);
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
      name, amount: newAmount ?? amount, changesEachTime: varies, howOften: rhythm, next, lastDayOfMonth: shortEnd ? lastDay : undefined, payMyself: mine, kind, paidWith, freeTrial: trial, cancelDaysBefore: days, tellAhead: chosenTell, ends: ends || null, note, intoSpending: into && !mine, pricePage: priced ? address.trim() || null : undefined,
    };
    if (!bill) return page?.url ? { ...all, fromPage: page.url } : all;
    const was: FormValues = {
      name: bill.name, amount: wasAmount, changesEachTime: bill.changesEachTime, howOften: bill.howOften === "once" ? "once" : `${bill.every} ${bill.unit}`, next: wasNext, lastDayOfMonth: bill.lastDayOfMonth, payMyself: bill.payMyself, kind: bill.kind,
      paidWith: bill.paidWith ?? "", freeTrial: bill.freeTrial, cancelDaysBefore: bill.cancelDaysBefore ?? null, tellAhead: bill.tellAhead ?? null, ends: bill.ends ?? null, note: bill.note ?? "", intoSpending: !!bill.intoSpending, pricePage: bill.pricePage?.url ?? null,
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
  // ---- what a page said, beside the field it is about
  const chosen = prices[Number(plan || Number.NaN)], read1 = chosen ?? due, free = trialFrom(page?.trial, localDay(Date.now())), had = bill ? undefined : alreadyHere(bills, name, page?.site ?? "");
  const hadText = had && `You already have ${had.name}: ${sayAmount(m, had.amount, had.changesEachTime)} ${had.howOften}${had.cancelled ? ", cancelled" : ""}.`;
  function choose(at: string) {
    const p = prices[Number(at || Number.NaN)];
    setWrong(null); setPlan(at);
    if (!p) return;
    setAmount(own(p)); setOften(oftenOf(p.every, p.unit)); setEvery(p.every); setUnit(p.unit); setVaries(false);
  }
  const amountSays = !read1 ? "" : !isTheirs(read1, code) ? `The page says ${sayThere(pageAmount(read1), read1.currency)}. Type what you pay in ${currencyOf(code).name}.`
    : amount !== own(read1) ? "" : [read1.guessed && "The page says only “$”, so check that it is your dollar.", chosen?.tax === "without" && "Tax comes on top of this."].filter(Boolean).join(" ");
  const nextSays = !page ? "" : page.said && !next ? `The page says ${page.said}. Choose the day it means.` : !next && !trial && !once ? "The page does not say it." : "";
  /** They stay beside the day that was picked, so the other one is a press away. */
  const meant = daysSaid(page?.said, localDay(Date.now()));
  const watch = page?.watch, follows = !!watch && !!watches && !!chosen && isTheirs(chosen, code) && priced && amount === own(chosen) && rhythm === `${chosen.every} ${chosen.unit}`;
  const intoWords = !spending.there ? "Spending is not here now, so payments wait." : !spending.ready ? spending.why
    : `${bill?.intoSpending ? `Since ${fullDate(bill.intoSpending)}` : "From today"}, on the day it is paid.${varies ? " The amount is an estimate until you type what it came to." : ""}`;
  return (
    <Dialog title={bill ? "Edit bill" : "Add bill"} sub={page ? `Read from ${page.site || "a web page"} on this device. Check it before you add it.` : undefined} width={440} onClose={onClose}
      typed={[name, amount, varies, often, every, unit, next, lastDay, mine, chosenKind, paidWith, trial, days, chosenTell, ends, into, address, note, price, from, plan]}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{bill ? "Save changes" : "Add bill"}</BusyButton></>}>
      <form ref={box} class="bi-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <TypedBack kept={kept} />
        {page && had && <Banner role="note" action={onOpen && <Button size="sm" onClick={() => onOpen(had)}>Open it</Button>}>{hadText}</Banner>}
        {prices.length > 1 && <Select label="Your plan" value={plan} onChange={choose} options={[{ value: "", label: "Choose the price you pay" }, ...prices.map((p, i) => ({ value: String(i), label: planText(p) }))]} />}
        <Field label="Name" value={name} onInput={put(setName)} placeholder="Rent, electricity, music" error={err("name")} autoFocus
          // While a name is typed it is said under it: a banner on top would push the field away.
          hint={!page && had ? <>{hadText}{onOpen && <> <LinkButton size="inline" onClick={() => onOpen(had)}>Open it</LinkButton></>}</> : undefined} />
        <div class="bi-field">
          <Field label={varies ? `Last amount (${symbol})` : `Amount (${symbol})`} value={amount} onInput={put(setAmount)} error={err("amount")}
            hint={amountSays || (newAmount !== undefined && /[.,'\s]/.test(amount) ? sayAmount(m, newAmount) : varies ? "Used as an estimate until you enter the next one." : undefined)} />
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
          <DateField label={once ? "Due on" : trial ? "First payment" : "Next payment"} value={next} onInput={put(setNext)} error={err("next")} hint={nextSays || undefined} />
        </div>
        {meant.length > 0 && <ChipGroup label={`Days that ${page?.said} can mean`}>
          {meant.map((d) => <Chip key={d} pressed={next === d} onClick={() => put(setNext)(d)}>{fullDate(d)}</Chip>)}
        </ChipGroup>}
        {often === "other" && (
          <fieldset class="bi-field">
            <legend class="lbl">Every</legend>
            <div class="bi-every">
              <NumberField ariaLabel="Every how many" value={every} onInput={put(setEvery)} min={1} max={365} steppers width={textPx(84)} invalid={!!err("every")} describedBy="bi-says" />
              <Select ariaLabel="Days, weeks, months or years" value={unit} onChange={put(setUnit)} width={textPx(112)} options={(["day", "week", "month", "year"] as const).map((u) => ({ value: u, label: every === 1 ? u : `${u}s` }))} />
            </div>
          </fieldset>
        )}
        {shortEnd && <Checkbox checked={lastDay} onChange={put(setLastDay)} label="Always on the last day of the month" />}
        {free && !once && <Checkbox checked={trial} onChange={(v) => { put(setTrial)(v); if (v && !next) setNext(free.until); }} label="I am on the free trial" sub={`The page offers ${free.text} free. Nothing is paid before the first payment.`} />}
        {follows && <Checkbox checked={address === watch} onChange={(v) => put(setAddress)(v ? watch : "")} label="Tell me when this price changes" sub={`Bills looks at the page on ${page.site} once a day.`} />}
        <Checkbox checked={mine} onChange={put(setMine)} label="I pay this myself" sub="It stays in sight until you press Paid. Otherwise it counts as paid on its day." />
        <Disclosure key={String(kept.back)} title="More details" defaultOpen={kept.back || !!bill && !!(bill.paidWith || bill.note || bill.ends || bill.freeTrial || bill.intoSpending || bill.pricePage || bill.cancelDaysBefore !== undefined || bill.tellAhead !== undefined)}>
          <div class="bi-form">
            <div class="bi-pair">
              <Select label="Kind" value={kind} onChange={put(setKind)} options={KINDS.map((k) => ({ value: k, label: k }))} />
              <Field label="How it is paid" value={paidWith} onInput={put(setPaidWith)} placeholder="Visa card" error={err("paidWith")} hint="Do not write card numbers." />
            </div>
            {!once && !free && <SettingRow first title="Free trial" sub="Nothing is paid before the first payment" control={<Toggle on={trial} onChange={put(setTrial)} label="Free trial" />} />}
            {!mine && (spending.there || into) && <SettingRow title="Write each payment into Spending" sub={intoWords} control={(spending.there && spending.ready) || into ? <Toggle on={into} onChange={put(setInto)} label="Write each payment into Spending" /> : undefined} />}
            {!once && <div class="bi-pair">
              <NumberField label="Last day to cancel" unit="days before" value={days} onInput={put(setDays)} min={0} max={365} placeholder="Not set" />
              <DateField label="Ends on" value={ends} onInput={put(setEnds)} />
            </div>}
            <Select label="Tell me before it is paid" value={String(tell)} onChange={(v) => put(setTell)(Number(v))} options={tells.map(([n, label]) => ({ value: String(n), label }))}
              hint={!tell ? undefined : reminding ? "Once for each payment, in the morning reminder." : <>{"This comes with the morning reminder, which is off. "}<LinkButton size="inline" onClick={() => { setRingError(""); onRemind?.().catch((e: unknown) => setRingError(explain(e))); }}>Turn it on</LinkButton></>} />
            <ErrorNote error={ringError} />
            {priced && !follows && <Field label="Price page" type="url" value={address} onInput={put(setAddress)} placeholder="https://example.com/pricing" error={err("page")} hint="Bills looks at this public page and tells you when the price changes." />}
            <TextArea label="Note" value={note} onInput={put(setNote)} rows={2} maxLength={NOTE_MAX} placeholder="Customer number, where to cancel" />
          </div>
        </Disclosure>
        <ErrorNote id="bi-says" error={wrong && (!wrong.at || wrong.at === "every") ? wrong.text : ""} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

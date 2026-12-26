// What the team sees of a subscription: typed new, or filled in from a bill of this person's own. A new one is paid for already, or the
// team is asked for it first.
import { BusyButton, Button, Checkbox, DateField, Dialog, ErrorNote, Field, NumberField, Segmented, Select, TextArea } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { CURRENCY_OPTIONS } from "./CurrencyDialog";
import { capital, type BillOut } from "./outlook";
import { dayOfMonth, isDay, lastDayOf, monthOf, rhythmText, type Unit } from "./days";
import { readMoney } from "@mini/sdk/money";
import { moneyOf, sayPrice, symbolOf } from "./Price";
import { ABOUT_MAX, cashOf, NAME_MAX, type Row, SEATS_MAX, showsCard, type Sub, type Told, type Wish } from "./teamSubs";
import { typedAmount } from "./amounts";
import { explain } from "./useBills";
import { asSub } from "./wishes";

const USUAL: readonly [number, Unit][] = [[1, "month"], [3, "month"], [6, "month"], [1, "year"], [2, "year"], [1, "week"]];
type Problem = { at?: "name" | "amount" | "next" | "days" | "seats" | "about"; text: string };

/** `bill`: it comes from this person's own bills, so say what stays behind. `wish`: one that was asked for: its words change, or with
 *  `start` the team pays for it now. */
export function TeamDialog({ team, row, bill, wish, start, currency: usual, today, onSave, onClose }: {
  team: string; row?: Row; bill?: BillOut; wish?: Wish; start?: boolean; currency: string; today: string; onSave: (told: Told, asks: boolean) => Promise<void>; onClose: () => void;
}) {
  const box = useRef<HTMLFormElement>(null), sub: Partial<Sub> & Pick<Sub, "name" | "amount" | "currency"> | undefined = row?.sub ?? (wish && asSub(wish));
  const [asks, setAsks] = useState(!!wish && !start), chooses = !row && !bill && !wish;
  const [name, setName] = useState((sub?.name ?? bill?.name ?? "").slice(0, NAME_MAX)), [currency, setCurrency] = useState(sub?.currency ?? usual);
  const [amount, setAmount] = useState(sub ? typedAmount(moneyOf(sub.currency), sub.amount / 10 ** cashOf(sub.currency).scale) : bill ? typedAmount(moneyOf(usual), bill.amount) : "");
  const [varies, setVaries] = useState(sub ? !!sub.varies : !!bill?.changesEachTime);
  const was = `${sub?.every ?? bill?.every ?? 1} ${sub?.unit ?? bill?.unit ?? "month"}`, [often, setOften] = useState(was);
  const [next, setNext] = useState(row?.next ?? bill?.next ?? ""), [last, setLast] = useState(sub ? !!sub.last : !!bill?.lastDayOfMonth);
  const [days, setDays] = useState<number | null>(sub?.cancelDays ?? bill?.cancelDaysBefore ?? null), [about, setAbout] = useState(sub?.about ?? "");
  const [seats, setSeats] = useState<number | null>(row?.seats ?? null);
  const [trial, setTrial] = useState(row ? !!row.trial : !!bill?.freeTrial);
  /** Why the amount is another one now. */
  const [price, setPrice] = useState<"new" | "mistake">("new");
  const [busy, setBusy] = useState(false), [wrong, setWrong] = useState<Problem | null>(null);
  const [every = 1, unit = "month"] = often.split(" ").map((v, i) => (i ? v : Number(v))) as [number, Unit];
  const rhythms = [...new Set([...USUAL.map(([n, u]) => `${n} ${u}`), was])].map((value) => { const [n, u] = value.split(" "); return { value, label: capital(rhythmText(Number(n), u as Unit)) }; });
  // The 28th of February or the 30th of April: only the person knows whether that day or the month's last one is meant.
  const shortEnd = (unit === "month" || unit === "year") && isDay(next) && next === lastDayOf(monthOf(next)) && dayOfMonth(next) < 31;
  const err = (at: Problem["at"]) => (wrong?.at === at ? wrong?.text : undefined);
  const typed = readMoney(amount, cashOf(currency)), askPrice = !!row && !!sub && !sub.varies && !varies && "minor" in typed && (typed.minor !== sub.amount || currency !== sub.currency);
  const put = <T,>(set: (v: T) => void) => (v: T) => { setWrong(null); set(v); };

  function read(): Problem | Told {
    if (!name.trim()) return { at: "name", text: "Give it a name, like “Design tool”." };
    if (name.trim().length > NAME_MAX) return { at: "name", text: `Shorten the name to ${NAME_MAX} characters.` };
    if (!amount.trim()) return { at: "amount", text: asks ? "Type what it would cost, or a guess." : varies ? "Type the last amount, or a guess." : "Type the amount." };
    const money = readMoney(amount, cashOf(currency));
    if ("help" in money) return { at: "amount", text: money.help };
    if (!asks && !isDay(next)) return { at: "next", text: trial ? "Choose the day of the first payment." : "Choose the day it renews next." };
    if (!asks && trial && next <= today) return { at: "next", text: "A free trial ends on a later day. Choose the day of the first payment." };
    if (!asks && next < today) return { at: "next", text: "Choose today or a later day." };
    if (!asks && days !== null && !(Number.isInteger(days) && days >= 0 && days <= 365)) return { at: "days", text: "Type a whole number up to 365." };
    if (!asks && seats !== null && !(Number.isInteger(seats) && seats >= 1 && seats <= SEATS_MAX)) return { at: "seats", text: "Type a whole number, 1 or more." };
    if (about.trim().length > ABOUT_MAX) return { at: "about", text: `Shorten this to ${ABOUT_MAX} characters.` };
    if (showsCard(about) || showsCard(name)) return { at: "about", text: "That looks like a whole card number. Leave it out." };
    return { name, amount: money.minor, currency, varies: varies && !asks, every, unit, next, last: (unit === "month" || unit === "year") && (shortEnd ? last : last && dayOfMonth(next) === 31), cancelDays: days, about, ...(seats && !asks ? { seats } : {}), ...(trial && !asks ? { trial: true } : {}), ...(askPrice && price === "mistake" ? { mistake: true } : {}) };
  }
  async function save() {
    if (busy) return;
    const told = read();
    if ("text" in told) { setWrong(told); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()); return; }
    setBusy(true); setWrong(null);
    try { await onSave(told, asks); } catch (e) { setWrong({ text: explain(e) }); setBusy(false); }
  }
  return (
    <Dialog title={wish ? (start ? `${team} pays for ${wish.name}` : "Change what you asked for") : row ? `Change what ${team} sees` : bill ? `Share with ${team}` : "Add a subscription"} width={440} typed={[name, currency, amount, varies, often, next, last, days, seats, trial, about, price, asks]} onClose={onClose}
      sub={bill ? `Everyone in ${team} sees only what is written here. How you pay it, your past payments and your note stay with you.` : row || asks ? `Everyone in ${team} sees it.` : `Everyone in ${team} sees it. You look after it until someone else does.`}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{row || (wish && !start) ? "Save changes" : asks ? `Ask ${team}` : bill ? "Share it" : "Add it"}</BusyButton></>}>
      <form ref={box} class="bi-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {chooses && <Segmented kind="choice" label="What to add" value={asks ? "ask" : "paid"} onChange={(v) => { setWrong(null); setAsks(v === "ask"); }} items={[{ value: "paid", label: "We pay for it" }, { value: "ask", label: "Ask for it first" }]} />}
        <Field label="Name" value={name} onInput={put(setName)} placeholder="Design tool" error={err("name")} autoFocus={!start} />
        <div class="bi-field">
          <div class="bi-pair">
            <Field label={varies && !asks ? `Last amount (${symbolOf(currency)})` : `Amount (${symbolOf(currency)})`} value={amount} onInput={put(setAmount)} error={err("amount")} />
            <Select label="Currency" value={currency} onChange={put(setCurrency)} options={CURRENCY_OPTIONS} />
          </div>
          {!asks && <Checkbox checked={varies} onChange={put(setVaries)} label="It changes each time" />}
        </div>
        {askPrice && <div class="bi-field bi-price">
          <Segmented kind="choice" label="Why the amount changes" value={price} onChange={put(setPrice)} items={[{ value: "new", label: "The price changed" }, { value: "mistake", label: "Fix a mistake" }]} />
          <p class="hint">{price === "new" ? `${team} sees that it was ${sayPrice(sub.amount, sub.currency)} until today.` : `${team} sees only the new amount.`}</p>
        </div>}
        {asks ? <Select label="How often" value={often} onChange={put(setOften)} options={rhythms} /> : <><div class="bi-field"><div class="bi-pair">
          <Select label="How often" value={often} onChange={put(setOften)} options={rhythms} />
          <DateField label={trial ? "First payment" : "Renews next"} value={next} min={today} onInput={put(setNext)} error={err("next")} />
        </div>
          <Checkbox checked={trial} onChange={put(setTrial)} label="It is a free trial until then" />
        </div>
        {shortEnd && <Checkbox checked={last} onChange={put(setLast)} label="Always on the last day of the month" />}
        <div class="bi-pair">
          <NumberField label="Last day to cancel" unit="days before" value={days} onInput={put(setDays)} min={0} max={365} placeholder="Not set" error={err("days")} />
          <NumberField label="Seats paid for" value={seats} onInput={put(setSeats)} min={1} max={SEATS_MAX} placeholder="Not set" hint={!err("seats") && seats && seats > 1 ? `The amount is for all ${seats}.` : undefined} error={err("seats")} />
        </div></>}
        <TextArea label={asks ? "What it is for (optional)" : "Good to know (optional)"} rows={2} value={about} onInput={put(setAbout)} placeholder={asks ? "What we would do with it, and what we use now" : "Where to cancel, and what it is for"} hint={err("about") ? undefined : asks ? "The team says who would use it." : "Everyone sees this. Leave out passwords."} error={err("about")} />
        <ErrorNote error={wrong && !wrong.at ? wrong.text : ""} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

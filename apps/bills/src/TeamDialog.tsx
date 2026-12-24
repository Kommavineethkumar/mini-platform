// What the team sees of a subscription: typed new, or filled in from a bill of this person's own.
import { BusyButton, Button, Checkbox, DateField, Dialog, ErrorNote, Field, NumberField, Segmented, Select, TextArea } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { CURRENCY_OPTIONS } from "./CurrencyDialog";
import { capital, type BillOut } from "./outlook";
import { dayOfMonth, isDay, lastDayOf, monthOf, rhythmText, type Unit } from "./days";
import { readMoney } from "./money";
import { moneyOf, sayPrice, symbolOf } from "./Price";
import { ABOUT_MAX, cashOf, NAME_MAX, type Row, showsCard, type Told } from "./teamSubs";
import { typedAmount } from "./amounts";
import { explain } from "./useBills";

const USUAL: readonly [number, Unit][] = [[1, "month"], [3, "month"], [6, "month"], [1, "year"], [2, "year"], [1, "week"]];
type Problem = { at?: "name" | "amount" | "next" | "about"; text: string };

/** `bill`: it comes from this person's own bills, so say what stays behind. */
export function TeamDialog({ team, row, bill, currency: usual, today, onSave, onClose }: { team: string; row?: Row; bill?: BillOut; currency: string; today: string; onSave: (told: Told) => Promise<void>; onClose: () => void }) {
  const box = useRef<HTMLFormElement>(null), sub = row?.sub;
  const [name, setName] = useState((sub?.name ?? bill?.name ?? "").slice(0, NAME_MAX)), [currency, setCurrency] = useState(sub?.currency ?? usual);
  const [amount, setAmount] = useState(sub ? typedAmount(moneyOf(sub.currency), sub.amount / 10 ** cashOf(sub.currency).scale) : bill ? typedAmount(moneyOf(usual), bill.amount) : "");
  const [varies, setVaries] = useState(sub ? !!sub.varies : !!bill?.changesEachTime);
  const was = `${sub?.every ?? bill?.every ?? 1} ${sub?.unit ?? bill?.unit ?? "month"}`, [often, setOften] = useState(was);
  const [next, setNext] = useState(row?.next ?? bill?.next ?? ""), [last, setLast] = useState(sub ? !!sub.last : !!bill?.lastDayOfMonth);
  const [days, setDays] = useState<number | null>(sub?.cancelDays ?? bill?.cancelDaysBefore ?? null), [about, setAbout] = useState(sub?.about ?? "");
  /** Why the amount is another one now. */
  const [price, setPrice] = useState<"new" | "mistake">("new");
  const [busy, setBusy] = useState(false), [wrong, setWrong] = useState<Problem | null>(null);
  const [every = 1, unit = "month"] = often.split(" ").map((v, i) => (i ? v : Number(v))) as [number, Unit];
  const rhythms = [...new Set([...USUAL.map(([n, u]) => `${n} ${u}`), was])].map((value) => { const [n, u] = value.split(" "); return { value, label: capital(rhythmText(Number(n), u as Unit)) }; });
  // The 28th of February or the 30th of April: only the person knows whether that day or the month's last one is meant.
  const shortEnd = (unit === "month" || unit === "year") && isDay(next) && next === lastDayOf(monthOf(next)) && dayOfMonth(next) < 31;
  const err = (at: Problem["at"]) => (wrong?.at === at ? wrong?.text : undefined);
  const typed = readMoney(amount, cashOf(currency)), askPrice = !!sub && !sub.varies && !varies && "minor" in typed && (typed.minor !== sub.amount || currency !== sub.currency);
  const put = <T,>(set: (v: T) => void) => (v: T) => { setWrong(null); set(v); };

  function read(): Problem | Told {
    if (!name.trim()) return { at: "name", text: "Give it a name, like “Design tool”." };
    if (name.trim().length > NAME_MAX) return { at: "name", text: `Shorten the name to ${NAME_MAX} characters.` };
    if (!amount.trim()) return { at: "amount", text: varies ? "Type the last amount, or a guess." : "Type the amount." };
    const money = readMoney(amount, cashOf(currency));
    if ("help" in money) return { at: "amount", text: money.help };
    if (!isDay(next)) return { at: "next", text: "Choose the day it renews next." };
    if (next < today) return { at: "next", text: "Choose today or a later day." };
    if (about.trim().length > ABOUT_MAX) return { at: "about", text: `Shorten this to ${ABOUT_MAX} characters.` };
    if (showsCard(about) || showsCard(name)) return { at: "about", text: "That looks like a whole card number. Leave it out." };
    return { name, amount: money.minor, currency, varies, every, unit, next, last: (unit === "month" || unit === "year") && (shortEnd ? last : last && dayOfMonth(next) === 31), cancelDays: days, about, ...(askPrice && price === "mistake" ? { mistake: true } : {}) };
  }
  async function save() {
    if (busy) return;
    const told = read();
    if ("text" in told) { setWrong(told); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()); return; }
    setBusy(true); setWrong(null);
    try { await onSave(told); } catch (e) { setWrong({ text: explain(e) }); setBusy(false); }
  }
  return (
    <Dialog title={row ? `Change what ${team} sees` : bill ? `Share with ${team}` : "Add a subscription"} width={440} typed={[name, currency, amount, varies, often, next, last, days, about, price]} onClose={onClose}
      sub={bill ? `Everyone in ${team} sees only what is written here. How you pay it, your past payments and your note stay with you.` : row ? `Everyone in ${team} sees it.` : `Everyone in ${team} sees it. You look after it until someone else does.`}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{row ? "Save changes" : bill ? "Share it" : "Add it"}</BusyButton></>}>
      <form ref={box} class="bi-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Name" value={name} onInput={put(setName)} placeholder="Design tool" error={err("name")} autoFocus />
        <div class="bi-field">
          <div class="bi-pair">
            <Field label={varies ? `Last amount (${symbolOf(currency)})` : `Amount (${symbolOf(currency)})`} value={amount} onInput={put(setAmount)} error={err("amount")} />
            <Select label="Currency" value={currency} onChange={put(setCurrency)} options={CURRENCY_OPTIONS} />
          </div>
          <Checkbox checked={varies} onChange={put(setVaries)} label="It changes each time" />
        </div>
        {askPrice && <div class="bi-field bi-price">
          <Segmented kind="choice" label="Why the amount changes" value={price} onChange={put(setPrice)} items={[{ value: "new", label: "The price changed" }, { value: "mistake", label: "Fix a mistake" }]} />
          <p class="hint">{price === "new" ? `${team} sees that it was ${sayPrice(sub.amount, sub.currency)} until today.` : `${team} sees only the new amount.`}</p>
        </div>}
        <div class="bi-pair">
          <Select label="How often" value={often} onChange={put(setOften)} options={rhythms} />
          <DateField label="Renews next" value={next} min={today} onInput={put(setNext)} error={err("next")} />
        </div>
        {shortEnd && <Checkbox checked={last} onChange={put(setLast)} label="Always on the last day of the month" />}
        <NumberField label="Last day to cancel" unit="days before" value={days} onInput={put(setDays)} min={0} max={365} placeholder="Not set" />
        <TextArea label="Good to know (optional)" rows={2} value={about} onInput={put(setAbout)} placeholder="Where to cancel, and what it is for" hint={err("about") ? undefined : "Everyone sees this. Leave out passwords."} error={err("about")} />
        <ErrorNote error={wrong && !wrong.at ? wrong.text : ""} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}

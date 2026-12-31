// The four forms. Each stays open with its problem beside what was typed until the worker has kept it.
import { BusyButton, Button, Checkbox, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, Segmented, Select } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { explain } from "./api";
import { type Book, distanceText, distanceWord, economiesOf, type Economy, economyOf, economyUnit, type FillRow, fuelWords, isUse, type Kind, type PaperRow, rateOf, readAmount, readOdometer, type VehicleRow, type WorkRow } from "./core";
import { CURRENCIES } from "@mini/types/currencies";
import { addMonths, isDay } from "./days";
import { InSpending, type SpendingPress } from "./InSpending";
import { odometerHint, offered } from "./known";
import { readPrice, toDecimal, toKept } from "./money";
import { sayMoney } from "./viewMoney";

type Input = Record<string, unknown>;
/** What is missing or cannot be read, and the box it is about. */
interface Wrong { at: string; text: string }
/** What to say at a box. */
type Err = (at: string) => string | undefined;
interface FormProps { title: string; sub?: string; typed: unknown; saveLabel: string; /** What to send, or what is missing. */ read: () => Input | { wrong: Wrong }; onSave: (i: Input) => Promise<void>; onDelete?: () => Promise<void>; /** What changed in it, and the way back. */ onHistory?: () => void; onClose: () => void; children: (err: Err) => ComponentChildren }

function Form({ title, sub, typed, saveLabel, read, onSave, onDelete, onHistory, onClose, children }: FormProps) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [wrong, setWrong] = useState<Wrong | null>(null), form = useRef<HTMLFormElement>(null), holds = JSON.stringify(typed);
  // The box that is wrong has the keyboard and its words; typing on takes them away.
  useEffect(() => { if (wrong) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [wrong]);
  useEffect(() => setWrong(null), [holds]);
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(""); setWrong(null);
    try { await work(); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  const save = () => {
    const i = read();
    if ("wrong" in i) { setError(""); setWrong(i.wrong as Wrong); } else void run(() => onSave(i));
  };
  return (
    <Dialog title={title} sub={sub} width={440} typed={typed} onClose={onClose}
      footer={<>{onDelete && <span class="vh-foot-start"><Button kind="ghost" disabled={busy} onClick={() => void run(onDelete)}>Delete</Button>{onHistory && <Button kind="ghost" disabled={busy} haspopup="dialog" onClick={onHistory}>History</Button>}</span>}<Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>{saveLabel}</BusyButton></>}>
      <form ref={form} class="vh-form" onSubmit={(e) => { e.preventDefault(); save(); }}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.repeat && !e.isComposing && e.target instanceof HTMLInputElement && e.target.type !== "checkbox") { e.preventDefault(); save(); } }}>
        {children((at) => (wrong?.at === at ? wrong.text : undefined))}
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}

/** What the boxes hold, laid out for the worker: a left-out detail is named, so a change can take it away. Of an entry that is there only
 *  what was changed goes along, so what the Agent or another window changed in it meanwhile stays. */
function details(row: object | undefined, all: Input): Input {
  const out: Input = {}, without: string[] = [], was = row as Input | undefined;
  for (const [k, v] of Object.entries(all)) if (v === null || v === "") { if (was?.[k] !== undefined) without.push(k); } else if (was?.[k] !== v) out[k] = v;
  return was ? { id: was.id, ...out, ...(without.length ? { without } : {}) } : out;
}
/** What is in a box: nothing (null), a number, or what is none. A number that was there stays as it is while nobody types over it. */
const typedNumber = (text: string, was: number | undefined, read: (text: string) => number | null): number | null | undefined => (was !== undefined && text === String(was) ? was : text.trim() ? read(text) ?? undefined : null);
/** The cost that was typed. One kept in a currency with more decimals stays as it is unless it is typed again. */
function typedCost(text: string, was: number | undefined, code: string): { minor: number | null } | { help: string } {
  if (!text.trim()) return { minor: null };
  return was !== undefined && text === String(was) ? { minor: toKept(was) } : readPrice(text, code);
}
const shownNumber = (n: number | undefined): string => (n === undefined ? "" : String(n));
const costLabel = (v: VehicleRow): string => { const c = CURRENCIES.find((x) => x.code === v.currency); return `Cost (${c?.symbol ?? v.currency})`; };

const wrongAt = (at: string, text: string): { wrong: Wrong } => ({ wrong: { at, text } });

interface Common { book: Book; today: string; onSave: (i: Input) => Promise<void>; onDelete?: () => Promise<void>; onHistory?: () => void; onClose: () => void }

export function FillForm({ row, book, today, spending, ...rest }: Common & { row?: FillRow; spending?: SpendingPress }) {
  const v = book.vehicle, words = fuelWords(v.fuel);
  const [odometer, setOdometer] = useState(shownNumber(row?.odometer)), [amount, setAmount] = useState(shownNumber(row?.amount)), [cost, setCost] = useState(shownNumber(row?.cost));
  const [full, setFull] = useState(row?.full ?? true), [missed, setMissed] = useState(row?.missed ?? false), [day, setDay] = useState(row?.day ?? today);
  const paid = typedCost(cost, row?.cost, v.currency), much = typedNumber(amount, row?.amount, readAmount);
  const rate = "minor" in paid && paid.minor && much ? `${sayMoney(rateOf(paid.minor, much, v.currency), v.currency)} for each ${words.one}` : "";
  const read = () => {
    const at = typedNumber(odometer, row?.odometer, readOdometer);
    if (at === null) return wrongAt("odometer", "Type what the odometer shows.");
    if (at === undefined) return wrongAt("odometer", "Type the odometer as a number, like 23410.");
    if (!much) return wrongAt("amount", "Type how much went in as a number, like 32.5.");
    if ("help" in paid) return wrongAt("cost", paid.help);
    return details(row, { odometer: at, amount: much, cost: paid.minor === null ? null : toDecimal(paid.minor), day, full, missed });
  };
  return (
    <Form title={row ? "Change the fill-up" : "Add fill-up"} sub={v.name} typed={[odometer, amount, cost, full, missed, day]} saveLabel={row ? "Save changes" : "Add fill-up"} read={read} {...rest}>{(err) => <>
      <Field label={`Odometer (${distanceWord(v.distance)})`} value={odometer} onInput={setOdometer} autoFocus error={err("odometer")} hint={row ? undefined : odometerHint(typedNumber(odometer, undefined, readOdometer), much, { full, missed }, book)} />
      <div class="vh-pair">
        <Field label={words.many} value={amount} onInput={setAmount} error={err("amount")} />
        <Field label={costLabel(v)} value={cost} onInput={setCost} error={err("cost")} hint={rate || undefined} />
      </div>
      <Checkbox checked={full} onChange={setFull} label={v.fuel === "kwh" ? "Charged to full" : "Filled to the top"} sub={`${isUse(v) ? "What it uses" : "How far it goes"} is worked out from one full ${v.fuel === "kwh" ? "charge" : "tank"} to the next.`} />
      {(book.fills.length > (row ? 1 : 0) || missed) && <Checkbox checked={missed} onChange={setMissed} label="I left out a fill-up before this one" />}
      <DateField label="Date" value={day} max={today} onInput={setDay} />
      {row && spending && <InSpending row={row} {...spending} />}
    </>}</Form>
  );
}

/** How far apart services usually are. */
const SERVICE_EVERY = [5000, 10_000];
const WORK = ["Service", "Tyres", "Battery", "Brakes", "Repair"], PAPERS = ["Insurance", "Pollution check", "Road tax", "Licence", "Next service"];

function What({ label, value, onChange, starters, focus, error }: { error: string | undefined; label: string; value: string; onChange: (v: string) => void; starters: readonly string[]; focus: boolean }) {
  return (
    <div class="vh-what">
      <Field label={label} value={value} onInput={onChange} autoFocus={focus} error={error} />
      <ChipGroup label="Common ones">{starters.map((s) => <Chip key={s} pressed={value === s} onClick={() => onChange(s)}>{s}</Chip>)}</ChipGroup>
    </div>
  );
}

export function WorkForm({ row, book, today, spending, ...rest }: Common & { row?: WorkRow; spending?: SpendingPress }) {
  const v = book.vehicle;
  const [what, setWhat] = useState(row?.what ?? ""), [day, setDay] = useState(row?.day ?? today), [odometer, setOdometer] = useState(shownNumber(row?.odometer)), [cost, setCost] = useState(shownNumber(row?.cost)), [note, setNote] = useState(row?.note ?? "");
  const read = () => {
    const at = typedNumber(odometer, row?.odometer, readOdometer), paid = typedCost(cost, row?.cost, v.currency);
    if (!what.trim()) return wrongAt("what", "Say what was done, like Service or Tyres.");
    if (at === undefined) return wrongAt("odometer", "Type the odometer as a number, like 23410.");
    if ("help" in paid) return wrongAt("cost", paid.help);
    return details(row, { what, day, odometer: at, cost: paid.minor === null ? null : toDecimal(paid.minor), note });
  };
  return (
    <Form title={row ? "Change the work" : "Add work done"} sub={v.name} typed={[what, day, odometer, cost, note]} saveLabel={row ? "Save changes" : "Add work"} read={read} {...rest}>{(err) => <>
      <What label="What was done" value={what} onChange={setWhat} starters={offered(WORK, book.works.map((w) => w.what))} focus={!row} error={err("what")} />
      <div class="vh-pair">
        <DateField label="Date" value={day} max={today} onInput={setDay} />
        <Field label={`Odometer (${distanceWord(v.distance)}), optional`} value={odometer} onInput={setOdometer} error={err("odometer")} />
      </div>
      <Field label={`${costLabel(v)}, optional`} value={cost} onInput={setCost} error={err("cost")} />
      <Field label="Note, optional" value={note} onInput={setNote} placeholder="The garage, the make of the tyres" />
      {row && spending && <InSpending row={row} {...spending} />}
    </>}</Form>
  );
}

export function PaperForm({ row, start = "", done, book, today, ...rest }: Common & { row?: PaperRow; start?: string; /** The day it was done: the next one is counted from there. */ done?: string }) {
  const v = book.vehicle;
  const [what, setWhat] = useState(row?.what ?? start), [until, setUntil] = useState(row?.until ?? ""), [at, setAt] = useState(shownNumber(row?.atOdometer));
  const byOdometer = !!row?.atOdometer || /service|oil|tyre|tire/i.test(what) || !!at;
  // A renewal runs on from the day it ends, or from today once that has passed.
  const from = done && until === (row?.until ?? "") ? done : isDay(until) && until >= today ? until : today, on = !!until && from !== done;
  /** Pressed twice it is counted from the same day: 31 August, 28 February, 31 August. */
  const counted = useRef<{ from: string; months: number } | null>(null);
  const add = (months: number) => {
    const last = counted.current, now = last && until === addMonths(last.from, last.months) ? { from: last.from, months: last.months + months } : { from, months };
    counted.current = now;
    setUntil(addMonths(now.from, now.months));
  };
  const read = () => {
    const due = typedNumber(at, row?.atOdometer, readOdometer);
    if (!what.trim()) return wrongAt("what", "Say what runs out, like Insurance or Next service.");
    if (due === undefined) return wrongAt("odometer", "Type the odometer as a number, like 30000.");
    if (!until && due === null) return wrongAt("until", byOdometer ? "Give the day it is due, or what the odometer shows then." : "Give the last day.");
    return details(row, { what, until, atOdometer: due });
  };
  return (
    <Form title={done ? "When is the next one?" : row ? "Change or renew" : "Add what runs out"} sub={v.name} typed={[what, until, at]} saveLabel={row ? "Save changes" : "Add"} read={read} {...rest}>{(err) => <>
      <What label="What runs out" value={what} onChange={setWhat} starters={row ? PAPERS : PAPERS.filter((p) => p === what || !book.papers.some((x) => x.what.toLowerCase() === p.toLowerCase()))} focus={!row && !start} error={err("what")} />
      <div class="vh-what">
        <DateField label={byOdometer ? "Due on" : "Last day"} value={until} onInput={setUntil} error={err("until")} />
        <div class="vh-inline"><Button size="sm" onClick={() => add(6)}>{on ? "6 months on" : "In 6 months"}</Button><Button size="sm" onClick={() => add(12)}>{on ? "1 year on" : "In 1 year"}</Button></div>
      </div>
      {byOdometer && <div class="vh-what"><Field label={`Or when the odometer shows (${distanceWord(v.distance)})`} value={at} onInput={setAt} error={err("odometer")} hint={book.odometer === undefined ? undefined : `It shows ${distanceText(book.odometer, v)} now`} />
        {book.odometer !== undefined && <div class="vh-inline">{SERVICE_EVERY.map((far) => <Button key={far} size="sm" onClick={() => setAt(String(Math.round((book.odometer ?? 0) + far)))}>{`${distanceText(far, v)} from now`}</Button>)}</div>}</div>}
    </>}</Form>
  );
}

const KIND_WORDS: { value: Kind; label: string }[] = [{ value: "car", label: "Car" }, { value: "scooter", label: "Scooter" }, { value: "bike", label: "Bike" }];

const WAY_WORDS: Record<Economy, string> = { per_unit: ", more is better", per_100: ", less is better", uk_mpg: " (UK gallons)" };

export function VehicleForm({ row, currency, kind: first = "car", ...rest }: { row?: VehicleRow; currency: string; kind?: Kind; onSave: (i: Input) => Promise<void>; onDelete?: () => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(row?.name ?? ""), [kind, setKind] = useState<Kind>(row?.kind ?? first), [distance, setDistance] = useState(row?.distance ?? "km"), [fuel, setFuel] = useState(row?.fuel ?? "l"), [code, setCode] = useState(row?.currency ?? currency);
  // The likeliest for these units until the person picks one.
  const [picked, setPicked] = useState<Economy>(), ways = economiesOf({ distance, fuel, currency: code }), economy = economyOf({ distance, fuel, currency: code, economy: picked ?? row?.economy });
  const label = (c: (typeof CURRENCIES)[number]) => `${c.name.charAt(0).toUpperCase()}${c.name.slice(1)} (${c.symbol === c.code ? c.code : `${c.symbol}, ${c.code}`})`;
  const read = () => (name.trim() ? details(row, { name, kind, distance, fuel, currency: code, ...(picked === economy ? { economy } : {}) }) : wrongAt("name", "Give it a name, like Swift or Activa."));
  return (
    <Form title={row ? "Change vehicle" : "Add vehicle"} typed={[name, kind, distance, fuel, code, picked]} saveLabel={row ? "Save changes" : "Add vehicle"} read={read} {...rest}>{(err) => <>
      <Segmented kind="choice" label="Kind" value={kind} onChange={setKind} items={KIND_WORDS} />
      <Field label="Name" value={name} onInput={setName} placeholder={kind === "scooter" ? "Activa" : kind === "bike" ? "Pulsar" : "Swift"} autoFocus error={err("name")} />
      <Disclosure title="Units and money" defaultOpen={!!row}>
        <div class="vh-form">
          <div class="vh-pair">
            <Select label="Distance" value={distance} onChange={setDistance} options={[{ value: "km", label: "Kilometres" }, { value: "mi", label: "Miles" }]} />
            <Select label="What goes in" value={fuel} onChange={setFuel} options={[{ value: "l", label: "Litres" }, { value: "gal", label: "Gallons" }, { value: "kg", label: "Kilograms (gas)" }, { value: "kwh", label: "Electricity (kWh)" }]} />
          </div>
          {ways.length > 1 && <Select label="Show fuel use as" value={economy} onChange={setPicked} options={ways.map((w) => ({ value: w, label: `${economyUnit({ distance, fuel, currency: code }, w)}${WAY_WORDS[w]}` }))} />}
          <Select label="Money" value={code} onChange={setCode} hint={row ? "Numbers stay as you wrote them. Nothing is converted." : undefined} options={[...CURRENCIES].sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ value: c.code, label: label(c) }))} />
        </div>
      </Disclosure>
    </>}</Form>
  );
}

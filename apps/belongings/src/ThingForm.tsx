// Writing a thing down, and changing it. A name is enough; the rest waits under "More details", open when some of it is filled in.
import { BusyButton, Button, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, IconButton, NumberField, Select, TextArea, useKeepFocus } from "@mini/kit";
import { useMemo, useRef, useState } from "preact/hooks";
import { explain } from "./api";
import { currencyOf } from "./currencies";
import { addDays, addMonths, fullDate, isDay } from "./days";
import { type Picture, readPicture } from "./image";
import { example, readPrice, toDecimal, toKept } from "./money";
import { PictureAdder } from "./Pictures";
import type { ThingRow } from "./rows";
import { PHOTOS_MAX, type ThingFields } from "./thing";
import { sayMoney } from "./viewMoney";

const PLACES_SHOWN = 6;

type UntilKind = "none" | "days" | "months" | "years" | "date";
interface UntilValue { kind: UntilKind; count: number | null; on: string }
const untilOf = (date?: string, days?: number, months?: number): UntilValue =>
  days ? { kind: "days", count: days, on: "" } : months ? (months % 12 ? { kind: "months", count: months, on: "" } : { kind: "years", count: months / 12, on: "" }) : date ? { kind: "date", count: null, on: date } : { kind: "none", count: null, on: "" };
const WORDS: Record<UntilKind, string> = { none: "Not set", days: "Days after buying", months: "Months", years: "Years", date: "Until a date" };
const USUAL: Partial<Record<UntilKind, number>> = { days: 30, months: 6, years: 2 };

const monthsIn = (v: UntilValue): number => (v.kind === "years" ? 12 : 1) * (v.count ?? 0);
function lastDay(v: UntilValue, bought: string): string | undefined {
  if (!isDay(bought) || !v.count || !Number.isInteger(v.count) || v.count < 1 || v.count > 1000) return undefined;
  return v.kind === "days" ? addDays(bought, v.count) : addMonths(bought, monthsIn(v));
}

/** How long something lasts from the day it was bought, or the day it ends. Says which day that is as soon as it is known. */
function UntilField({ label, kinds, value, bought, onChange }: { label: string; kinds: readonly UntilKind[]; value: UntilValue; bought: string; onChange: (v: UntilValue) => void }) {
  const counted = value.kind !== "none" && value.kind !== "date", end = counted ? lastDay(value, bought) : undefined;
  return (
    <div class="bl-field">
      <div class="bl-until">
        <Select label={label} value={value.kind} onChange={(kind) => onChange({ kind, count: value.kind === kind ? value.count : USUAL[kind] ?? null, on: value.on })} options={kinds.map((k) => ({ value: k, label: WORDS[k] }))} />
        {counted && <NumberField ariaLabel={`${label}, ${WORDS[value.kind].toLowerCase()}`} value={value.count} min={1} max={1000} steppers onInput={(count) => onChange({ ...value, count })} />}
        {value.kind === "date" && <DateField ariaLabel={`${label}, the last day`} value={value.on} onInput={(on) => onChange({ ...value, on })} />}
      </div>
      {counted && <p class="hint">{end ? `Until ${fullDate(end)}` : isDay(bought) ? "Give a whole number." : "Counted from the day it was bought. Fill that in too."}</p>}
    </div>
  );
}

/** Enter in a number, date or time box saves, as it does in a text box. */
export const enterSaves = (save: () => void) => (e: KeyboardEvent): void => {
  if (e.key !== "Enter" || e.repeat || !(e.target instanceof HTMLInputElement) || !/^(number|date|time)$/.test(e.target.type)) return;
  e.preventDefault();
  save();
};

export function ThingForm({ row, name: named = "", places, today, currency, onSave, onClose }: {
  row?: ThingRow; name?: string; places: readonly string[]; today: string; currency: string; onSave: (fields: ThingFields, pictures: Picture[]) => Promise<void>; onClose: () => void;
}) {
  const [text, setText] = useState({ name: row?.name ?? named, place: row?.place ?? "", maker: row?.maker ?? "", model: row?.model ?? "", serial: row?.serial ?? "", from: row?.from ?? "", notes: row?.notes ?? "", bought: row?.bought ?? "" });
  const [price, setPrice] = useState(row?.price ? String(row.price) : "");
  const [returns, setReturns] = useState(untilOf(row?.returnUntil, row?.returnDays));
  const [warranty, setWarranty] = useState(untilOf(row?.warrantyUntil, undefined, row?.warrantyMonths));
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [reading, setReading] = useState(false);
  const [more, setMore] = useState(!!row);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [priceError, setPriceError] = useState("");
  const set = (k: keyof typeof text) => (v: string) => setText((all) => ({ ...all, [k]: v }));
  // A price kept in a currency with more decimals is left as it is unless it is typed again.
  const read = useMemo(() => (!price.trim() ? null : row?.price && price === String(row.price) ? { minor: toKept(row.price) } : readPrice(price, currency)), [price, currency]);

  async function addPictures(files: File[]) {
    setError(""); setMore(true); setReading(true);
    const room = PHOTOS_MAX - pictures.length;
    for (const f of files.slice(0, room)) {
      try { const p = await readPicture(f); setPictures((all) => [...all, p].slice(0, PHOTOS_MAX)); } catch (e) { setError(explain(e)); }
    }
    if (files.length > room) setError(`A thing can have ${PHOTOS_MAX} photos. The others were left out.`);
    setReading(false);
  }

  async function save() {
    if (busy || reading) return;
    if (!text.name.trim()) { setError("Give it a name, like “Washing machine”."); return; }
    if (read && "help" in read) { setPriceError(read.help); setMore(true); return; }
    for (const [v, what] of [[returns, "how long it can be returned"], [warranty, "how long the warranty is"]] as const) {
      if (v.kind !== "none" && (v.kind === "date" ? !v.on : !v.count)) { setError(`Say ${what}, or choose “Not set”.`); setMore(true); return; }
    }
    setBusy(true); setError("");
    try {
      await onSave({
        ...text, ...(row || read ? { price: read ? toDecimal(read.minor) : 0 } : {}),
        ...(returns.kind === "date" ? { returnUntil: returns.on } : row || returns.count ? { returnDays: returns.count ?? 0 } : {}),
        ...(warranty.kind === "date" ? { warrantyUntil: warranty.on } : row || warranty.count ? { warrantyMonths: warranty.kind === "none" ? 0 : monthsIn(warranty) } : {}),
      }, pictures);
    } catch (e) { setError(explain(e)); setBusy(false); }
  }

  // A picture left out takes its button with it.
  const picked = useRef<HTMLFieldSetElement>(null);
  useKeepFocus(picked);
  const enter = () => void save();
  const known = places.filter((p) => p.toLowerCase() !== text.place.trim().toLowerCase()).slice(0, PLACES_SHOWN);
  return (
    <Dialog title={row ? "Edit thing" : "Add thing"} width={460} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={enter}>{row ? "Save changes" : "Add thing"}</BusyButton></>}>
      <form class="bl-form" onSubmit={(e) => { e.preventDefault(); enter(); }} onKeyDown={enterSaves(enter)}>
        <Field label="What is it" value={text.name} onInput={set("name")} placeholder="Washing machine" onEnter={enter} autoFocus />
        <div class="bl-field">
          <Field label="Where it is kept" value={text.place} onInput={set("place")} placeholder="Kitchen" onEnter={enter} />
          {known.length > 0 && <ChipGroup label="Places you use">{known.map((p) => <Chip key={p} size="sm" onClick={() => set("place")(p)}>{p}</Chip>)}</ChipGroup>}
        </div>
        <Disclosure title="More details" sub={row ? undefined : "Warranty, serial number, price, photos"} open={more} onToggle={setMore}>
          <div class="bl-form bl-details">
            <div class="bl-pair">
              <DateField label="Bought on" value={text.bought} max={today} onInput={set("bought")} />
              <Field label="From where" value={text.from} onInput={set("from")} placeholder="Shop or person" onEnter={enter} />
            </div>
            <UntilField label="Can be returned" kinds={["none", "days", "date"]} value={returns} bought={text.bought} onChange={setReturns} />
            <UntilField label="Warranty" kinds={["none", "years", "months", "date"]} value={warranty} bought={text.bought} onChange={setWarranty} />
            <div class="bl-pair">
              <Field label="Maker" value={text.maker} onInput={set("maker")} placeholder="Bosch" onEnter={enter} />
              <Field label="Model" value={text.model} onInput={set("model")} placeholder="WAN28281" onEnter={enter} />
              <Field label="Serial number" value={text.serial} onInput={set("serial")} onEnter={enter} />
              <Field label={`Price (${currencyOf(currency).symbol})`} value={price} onInput={(v) => { setPrice(v); setPriceError(""); }} placeholder={example(currency)} error={priceError || undefined}
                hint={read && "minor" in read && read.minor ? sayMoney(read.minor, currency) : undefined} onEnter={enter} />
            </div>
            <TextArea label="Notes" value={text.notes} onInput={set("notes")} rows={3} placeholder="Colour, size, where the manual is" />
            {!row && <fieldset ref={picked} class="bl-field">
              <legend class="lbl">Photos</legend>
              {pictures.length > 0 && <ul class="bl-photos">{pictures.map((p, i) => <li key={p.thumb} class="bl-picked"><img src={p.thumb} alt="" /><IconButton icon="x" size={14} label={`Leave out photo ${i + 1}`} onClick={() => setPictures((all) => all.filter((x) => x !== p))} /></li>)}</ul>}
              <PictureAdder have={pictures.length} busy={reading} onFiles={(f) => void addPictures(f)} />
              <p class="hint">Of the thing, its receipt or its label. Photos stay on this device.</p>
            </fieldset>}
          </div>
        </Disclosure>
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}

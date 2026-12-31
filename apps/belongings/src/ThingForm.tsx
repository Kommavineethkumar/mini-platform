// Writing a thing down, and changing it. A name is enough; the rest waits under "More details", open when some of it is filled in.
import { BusyButton, Button, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, IconButton, NumberField, Select, TextArea, useKeepFocus } from "@mini/kit";
import { TypedBack, useKeptForm } from "@mini/kit/src/keptForm";
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { explain } from "./api";
import { currencyOf } from "@mini/types/currencies";
import { addDays, addMonths, fullDate, isDay } from "./days";
import { type Picture, readPictures } from "./image";
import { useKeptPictures } from "./keptPictures";
import { example, readPrice, toDecimal, toKept } from "./money";
import { PictureAdder } from "./Pictures";
import type { ThingRow } from "./rows";
import { PHOTOS_MAX, type ThingFields } from "./thing";
import { sayMoney } from "./viewMoney";

const PLACES_SHOWN = 6;
const BLANK = { name: "", place: "", maker: "", model: "", serial: "", from: "", notes: "", bought: "" };

/** What is wrong, and beside which field. */
interface Wrong { message: string; at?: "name" | "price" }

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

/** What a new thing's form begins with. */
export interface Start { /** Only a name to begin with, so the rest stays folded. */ brief?: true; name?: string; place?: string; bought?: string; warrantyMonths?: number; price?: number; notes?: string; /** Another app filled it in (fromApp.ts): what the person left half typed in this form earlier stays kept as it is. */ sent?: true; /** Why there is no price. */ noPrice?: string; /** Another of these is there already: all of it but what belongs to that one alone, its serial number and its notes. */ like?: ThingRow }

export function ThingForm({ row, start, places, today, currency, onSave, onClose }: {
  row?: ThingRow; start?: Start; places: readonly string[]; today: string; currency: string; onSave: (fields: ThingFields, pictures: Picture[], /** The form stays open for the next one. */ again?: boolean) => Promise<void>; onClose: () => void;
}) {
  const was = row ?? start?.like;
  const [text, setText] = useState({ name: was?.name ?? start?.name ?? "", place: was?.place ?? start?.place ?? "", maker: was?.maker ?? "", model: was?.model ?? "", serial: row?.serial ?? "", from: was?.from ?? "", notes: row?.notes ?? start?.notes ?? "", bought: was?.bought ?? start?.bought ?? "" });
  const [price, setPrice] = useState(was?.price ? String(was.price) : start?.price ? String(start.price) : "");
  const [returns, setReturns] = useState(untilOf(was?.returnUntil, was?.returnDays));
  const [warranty, setWarranty] = useState(untilOf(was?.warrantyUntil, undefined, was?.warrantyMonths ?? start?.warrantyMonths));
  const [pictures, setPictures] = useState<Picture[]>([]);
  /** What the form held as it was opened. Of a thing that is there already only what differs from it is sent: the Agent or another window
   *  may have changed the rest meanwhile. */
  const [opened] = useState({ text, price, returns, warranty }), same = (now: unknown, then: unknown) => !!row && JSON.stringify(now) === JSON.stringify(then);
  const [reading, setReading] = useState(false);
  const [more, setMore] = useState(!!row || (!!start && !start.brief));
  const kept = useKeptForm(mini, row ? `edit:${row.id}` : start?.sent ? undefined : "add", text.name.trim(), { ...text, price, returns, warranty }, ({ price, returns, warranty, ...text }) => {
    setText(text); setPrice(price); setReturns(returns); setWarranty(warranty);
    if (Object.entries(text).some(([k, v]) => v && k !== "name" && k !== "place") || price || returns.kind !== "none" || warranty.kind !== "none") setMore(true);
  }, row ? {} : { ...BLANK, price: "", returns: untilOf(), warranty: untilOf() });
  // The photos chosen for a new thing are kept beside the words: "Start over" lets both go.
  const photosBack = useKeptPictures(!row && !start?.sent, !!(start?.name ?? start?.like), pictures, (all) => { setPictures(all); setMore(true); });
  const back = { back: kept.back || photosBack, startOver: () => { setPictures([]); kept.startOver(); } };
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<Wrong | null>(null);
  /** The one just added, while the form is open for the next. */
  const [added, setAdded] = useState("");
  const [leaving, setLeaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const written = JSON.stringify([text, price, returns, warranty]), first = useRef(written), changed = useRef(false);
  changed.current = written !== first.current || pictures.length > 0;
  /** Escape and a press beside the form come by accident, so they ask first; Cancel is meant. The dialog keeps the first of these it is given. */
  const leave = () => { if (changed.current) setLeaving(true); else onClose(); };
  /** One dialog after the other, so that the keyboard goes back to the button the form was opened with. */
  const discard = () => { setLeaving(false); requestAnimationFrame(onClose); };
  // The form is longer than its window: what is wrong is brought into sight, and the keyboard to the field it is in.
  useEffect(() => {
    if (!wrong) return;
    const field = wrong.at && form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (field) field.focus(); else form.current?.querySelector('[role="alert"]')?.scrollIntoView?.({ block: "nearest" });
  }, [wrong]);
  const set = (k: keyof typeof text) => (v: string) => setText((all) => ({ ...all, [k]: v }));
  // A price kept in a currency with more decimals is left as it is unless it is typed again.
  const read = useMemo(() => (!price.trim() ? null : was?.price && price === String(was.price) ? { minor: toKept(was.price) } : readPrice(price, currency)), [price, currency]);

  async function addPictures(files: File[]) {
    setWrong(null); setMore(true); setReading(true);
    try {
      const { pictures: more, left } = await readPictures(files, PHOTOS_MAX - pictures.length);
      setPictures((all) => [...all, ...more].slice(0, PHOTOS_MAX));
      if (left.length) setWrong({ message: left.join(" ") });
    } catch (e) { setWrong({ message: explain(e) }); }
    setReading(false);
  }

  async function save(again = false) {
    if (busy || reading) return;
    if (!text.name.trim()) { setWrong({ message: "Give it a name, like “Washing machine”.", at: "name" }); return; }
    if (read && "help" in read) { setWrong({ message: read.help, at: "price" }); setMore(true); return; }
    for (const [v, what] of [[returns, "how long it can be returned"], [warranty, "how long the warranty is"]] as const) {
      if (v.kind !== "none" && (v.kind === "date" ? !v.on : !v.count)) { setWrong({ message: `Say ${what}, or choose “Not set”.` }); setMore(true); return; }
    }
    setBusy(true); setWrong(null);
    try {
      await onSave({
        ...Object.fromEntries(Object.entries(text).filter(([k, v]) => !same(v, opened.text[k as keyof typeof text]))), ...((row || read) && !same(price, opened.price) ? { price: read ? toDecimal(read.minor) : 0 } : {}),
        ...(same(returns, opened.returns) ? {} : returns.kind === "date" ? { returnUntil: returns.on } : row || returns.count ? { returnDays: returns.count ?? 0 } : {}),
        ...(same(warranty, opened.warranty) ? {} : warranty.kind === "date" ? { warrantyUntil: warranty.on } : row || warranty.count ? { warrantyMonths: warranty.kind === "none" ? 0 : monthsIn(warranty) } : {}),
      }, pictures, again);
      if (!again) return;
      // What is written down next is mostly in the same place, so that stays.
      const next = { ...BLANK, place: text.place };
      first.current = JSON.stringify([next, "", untilOf(), untilOf()]);
      setAdded(text.name.trim()); setText(next); setPrice(""); setReturns(untilOf()); setWarranty(untilOf()); setPictures([]); setBusy(false);
      form.current?.querySelector("input")?.focus();
    } catch (e) { setWrong({ message: explain(e) }); setBusy(false); }
  }

  // A picture left out takes its button with it.
  const picked = useRef<HTMLFieldSetElement>(null);
  useKeepFocus(picked);
  const enter = () => void save();
  const known = places.filter((p) => p.toLowerCase() !== text.place.trim().toLowerCase()).slice(0, PLACES_SHOWN);
  return (
    <Dialog title={row ? "Edit thing" : "Add thing"} width={460} onClose={leave}
      footer={<><Button onClick={onClose}>{added ? "Close" : "Cancel"}</Button>{!row && <Button disabled={busy || reading} onClick={() => void save(true)}>Add and start another</Button>}<BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={enter}>{row ? "Save changes" : "Add thing"}</BusyButton></>}>
      <form ref={form} class="bl-form" onSubmit={(e) => { e.preventDefault(); enter(); }} onKeyDown={enterSaves(enter)}>
        <TypedBack kept={back} />
        {start?.noPrice && !price.trim() && !added && <p class="hint">{start.noPrice}</p>}
        <Field label="What is it" value={text.name} onInput={(v) => { set("name")(v); setAdded(""); if (wrong?.at === "name") setWrong(null); }} error={wrong?.at === "name" ? wrong.message : undefined} placeholder="Washing machine" onEnter={enter} autoFocus />
        {!row && <p class={added ? "hint" : "sr-only"} role="status">{added ? `Added: ${added}` : ""}</p>}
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
              <Field label={`Price (${currencyOf(currency).symbol})`} value={price} onInput={(v) => { setPrice(v); if (wrong?.at === "price") setWrong(null); }} placeholder={example(currency)} error={wrong?.at === "price" ? wrong.message : undefined}
                hint={read && "minor" in read && read.minor ? sayMoney(read.minor, currency) : undefined} onEnter={enter} />
            </div>
            <TextArea label="Notes" value={text.notes} onInput={set("notes")} rows={3} placeholder="Colour, size, where the manual is" />
            {!row && <fieldset ref={picked} class="bl-field">
              <legend class="lbl">Photos</legend>
              <span class="sr-only" role="status">{pictures.length ? `${pictures.length} ${pictures.length === 1 ? "photo" : "photos"} chosen` : ""}</span>
              {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
              {pictures.length > 0 && <ul role="list" class="bl-photos">{pictures.map((p, i) => <li key={p.thumb} class="bl-picked"><img src={p.thumb} alt="" /><IconButton icon="x" size={14} label={`Leave out photo ${i + 1}`} onClick={() => setPictures((all) => all.filter((x) => x !== p))} /></li>)}</ul>}
              <PictureAdder have={pictures.length} busy={reading} onFiles={(f) => void addPictures(f)} />
              <p class="hint">Of the thing, its receipt or its label. Photos stay on this device.</p>
            </fieldset>}
          </div>
        </Disclosure>
        <ErrorNote error={wrong?.at ? null : wrong} />
      </form>
      {leaving && <Dialog title={row ? "Leave without saving?" : "Leave without adding it?"} sub="What you typed here will be lost." width={380} onClose={() => setLeaving(false)}
        footer={<><Button onClick={() => setLeaving(false)}>Keep editing</Button><Button kind="danger" onClick={discard}>Discard</Button></>} />}
    </Dialog>
  );
}

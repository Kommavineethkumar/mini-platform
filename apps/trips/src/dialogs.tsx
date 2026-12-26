// The dialogs about a whole trip: its name and dates, another one like it, its plan as text, a packing list to keep, deleted trips.
import { mini } from "@mini/sdk";
import { sayDaysOf } from "@mini/sdk/days";
import { SEND_TO, sendTextRequest, sendTo } from "@mini/sdk/sendTo";
import { BusyButton, Button, Checkbox, DateField, Dialog, Disclosure, ErrorNote, Field, Segmented, TextArea, textPx } from "@mini/kit";
import { useState } from "preact/hooks";
import { plural, type TripRow } from "./core";
import { addDays, addYears, dayTitle, daysBetween, isDay } from "./days";
import { planText, type TripEvent } from "./plan";
import { enterSaves, useSaving } from "./parts";
import { daysText, readTripLine } from "./readTrip";
import { addToSchedule, seeOnSchedule } from "./schedule";
import { copyText } from "@mini/kit/src/copyText";
import type { TripList, TripOut } from "./worker";

/** What moving the plan along does, before it is done. */
export function movesText(planned: number, due: number, by: number): string {
  const far = `${plural(Math.abs(by), "day")} ${by > 0 ? "later" : "earlier"}`, days = `the ${due === 1 ? "day" : "days"} for ${plural(due, "thing")} to do before`;
  const said = planned ? `${plural(planned, "thing")} on the plan ${planned === 1 ? "goes" : "go"} ${far}${due ? `, and so ${due === 1 ? "does" : "do"} ${days}` : ""}` : `T${days.slice(1)} ${due === 1 ? "goes" : "go"} ${far}`;
  return `${said}. Bookings keep their dates.`;
}
export interface TripValues { /** What has a day and is not booked moves with the first day. */ movePlan?: boolean; name: string; from: string; to: string; when: string; places: string; note: string }

/** `planned`: how many things on the plan or still to book have a day. `due`: how many things to do before it still have one. */
export function TripForm({ trip, today, planned = 0, due = 0, name: start = "", sub, onSave, onClose }: { trip?: TripRow; /** For a new trip: “Lisbon 3 to 7 May” as its name gives the days too, as on the empty page. */ today?: string; planned?: number; due?: number; name?: string; sub?: string; onSave: (v: TripValues) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(trip?.name ?? start);
  const [dated, setDated] = useState<"yes" | "no">(trip && !trip.from ? "no" : "yes");
  const [ownFrom, setFrom] = useState(trip?.from ?? "");
  const [ownTo, setTo] = useState(trip?.to ?? "");
  // Days chosen by hand stand, and what the name said of them has gone to their boxes by then.
  const line = today && !trip && dated === "yes" && !ownFrom && !ownTo ? readTripLine(name, today) : null, read = line?.ok && line.from && line.to ? { ...line, from: line.from, to: line.to } : null;
  const from = read?.from ?? ownFrom, to = read?.to ?? ownTo;
  const take = () => { if (read) { setName(read.name); setFrom(read.from); setTo(read.to); } };
  const [when, setWhen] = useState(trip && !trip.from ? (trip.when === "Dates open" ? "" : trip.when) : "");
  const [places, setPlaces] = useState(trip?.places ?? "");
  const [note, setNote] = useState(trip?.note ?? "");
  /** Until the person says, the plan goes along when the whole trip moves, and stays when only its start does. */
  const [along, setAlong] = useState<boolean | null>(null);
  const by = (planned || due) && trip?.from && dated === "yes" && isDay(from) ? daysBetween(trip.from, from) : 0;
  const movePlan = by !== 0 && (along ?? (isDay(to) && daysBetween(from, to) + 1 === trip?.days));
  const { busy, error, errorId, wrong, save } = useSaving(async () => {
    if (dated === "yes" && !from && name.trim()) throw new Error(line && !line.ok ? line.help : "Give the first day, or pick “Not sure yet”.");
    await onSave({ ...(movePlan ? { movePlan } : {}), name: read?.name ?? name, places, note, ...(dated === "yes" ? { from, to, when: "" } : { from: "", to: "", when }) });
  });
  return (
    <Dialog title={trip ? "Edit trip" : "Add trip"} sub={sub} width={440} typed={[name, dated, ownFrom, ownTo, when, places, note]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>{trip ? "Save changes" : "Add trip"}</BusyButton></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter is about the boxes inside */}
      <div class="tr-form" onKeyDown={enterSaves(save)}>
        <Field label="Name" {...wrong(name)} value={name} onInput={setName} onEnter={save} placeholder={today && !trip ? `Tuscany, or Tuscany ${sayDaysOf(3, 7, "May")}` : "Tuscany"} hint={read && today ? <><b>{read.name}</b>, {daysText(read, today)}</> : undefined} autoFocus />
        <div class="tr-field"><span class="lbl">Dates</span>
          <Segmented kind="choice" label="Dates" value={dated} onChange={(v) => { take(); setDated(v); }} items={[{ value: "yes", label: "Dates are set" }, { value: "no", label: "Not sure yet" }]} />
          {dated === "yes" ? <div class="tr-row">
            <DateField label="First day" {...wrong(from)} invalid={wrong(from).invalid && !!name.trim()} value={from} onInput={(v) => { take(); setFrom(v); if (!to || to < v) setTo(trip?.days && isDay(v) ? addDays(v, trip.days - 1) : v); }} />
            <DateField label="Last day" value={to} min={from || undefined} onInput={(v) => { take(); setTo(v); }} />
          </div> : <Field label="When, roughly" value={when} onInput={setWhen} onEnter={save} placeholder="Some time in May" />}
          {by !== 0 && <Checkbox checked={movePlan} onChange={setAlong} label="Move the plan along" sub={movesText(planned, due, by)} />}
          {trip?.from && !movePlan && <p class="hint">What is on the plan keeps its own dates. What no longer fits is shown under the plan, so nothing is lost.</p>}
        </div>
        <Field label="Places (optional)" value={places} onInput={setPlaces} onEnter={save} placeholder="Florence, Pisa, Lucca" />
        <Disclosure title="More details" defaultOpen={!!trip?.note}><TextArea label="Note" value={note} onInput={setNote} rows={3} placeholder="Who is coming, what to ask the neighbours" /></Disclosure>
        <ErrorNote id={errorId} error={error} />
      </div>
    </Dialog>
  );
}

/** The same day of the first year that has not gone by. */
function nextTime(from: string, today: string): string {
  let n = 0;
  while (n < 200 && addYears(from, n) < today) n++;
  return addYears(from, n);
}

export function DuplicateForm({ trip, today, onSave, onClose }: { trip: TripRow; today: string; onSave: (v: { name: string; from: string }) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(trip.name);
  const [from, setFrom] = useState(trip.from ? nextTime(trip.from, today) : "");
  const { busy, error, errorId, wrong, save } = useSaving(() => onSave({ name, from }));
  return (
    <Dialog title="Duplicate trip" sub="With its plan and its packing list. Nothing is ticked. Of the bookings, only what was still to book comes along." width={420} typed={[name, from]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Duplicating…" onClick={save}>Duplicate</BusyButton></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter is about the boxes inside */}
      <div class="tr-form" onKeyDown={enterSaves(save)}>
        <Field label="Name" {...wrong(name)} value={name} onInput={setName} onEnter={save} autoFocus />
        <div class="tr-field"><DateField label="First day" value={from} onInput={setFrom} width={textPx(170)} />
          <p class="hint">{from ? (trip.days && trip.days > 1 ? `${trip.days} days, like this one. The plan moves along.` : "The plan moves along.") : "Without a first day, everything on the plan waits under Ideas."}</p></div>
        <ErrorNote id={errorId} error={error} />
      </div>
    </Dialog>
  );
}

export function CopyPlan({ data, onCopied, onClose }: { data: TripOut; onCopied: () => void; onClose: () => void }) {
  const [codes, setCodes] = useState(false);
  const [error, setError] = useState("");
  const text = planText(data.trip, data, codes);
  const copy = async () => { if (await copyText(text)) onCopied(); else setError("This window cannot copy. Select the text and copy it yourself."); };
  const send = async () => { const req = sendTextRequest({ text, title: data.trip.name, back: { view: "main", params: { trip: data.trip.id } } }); if (req && await sendTo(mini, req)) onClose(); };
  return (
    <Dialog title="Copy or send the plan" sub="As plain text, for someone who goes along." width={480} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button icon="send" onClick={() => void send()}>{SEND_TO}</Button><Button kind="primary" icon="copy" onClick={() => void copy()}>Copy</Button></>}>
      <div class="tr-form">
        {data.bookings.some((b) => b.code && b.from) && <Checkbox checked={codes} onChange={setCodes} label="Include booking codes" sub="Whoever has a code can often change the booking." />}
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it */}
        <section class="tr-text" tabIndex={0} aria-label="The plan as text">{text}</section>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

export function SaveList({ trip, count, onSave, onClose }: { trip: TripRow; count: number; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState("");
  const { busy, error, errorId, wrong, save } = useSaving(() => onSave(name));
  return (
    <Dialog title="Save as my list" sub={`Keeps these ${count} things to start another trip from.`} width={400} typed={[name]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>Save list</BusyButton></>}>
      <div class="tr-form">
        <Field label="Name of the list" {...wrong(name)} value={name} onInput={setName} onEnter={save} placeholder={trip.days && trip.days < 5 ? "Weekend away" : "Summer holiday"} hint="A list you saved before under the same name is replaced." autoFocus />
        <ErrorNote id={errorId} error={error} />
      </div>
    </Dialog>
  );
}

export function DeletedTrips({ deleted, onRestore, onClose }: { deleted: TripList["deleted"]; onRestore: (id: string) => Promise<void>; onClose: () => void }) {
  return (
    <Dialog title="Deleted trips" sub="Kept for 30 days, then gone for good." width={420} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="tr-sources">{deleted.map((d) => <li key={d.id}><div class="tr-grow tr-gone"><span>{d.name}</span><span class="sr-only"> </span><span class="muted tr-small">{d.when}</span></div><Button size="sm" label={`Bring back ${d.name}`} onClick={() => void onRestore(d.id)}>Bring back</Button></li>)}</ul>
    </Dialog>
  );
}

const howLong = (minutes: number): string => { const h = Math.floor(minutes / 60), m = minutes % 60; return [h ? plural(h, "hour") : "", m ? plural(m, "minute") : ""].filter(Boolean).join(" "); };
/** One plan item or booking, to put in the person's own Schedule. */
export function ToSchedule({ event, onAdded, onClose }: { event: TripEvent; onAdded: (see: ReturnType<typeof seeOnSchedule>) => void; onClose: () => void }) {
  const { busy, error, save } = useSaving(async () => onAdded(seeOnSchedule(await addToSchedule(event), event.date)));
  return (
    <Dialog title="Add to Schedule" width={400} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Adding…" onClick={save}>Add to Schedule</BusyButton></>}>
      <div class="tr-form">
        <div><p class="tr-title">{event.title}</p><p class="muted num">{`${dayTitle(event.date)}, ${event.time}, for ${howLong(event.minutes)}`}</p></div>
        <p class="hint">{`Schedule goes by this computer's time. If the place is in another time zone, change ${event.time} there.`}</p>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

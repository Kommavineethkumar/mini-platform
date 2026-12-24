// Adding and changing a booking, and filling the same form from the text of a confirmation mail.
import { BusyButton, Button, Checkbox, DateField, Dialog, Disclosure, ErrorNote, Field, Icon, Select, TextArea, TimeField } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { BOOKING_TYPES, type BookingType } from "./core";
import { enterSaves, useLeave, useSaving } from "./parts";
import { readBooking, typeOf, type Suggestion } from "./paste";
import { momentsOf, TYPE_NAMES } from "./plan";
import type { TripRow } from "./core";
import type { BookingOut } from "./worker";

const TEXT_FIELDS = ["title", "from", "fromTime", "to", "toTime", "code", "place", "phone", "note"] as const;
export type BookingValues = Record<(typeof TEXT_FIELDS)[number], string> & { type: BookingType; /** On a shared trip: the code and phone number stay with the person. */ onlyMe?: boolean };
const TITLES: Record<BookingType, string> = { flight: "Flight to Pisa", train: "Train to Florence", bus: "Airport bus", car: "Rental car", stay: "Hotel Giotto", ticket: "Uffizi Gallery", other: "Table for two" };
/** What a mail is read for, in the words the person is told in. */
const SOUGHT = [["title", "the title"], ["from", "the day"], ["fromTime", "the time"], ["code", "the booking code"]] as const;

export function BookingForm({ booking, found, trip, onSave, onBack, onClose }: { booking?: BookingOut; found?: Suggestion; trip: TripRow; onSave: (v: BookingValues) => Promise<void>; onBack?: () => void; onClose: () => void }) {
  const given: Partial<BookingOut> | undefined = booking ?? found;
  const [v, setV] = useState<BookingValues>(() => ({ type: given?.type ?? "other", ...(Object.fromEntries(TEXT_FIELDS.map((k) => [k, (given as Partial<BookingValues> | undefined)?.[k] ?? ""])) as Record<(typeof TEXT_FIELDS)[number], string>) }));
  /** Until the person picks a kind, a title like "Hotel Giotto" or "Train to Pisa" picks it. */
  const [chosen, setChosen] = useState(!!given?.type);
  // A code that a teammate shared is not this person's to take away from the others.
  const askWho = !!trip.shared && (!booking?.addedBy || !(booking.code || booking.phone) || !!booking.onlyYou), [onlyMe, setOnlyMe] = useState(!booking || !(booking.code || booking.phone) || !!booking.onlyYou);
  const { busy, error, save } = useSaving(() => onSave({ ...v, ...(askWho ? { onlyMe } : {}) }));
  const first = useRef(v), startMe = useRef(onlyMe), { leave, question } = useLeave(!!found || JSON.stringify(v) !== JSON.stringify(first.current) || onlyMe !== startMe.current, onClose);
  const set = <K extends keyof BookingValues>(k: K) => (value: BookingValues[K]) => setV((all) => ({ ...all, [k]: value }));
  const words = momentsOf(v.type), missed = found ? SOUGHT.filter(([k]) => !found[k]).map(([, say]) => say) : [];
  return (
    <Dialog title={booking ? "Edit booking" : found ? "Check the booking" : "Add booking"} sub={found ? `For ${trip.name}` : undefined} width={480} onClose={leave}
      footer={<>{onBack && <Button kind="ghost" class="tr-foot-start" onClick={onBack}>Back to the text</Button>}<Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>{booking ? "Save changes" : "Add booking"}</BusyButton></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter is about the boxes inside */}
      <div class="tr-form" onKeyDown={enterSaves(save)}>
        {found && <div class="tr-found">
          <Icon name="info" size={16} />
          <div>
            <p>{missed.length === SOUGHT.length ? "Nothing was found in the text. Fill in what you need." : "Filled in from the text. Compare it with your mail before you save."}</p>
            {missed.length > 0 && missed.length < SOUGHT.length && <p>Not found: {missed.join(", ")}.</p>}
            {found.notes.map((n) => <p key={n}>{n}</p>)}
          </div>
        </div>}
        <div class="tr-row tr-row-title">
          <Field label="Title" value={v.title} onInput={(title) => setV((all) => ({ ...all, title, ...(chosen ? {} : { type: typeOf(title) ?? "other" }) }))} placeholder={TITLES[v.type]} onEnter={save} autoFocus />
          <Select label="Kind" value={v.type} onChange={(type) => { setChosen(true); set("type")(type); }} options={BOOKING_TYPES.map((t) => ({ value: t, label: TYPE_NAMES[t] }))} />
        </div>
        <fieldset class="tr-row"><legend class="lbl">{words.start}</legend>
          <DateField ariaLabel={`${words.start}, day`} value={v.from} onInput={(from) => setV((all) => ({ ...all, from, ...(all.to && from > all.to ? { to: "" } : {}) }))} />
          <TimeField ariaLabel={`${words.start}, time`} value={v.fromTime} onInput={set("fromTime")} />
        </fieldset>
        <fieldset class="tr-row"><legend class="lbl">{words.end}</legend>
          <DateField ariaLabel={`${words.end}, day`} value={v.to} min={v.from || undefined} onInput={set("to")} />
          <TimeField ariaLabel={`${words.end}, time`} value={v.toTime} onInput={set("toTime")} />
          <p class="hint">Leave the day empty when it is the same. Times are local to each place.</p>
        </fieldset>
        <Field label="Booking code" value={v.code} onInput={set("code")} onEnter={save} placeholder="HX7K2P" />
        {askWho && <Checkbox checked={onlyMe} onChange={setOnlyMe} label="Keep the code and phone number to myself" />}
        <Disclosure title="More details" defaultOpen={!!(v.place || v.phone || v.note)}>
          <div class="tr-form">
            <Field label="Address or place" value={v.place} onInput={set("place")} onEnter={save} placeholder="Via Roma 12, Florence" />
            <Field label="Phone" type="tel" value={v.phone} onInput={set("phone")} onEnter={save} />
            <TextArea label="Note" value={v.note} onInput={set("note")} rows={3} placeholder="Seat 14A, breakfast is included" />
          </div>
        </Disclosure>
        {!trip.from && !v.from && <p class="hint">A booking with a day also shows on the plan.</p>}
        <ErrorNote error={error} />
      </div>
      {question}
    </Dialog>
  );
}

/** The text of a confirmation, then the form with what was found in it. Text from another app comes with the trips it can go to. */
export function PasteBooking({ trip: first, trips, text: given = "", onSave, onClose }: { trip: TripRow; trips?: readonly TripRow[]; text?: string; onSave: (v: BookingValues, trip: TripRow) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState(given);
  const [trip, setTrip] = useState(first);
  const [found, setFound] = useState<Suggestion | null>(null);
  if (found) return <BookingForm found={found} trip={trip} onSave={(v) => onSave(v, trip)} onBack={() => setFound(null)} onClose={onClose} />;
  return (
    <Dialog title={trips ? "Add to a trip" : "Paste a booking"} width={480} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!text.trim()} onClick={() => setFound(readBooking(text, trip))}>Read the text</Button></>}>
      <div class="tr-form">
        {trips && <Select label="Trip" value={trip.id} onChange={(id) => setTrip(trips.find((t) => t.id === id) ?? trip)} options={trips.map((t) => ({ value: t.id, label: t.dates ? `${t.name}, ${t.dates}` : t.name }))} />}
        <TextArea label="Text of the confirmation mail" value={text} onInput={setText} rows={10} placeholder="Your booking at Hotel Giotto is confirmed…"
          hint="Trips looks for the title, dates, times and code, and you check them before anything is saved. The text stays on this device and is not kept." />
      </div>
    </Dialog>
  );
}

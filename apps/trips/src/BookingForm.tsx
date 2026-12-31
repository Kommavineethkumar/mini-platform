// Adding and changing a booking, and filling the same form from the text of a confirmation mail.
import { BusyButton, Button, Checkbox, Chip, ChipGroup, DateField, Dialog, Disclosure, ErrorNote, Field, Icon, NumberField, Select, TextArea, TimeField, textPx } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { WhoField } from "./ForEveryone";
import { BOOKING_TYPES, type BookingType, endsOn } from "./core";
import { addDays } from "./days";
import { enterSaves, useOpened, useSaving } from "./parts";
import { readBooking, typeOf, type Suggestion } from "./paste";
import { momentsOf, TYPE_NAMES } from "./plan";
import type { TripRow } from "./core";
import { SEATS_MAX } from "./seats";
import type { Someone } from "./people";
import { newsText } from "./PagePart";
import type { PageOut } from "./pageStore";
import type { BookingOut } from "./worker";

const TEXT_FIELDS = ["title", "from", "fromTime", "to", "toTime", "code", "place", "phone", "note"] as const;
export type BookingValues = Record<(typeof TEXT_FIELDS)[number], string> & { type: BookingType; /** On a shared trip: the code and phone number stay with the person. */ onlyMe?: boolean; /** Who booked it, by their id; "" for nobody yet. */ bookedBy?: string; /** The same for who will, while nobody did. */ willBook?: string; instead?: boolean; /** Whom it is for, by their ids; none for everyone. */ for?: string[]; /** Seats for others in a car. */ freeSeats?: number };
const TITLES: Record<BookingType, string> = { flight: "Flight to Pisa", train: "Train to Florence", bus: "Airport bus", car: "Rental car", stay: "Hotel Giotto", ticket: "Uffizi Gallery", other: "Table for two" };
/** The boxes of the form for what is known of a booking. */
export const valuesOf = (b: object | undefined): Omit<BookingValues, "type"> => Object.fromEntries(TEXT_FIELDS.map((k) => [k, (b as Partial<BookingValues> | undefined)?.[k] ?? ""])) as Record<(typeof TEXT_FIELDS)[number], string>;
/** What a mail is read for, in the words the person is told in. */
const SOUGHT = [["title", "the title"], ["from", "the day"], ["fromTime", "the time"], ["code", "the booking code"]] as const;

/** Everyone who goes, or only some of them. */
function ForField({ people, value, onChange }: { people: readonly Someone[]; value: readonly string[]; onChange: (ids: string[]) => void }) {
  const flip = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <fieldset class="tr-for"><legend class="lbl">Who it is for</legend>
      <ChipGroup label="Who it is for">
        <Chip pressed={!value.length} onClick={() => onChange([])}>Everyone</Chip>
        {people.map((p) => <Chip key={p.id} pressed={value.includes(p.id)} onClick={() => flip(p.id)}>{p.you ? "You" : p.name}</Chip>)}
      </ChipGroup>
      {value.length > 0 && <p class="hint">Nobody else is reminded of it, or sees it as what comes next.</p>}
    </fieldset>
  );
}

export function BookingForm({ booking, found, start, trip, people = [], claim = false, mine = false, news, page = false, fill, notes, head, foot, saveLabel, onSave, onBack, onClose }: { booking?: BookingOut; found?: Suggestion; /** What a new one begins with, like the nights that have no bed yet. */ start?: Partial<BookingValues>; trip: TripRow; /** Who can have booked it, on a shared trip. */ people?: readonly Someone[]; /** The person says that they booked it now. */ claim?: boolean; /** Their own way there or home, so it is for them alone to begin with. */ mine?: boolean; /** What changed on its page: a new time is filled in, for the person to check. */ news?: PageOut["news"]; /** What was found stands on a page and not in a mail. */ page?: boolean; /** What another source says about it, filled in over what is kept, with `notes` to say so. */ fill?: Partial<BookingValues>; notes?: readonly string[]; /** Over the boxes, like which trip it goes to, and under them. */ head?: ComponentChildren; foot?: ComponentChildren; saveLabel?: string; onSave: (v: BookingValues) => Promise<void>; onBack?: () => void; onClose: () => void }) {
  const given: Partial<BookingOut> | undefined = booking && news ? { ...booking, ...(news.fromTime ? { fromTime: news.fromTime } : {}), ...(news.toTime ? { toTime: news.toTime } : {}) } : booking && fill ? { ...booking, ...fill } : (booking ?? found ?? start), other: BookingType = mine ? "flight" : "other";
  const [v, setV] = useState<BookingValues>(() => ({ type: given?.type ?? other, ...valuesOf(given) }));
  /** Until the person picks a kind, a title like "Hotel Giotto" or "Train to Pisa" picks it. */
  const [chosen, setChosen] = useState(!!given?.type);
  const still = !!booking?.open && !claim, had = !!(booking?.code || booking?.phone), hides = !!booking?.onlyYou;
  // One typed beside another that everyone sees already is asked about alone. What a teammate shared is not this person's to take away.
  const beside = !had || hides ? undefined : !booking?.code && v.code.trim() ? "code" : !booking?.phone && v.phone.trim() ? "phone number" : undefined;
  // A phone number of what nobody booked yet is there for whoever will.
  const askWho = !!trip.shared && (!!beside || ((!booking?.addedBy || !had || hides) && (!still || !!v.phone.trim()))), usual = still ? hides : !had || hides || !!beside, [said, setSaid] = useState<boolean>(), onlyMe = said ?? usual;
  const me = people.find((p) => p.you)?.id ?? "", was = booking && (still ? (booking.taker ?? "") : booking.open ? "" : (booking.who ?? me)), [by, setBy] = useState(claim ? me : (was ?? me));
  const kept = booking?.for ?? [], [its, setIts] = useState<string[]>(mine ? [me] : kept);
  // Seats count from those who ride already, so nobody has to do the sum again when that changes.
  const [free, setFree] = useState<number | null>(booking?.freeSeats ?? 0), drives = v.type === "car" && !still && its.length > 0, seats = drives ? (free ?? 0) : 0;
  const { busy, error, errorId, wrong, save } = useSaving(() => onSave({ ...v, ...(askWho ? { onlyMe } : {}), ...(!people.length ? (claim ? { bookedBy: "me" } : {}) : by === was ? {} : still ? { willBook: by, instead: true } : { bookedBy: by }), ...(its.join() !== kept.join() ? { for: its } : {}), ...(drives && (seats !== (booking?.freeSeats ?? 0) || (booking?.freeSeats !== undefined && its.join() !== kept.join())) ? { freeSeats: seats } : {}) }));
  // What was read out of a mail is lost with the form, so it counts as typed from the start.
  const opened = useOpened(), filled = !!news?.fromTime || !!news?.toTime || !!fill;
  const codeRow = useRef<HTMLDivElement>(null);
  useEffect(() => { if (claim) codeRow.current?.querySelector("input")?.focus(); }, []);
  const set = <K extends keyof BookingValues>(k: K) => (value: BookingValues[K]) => setV((all) => ({ ...all, [k]: value }));
  const words = momentsOf(v.type), missed = found ? SOUGHT.filter(([k]) => !found[k]).map(([, say]) => say) : [];
  return (
    <Dialog title={claim ? "Mark as booked" : still ? "Edit what to book" : booking ? "Edit booking" : found ? "Check the booking" : "Add booking"} sub={fill ? booking?.title : found && !page ? `For ${trip.name}` : undefined} width={480} typed={[v, onlyMe !== usual, by, its, free, (!!found || filled) && !page && !fill && opened]} onClose={onClose}
      footer={<>{onBack && <Button kind="ghost" class="tr-foot-start" onClick={onBack}>Back to the text</Button>}<Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>{saveLabel ? saveLabel : claim ? "Mark as booked" : booking ? "Save changes" : "Add booking"}</BusyButton></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter is about the boxes inside */}
      <div class="tr-form" onKeyDown={enterSaves(save)}>
        {head}
        {notes && notes.length > 0 && <div class="tr-found"><Icon name="info" size={16} /><div>{notes.map((n) => <p key={n}>{n}</p>)}</div></div>}
        {found && <div class="tr-found">
          <Icon name="info" size={16} />
          <div>
            <p>{missed.length === SOUGHT.length ? `Nothing was found ${page ? "on the page" : "in the text"}. Fill in what you need.` : page ? "Filled in from the page. Check it before you save." : "Filled in from the text. Compare it with your mail before you save."}</p>
            {missed.length > 0 && missed.length < SOUGHT.length && <p>Not found: {missed.join(", ")}.</p>}
            {found.notes.map((n) => <p key={n}>{n}</p>)}
          </div>
        </div>}
        {news && <div class="tr-found">
          <Icon name="info" size={16} />
          <div>
            <p>{`${newsText(news)}.`}</p>
            <p>{filled ? "The new time is filled in. Check it before you save." : "Change what is different, then save."}</p>
          </div>
        </div>}
        <div class="tr-row tr-row-title">
          <Field label="Title" {...wrong(v.title)} value={v.title} onInput={(title) => setV((all) => ({ ...all, title, ...(chosen ? {} : { type: typeOf(title) ?? other }) }))} placeholder={TITLES[v.type]} onEnter={save} autoFocus={!claim} />
          <Select label="Kind" value={v.type} onChange={(type) => { setChosen(true); set("type")(type); }} options={BOOKING_TYPES.map((t) => ({ value: t, label: TYPE_NAMES[t] }))} />
        </div>
        <fieldset class="tr-row"><legend class="lbl">{words.start}</legend>
          <DateField ariaLabel={`${words.start}, day`} value={v.from} onInput={(from) => setV((all) => ({ ...all, from, ...(all.to && from > all.to && !endsOn({ type: all.type, from }, all.to) ? { to: "" } : {}) }))} />
          <TimeField ariaLabel={`${words.start}, time`} value={v.fromTime} onInput={set("fromTime")} />
        </fieldset>
        <fieldset class="tr-row"><legend class="lbl">{words.end}</legend>
          <DateField ariaLabel={`${words.end}, day`} value={v.to} min={v.from ? (v.type === "flight" ? addDays(v.from, -1) : v.from) : undefined} onInput={set("to")} />
          <TimeField ariaLabel={`${words.end}, time`} value={v.toTime} onInput={set("toTime")} />
          <p class="hint">Leave the day empty when it is the same. Times are local to each place.</p>
        </fieldset>
        <div ref={codeRow} class="tr-row">
          {!still && <Field label="Booking code" value={v.code} onInput={set("code")} onEnter={save} placeholder="HX7K2P" />}
          {people.length > 0 && <WhoField label={still ? "Who books it" : "Booked by"} people={people} value={by} onChange={setBy} />}
        </div>
        {people.length > 1 && <ForField people={people} value={its} onChange={setIts} />}
        {drives && <NumberField label="Free seats" value={free} onInput={setFree} min={0} max={SEATS_MAX} steppers width={textPx(110)} hint="Others on the trip can take one." />}
        {askWho && <Checkbox checked={onlyMe} onChange={setSaid} label={`Keep the ${beside ?? (still ? "phone number" : "code and phone number")} to myself`} />}
        {foot}
        <Disclosure title={page && (v.place || v.phone) ? "More details from the page" : "More details"} defaultOpen={page ? !!v.note : !!(v.place || v.phone || v.note)}>
          <div class="tr-form">
            <Field label="Address or place" value={v.place} onInput={set("place")} onEnter={save} placeholder="Via Roma 12, Florence" />
            <Field label="Phone" type="tel" value={v.phone} onInput={set("phone")} onEnter={save} />
            <TextArea label="Note" value={v.note} onInput={set("note")} rows={3} placeholder="Seat 14A, breakfast is included" />
          </div>
        </Disclosure>
        {!trip.from && !v.from && <p class="hint">A booking with a day also shows on the plan.</p>}
        <ErrorNote id={errorId} error={error} />
      </div>
    </Dialog>
  );
}

/** The text of a confirmation, then the form with what was found in it. Text from another app comes with the trips it can go to. */
export function PasteBooking({ trip: first, trips, people, text: given = "", onSave, onClose }: { trip: TripRow; trips?: readonly TripRow[]; people?: readonly Someone[]; text?: string; onSave: (v: BookingValues, trip: TripRow) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState(given);
  const [trip, setTrip] = useState(first);
  const [found, setFound] = useState<Suggestion | null>(null);
  // Back from the form, the dialog opens again with the text in it: that text still counts as typed.
  const opened = useOpened(!found);
  if (found) return <BookingForm found={found} trip={trip} people={people} onSave={(v) => onSave(v, trip)} onBack={() => setFound(null)} onClose={onClose} />;
  return (
    <Dialog title={trips ? "Add to a trip" : "Paste a booking"} width={480} typed={opened ? [text, trip.id] : [given, first.id]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!text.trim()} onClick={() => setFound(readBooking(text, trip))}>Read the text</Button></>}>
      <div class="tr-form">
        {trips && <Select label="Trip" value={trip.id} onChange={(id) => setTrip(trips.find((t) => t.id === id) ?? trip)} options={trips.map((t) => ({ value: t.id, label: t.dates ? `${t.name}, ${t.dates}` : t.name }))} />}
        <TextArea label="Text of the confirmation mail" value={text} onInput={setText} rows={10} placeholder="Your booking at Hotel Giotto is confirmed…"
          hint="Trips looks for the title, dates, times and code, and you check them before anything is saved. The text stays on this device and is not kept." />
      </div>
    </Dialog>
  );
}

// A booking from the page the person was on in the Browser: one form to check it in, with the trip it goes to and whether Mini should go
// on looking at that page. Several, like a flight with a change, are one list with a tick each. Nothing is kept before the press.
import { BusyButton, Button, Checkbox, Dialog, ErrorNote, Field, Icon, Select } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { BookingForm, valuesOf, type BookingValues } from "./BookingForm";
import type { Booking, TripRow } from "./core";
import { editedIn } from "./edits";
import { newTrip, readForTrips, thereAlready, type Find, type FromPage, type There } from "./fromPage";
import { holdsCode, siteOf } from "./pages";
import { dots, TypeIcon, useSaving } from "./parts";
import { TYPE_NAMES, whenText } from "./plan";
import type { BookingOut } from "./worker";

/** What is to be kept. `item`: a booking that is there already and takes the page's day and time. */
export interface Keep { trip: { id: string } | { name: string; from?: string; to?: string }; items: { key: number; values: Partial<BookingValues>; item?: string }[]; /** The page they were read on: the way back to it. */ link?: string; /** The page to go on looking at, for the first of them. */ watch?: string }
interface Asked {
  page: unknown; today: string; trips: readonly TripRow[];
  /** The bookings of a trip, to see what is there already, and whether pages can be watched. */
  read: (trip: string) => Promise<readonly BookingOut[]>; canWatch: () => Promise<boolean>;
  onSave: (k: Keep) => Promise<void>; onOpen: (trip: string, booking: string) => void; onClose: () => void;
}
const NEW = "new";
/** Trips whose bookings are looked at: more than anyone has under way. */
const TRIPS_READ = 60;

const typed = (f: Find): BookingValues => ({ ...valuesOf({ ...f, title: f.title ?? "" }), type: f.type ?? "other" });
const looks = (v: BookingValues): Pick<Booking, "type" | "title" | "from" | "fromTime" | "to" | "toTime"> & { id: string } => ({ id: "", type: v.type, title: v.title, ...(v.from ? { from: v.from } : {}), ...(v.fromTime ? { fromTime: v.fromTime } : {}), ...(v.to ? { to: v.to } : {}), ...(v.toTime ? { toTime: v.toTime } : {}) });
/** Only what the page says about when it is. The title, the code and the note stay the person's. */
const timesOf = (v: BookingValues): Partial<BookingValues> => ({ ...(v.from ? { from: v.from } : {}), ...(v.fromTime ? { fromTime: v.fromTime } : {}), ...(v.to ? { to: v.to } : {}), ...(v.toTime ? { toTime: v.toTime } : {}) });

export function PageBooking(asked: Asked) {
  const [ready, setReady] = useState<{ page: FromPage; trip?: TripRow; known: ReadonlyMap<string, readonly BookingOut[]>; can: boolean } | null>(null);
  useEffect(() => {
    let on = true;
    void (async () => {
      const read = readForTrips(asked.page, asked.trips);
      if (!read) { asked.onClose(); return; }
      const some = asked.trips.slice(0, TRIPS_READ), [can, ...lists] = await Promise.all([asked.canWatch().catch(() => false), ...some.map((t) => asked.read(t.id).catch((): readonly BookingOut[] => []))]);
      if (on) setReady({ ...read, can, known: new Map(some.map((t, i) => [t.id, lists[i] ?? []])) });
    })();
    return () => { on = false; };
  }, []);
  return ready ? <Check {...asked} {...ready} /> : null;
}

/** Which of the trips has a booking already, the one in `first` before others. */
function find(f: Find, known: ReadonlyMap<string, readonly BookingOut[]>, first?: string): { trip: string; there: There } | null {
  let moved: { trip: string; there: There } | null = null;
  for (const id of [...(first && known.has(first) ? [first] : []), ...known.keys()]) {
    const there = thereAlready(f, known.get(id) ?? []);
    if (there?.how === "same") return { trip: id, there };
    if (there) moved ??= { trip: id, there };
  }
  return moved;
}

function Check({ page, trip: likely, known, can, trips, today, onSave, onOpen, onClose }: Asked & { page: FromPage; trip?: TripRow; known: ReadonlyMap<string, readonly BookingOut[]>; can: boolean }) {
  const { finds } = page, only = finds.length === 1 ? finds[0] : undefined, idea = useMemo(() => newTrip(finds), []);
  const guess = useMemo(() => finds.map((f) => find(f, known)).find(Boolean)?.trip ?? likely?.id ?? NEW, []);
  const [target, setTarget] = useState(guess), [name, setName] = useState(idea.name), [watch, setWatch] = useState(false), [again, setAgain] = useState(false);
  const trip = trips.find((t) => t.id === target), nameOf = (id: string): string => trips.find((t) => t.id === id)?.name ?? "another trip";
  const site = page.url ? siteOf(page.url) : "";
  /** The days of a new trip follow what goes into it. */
  const to = (items: readonly Partial<BookingValues>[]): Keep["trip"] => {
    if (trip) return { id: trip.id };
    const days = items.flatMap((v) => [v.from, v.to].filter((d): d is string => !!d)).sort(), [from] = days, last = days[days.length - 1];
    return { name: name.trim(), ...(from ? { from } : {}), ...(last && from && last > from ? { to: last } : {}) };
  };
  const pick = <>
    <Select label="Trip" value={target} onChange={setTarget} options={[...trips.map((t) => ({ value: t.id, label: t.dates ? `${t.name}, ${t.dates}` : t.name })), { value: NEW, label: "New trip" }]} />
    {!trip && <Field label="Name of the new trip" value={name} onInput={setName} />}
  </>;
  const code = finds.find((f) => f.code && page.url && holdsCode(page.url, { code: f.code })), ahead = finds.some((f) => f.from && (f.to ?? f.from) >= today);
  const look: ComponentChildren = page.url && can && ahead && <div class="tr-page-watch">
    <Checkbox checked={watch} onChange={setWatch} label={`Watch this page on ${site}`} sub="Trips tells you when a time, gate or status on it changes, and looks more often as the day comes near. A page behind a sign-in cannot be watched." />
    {watch && code && <p class="tr-page-code"><Icon name="warn" size={16} /><span>This address has your booking code in it. A page without the code is safer.</span></p>}
  </div>;
  const watched = page.url ? { link: page.url, ...(watch ? { watch: page.url } : {}) } : {};

  if (only) {
    const was = find(only, known, target), off = only.off ? "The page says that this booking is cancelled." : "";
    if (was?.there.how === "same" && !again) return (
      <Dialog title="It is in a trip already" sub={nameOf(was.trip)} width={420} onClose={onClose}
        footer={<><Button kind="ghost" class="tr-foot-start" onClick={() => setAgain(true)}>Add it again</Button><Button onClick={onClose}>Close</Button><Button kind="primary" onClick={() => onOpen(was.trip, was.there.booking.id)}>Open the booking</Button></>}>
        <div class="tr-form">
          <p class="tr-there"><TypeIcon type={was.there.booking.type} /><span><strong>{was.there.booking.title}</strong><span class="muted">{whenText(was.there.booking)}</span></span></p>
          {off && <p>{`${off} Check it, and delete it from the trip if that is right.`}</p>}
        </div>
      </Dialog>
    );
    const home = was?.there.how === "moved" && !again ? trips.find((t) => t.id === was.trip) : undefined, old = home && known.get(home.id)?.find((b) => b.id === was?.there.booking.id);
    if (home && old) return <BookingForm trip={home} booking={old} fill={timesOf(typed(only))} notes={[`It is in ${home.name} already, for ${whenText(was?.there.booking ?? { id: "", type: "other", title: "" })}. The page says otherwise, and that is filled in.`, off, ...only.notes].filter(Boolean)}
      foot={look} onSave={(v) => onSave({ trip: { id: home.id }, items: [{ key: 0, values: editedIn({ ...valuesOf(old), type: old.type }, v), item: old.id }], ...watched })} onClose={onClose} />;
    return <BookingForm trip={trip ?? NOWHERE} page found={{ ...only, notes: [off, ...only.notes].filter(Boolean) }} head={pick} foot={look}
      onSave={(v) => { if (!trip && !name.trim()) throw new Error("Give the new trip a name."); return onSave({ trip: to([v]), items: [{ key: 0, values: v }], ...watched }); }} onClose={onClose} />;
  }
  return <Several {...{ finds, known, trip, target, nameOf, pick, look, onOpen, onClose }} onSave={(items) => { if (!trip && !name.trim()) throw new Error("Give the new trip a name."); return onSave({ trip: to(items.map((i) => i.values)), items, ...watched }); }} />;
}
/** Stands for a trip that is only made with the press. */
const NOWHERE: TripRow = { id: "", name: "", status: "open", when: "" };

interface Row { key: number; find: Find; values: BookingValues; /** Undefined: as it is found out below. */ on?: boolean }
function Several({ finds, known, trip, target, nameOf, pick, look, onSave, onOpen, onClose }: { finds: readonly Find[]; known: ReadonlyMap<string, readonly BookingOut[]>; trip?: TripRow; target: string; nameOf: (trip: string) => string; pick: ComponentChildren; look: ComponentChildren; onSave: (items: Keep["items"]) => Promise<void>; onOpen: Asked["onOpen"]; onClose: () => void }) {
  const [rows, setRows] = useState<Row[]>(() => finds.map((f, key) => ({ key, find: f, values: { ...typed(f), title: f.title ?? TYPE_NAMES[f.type ?? "other"] } }))), [edits, setEdits] = useState<number | null>(null);
  const list = useRef<HTMLUListElement>(null), back = useRef<number | null>(null);
  const edit = (key: number, change: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...change } : r)));
  // Back from its form, the keyboard is on the row's own button.
  useEffect(() => { if (edits === null && back.current !== null) { list.current?.querySelector<HTMLElement>(`[data-key="${back.current}"] button`)?.focus(); back.current = null; } }, [edits]);
  const seen = rows.map((r) => {
    const was = find({ ...r.find, ...looks(r.values), code: r.values.code }, known, target), moved = was?.there.how === "moved" && was.trip === target ? was.there.booking : undefined;
    const on = r.on ?? !((was && !moved) || r.find.off);
    return { ...r, was, moved, on };
  });
  const chosen = seen.filter((r) => r.on), { busy, error, errorId, save } = useSaving(() => onSave(chosen.map((r) => ({ key: r.key, values: r.moved ? timesOf(r.values) : r.values, ...(r.moved ? { item: r.moved.id } : {}) }))));
  // All of them are in Trips: there is nothing to add, and the first one can be opened.
  const all = seen.every((r) => r.was?.there.how === "same") && !chosen.length ? seen[0]?.was : null;
  const open = rows.find((r) => r.key === edits);
  if (open) return <BookingForm trip={trip ?? NOWHERE} page found={{ ...Object.fromEntries(Object.entries(open.values).filter(([, v]) => v !== "")), notes: open.find.notes }} saveLabel="Done" onSave={async (values) => { edit(open.key, { values }); back.current = open.key; setEdits(null); }} onClose={() => { back.current = open.key; setEdits(null); }} />;
  return (
    <Dialog title={`${finds.length} bookings on this page`} sub={all ? "They are in Trips already. Tick one to add it again." : "Tick what goes into the trip."} width={520} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button>{all ? <Button kind="primary" onClick={() => onOpen(all.trip, all.there.booking.id)}>Open the first one</Button> : <BusyButton kind="primary" busy={busy} busyLabel="Saving…" disabled={!chosen.length} onClick={save}>{chosen.length ? `Add ${chosen.length} ${chosen.length === 1 ? "booking" : "bookings"}` : "Add"}</BusyButton>}</>}>
      <div class="tr-form">
        {pick}
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul ref={list} role="list" class="tr-finds" aria-label="Bookings on this page">
          {seen.map((r) => <li key={r.key} data-key={r.key}>
            <Checkbox checked={r.on} onChange={(on) => edit(r.key, { on })} label={r.values.title} sub={<>
              <span class="tr-find-when">{dots(TYPE_NAMES[r.values.type], whenText(looks(r.values)), r.values.code && `code ${r.values.code}`)}</span>
              {r.was && <span class="tr-find-note"><strong>{r.moved ? `In ${nameOf(r.was.trip)} already, for ${whenText(r.moved)}. Saving puts the page’s time there.` : `Already in ${nameOf(r.was.trip)}${r.was.there.how === "moved" ? `, for ${whenText(r.was.there.booking)}` : ""}.`}</strong></span>}
              {r.find.off && <span class="tr-find-note"><strong>The page says that it is cancelled.</strong></span>}
              {r.find.notes.map((n) => <span key={n} class="tr-find-note">{n}</span>)}
            </>} />
            <Button size="sm" kind="ghost" haspopup="dialog" label={`Change ${r.values.title}`} onClick={() => setEdits(r.key)}>Change…</Button>
          </li>)}
        </ul>
        {look}
        <ErrorNote id={errorId} error={error} />
      </div>
    </Dialog>
  );
}

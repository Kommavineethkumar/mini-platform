// The bookings, with what is needed at a counter: the code large, and one press to copy it, the address or the phone number.
import { Avatar, Button, Disclosure, EmptyPanel, Icon, IconButton, MenuItem, Pill, Popover, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { BookingForm, PasteBooking } from "./BookingForm";
import { CopyButton, dots, TypeIcon } from "./parts";
import type { TripCosts } from "./costs";
import { ToSchedule } from "./dialogs";
import { bookingEvent, TYPE_NAMES, type TripEvent } from "./plan";
import type { Someone } from "./people";
import { useSchedule } from "./schedule";
import { attempt, trips, under, type Desk } from "./shared";
import type { Made } from "./teamRooms";
import type { BookingOut, TripOut } from "./worker";

const MENU = 190;

function BookingCard({ b, people = [], desk, onBooked, onMenu }: { b: BookingOut; /** On a shared trip. */ people?: readonly Someone[]; desk: Desk; /** For one that nobody booked yet. */ onBooked?: () => void; /** Left out where the bookings can only be read. */ onMenu?: (e: MouseEvent) => void }) {
  const line = (text: string | undefined, what: string) => text && <div class="tr-copy"><span class="tr-pick">{text}</span><CopyButton text={text} what={`the ${what} of ${b.title}`} onFail={desk.fail} /></div>;
  const by = people.find((p) => p.id === b.who), hasCode = !!by && !by.you && b.codeWith === by.name;
  return (
    <li class="tr-booking" data-id={b.id} data-flip-key={b.id} tabIndex={-1} aria-label={b.title}>
      <header>
        <span class="tr-tile"><TypeIcon type={b.type} size={18} /></span>
        <div class="tr-grow"><h2 class="tr-title">{b.title}</h2><p class="muted num">{dots(TYPE_NAMES[b.type], b.when)}</p></div>
        {onMenu && <IconButton icon="more" label={`More for ${b.title}`} haspopup="menu" onClick={onMenu} />}
      </header>
      {b.code && <div class="tr-copy"><span class="tr-code tr-pick">{b.code}</span><CopyButton text={b.code} what={`the code of ${b.title}`} onFail={desk.fail} /></div>}
      {line(b.place, "address")}{line(b.phone, "phone number")}
      {b.open && <div class="tr-copy"><span class="tr-grow"><Pill kind="warn">Not booked yet</Pill></span>{onBooked && <Button size="sm" haspopup="dialog" label={`I booked it: ${b.title}`} onClick={onBooked}>I booked it</Button>}</div>}
      {by && <p class="tr-who"><Avatar name={by.name} size={20} /><span>{`${by.you ? "You" : by.name} booked it${hasCode ? " and has the code" : ""}`}</span></p>}
      {(b.onlyYou || (b.codeWith && !hasCode)) && <p class="muted tr-small tr-shared"><Icon name="lock" size={13} /><span>{b.onlyYou ? "Only you see the code and phone number" : `${b.codeWith} has the code`}</span></p>}
      {b.note && <p class="tr-note">{b.note}</p>}
    </li>
  );
}

export function BookingsTab({ data, desk, costs, show, onShown }: { data: TripOut; desk: Desk; /** Where its costs are kept, while Shared costs is here. */ costs?: TripCosts | null; /** The booking to bring into sight. */ show: string | null; onShown: () => void }) {
  const { trip, bookings } = data, { fixed } = desk;
  const [open, setOpen] = useState<{ kind: "add" | "paste" } | { kind: "edit"; booking: BookingOut; made?: Made; claim?: boolean } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; booking: BookingOut } | null>(null);
  const plans = useSchedule(), [event, setEvent] = useState<TripEvent | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box);
  const over = trip.status === "now" ? bookings.filter((b) => b.over) : [], rest = bookings.filter((b) => !over.includes(b));
  useListMotion(box, [...over, ...rest].map((b) => b.id), { view: bookings.length ? "" : "none" });
  const [past, setPast] = useState(false);

  useEffect(() => {
    if (!show) return;
    if (over.some((b) => b.id === show)) setPast(true);
    const id = requestAnimationFrame(() => {
      const card = box.current?.querySelector<HTMLElement>(`li[data-id="${CSS.escape(show)}"]`);
      card?.scrollIntoView?.({ block: "center" });
      card?.focus({ preventScroll: true });
      onShown();
    });
    return () => cancelAnimationFrame(id);
  }, [show]);

  const edit = (booking: BookingOut, claim = false) => setOpen({ kind: "edit", booking, made: trips.reading(trip.id, `b.${booking.id}`), claim });
  const save = (id?: string, made?: Made) => async (v: Parameters<Parameters<typeof BookingForm>[0]["onSave"]>[0]) => {
    const r = await (id ? trips.call("trips.booking.update.v1", { trip: trip.id, item: id, ...v }, made) : trips.call("trips.booking.add.v1", { trip: trip.id, ...v }));
    setOpen(null);
    await desk.reload();
    desk.tell(`${id ? "Saved" : "Added"}: ${r.booking.title}`, r.undo, r.booking.when);
  };
  const remove = (b: BookingOut) => attempt(desk, async () => {
    const r = await trips.call("trips.remove.v1", { trip: trip.id, items: [b.id] });
    await desk.reload();
    desk.tell(`Deleted: ${b.title}`, r.undo);
  });
  const timed = plans && menu && !menu.booking.over ? bookingEvent(menu.booking) : null;
  // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
  const cards = (some: readonly BookingOut[]) => <ul role="list" class="tr-bookings">{some.map((b) => <BookingCard key={b.id} b={b} people={data.people} desk={desk} onBooked={fixed ? undefined : () => edit(b, true)} onMenu={fixed ? undefined : (e) => setMenu({ ...under(e, MENU), booking: b })} />)}</ul>;
  // The menu and the forms stand outside the box: it settles as a whole, and a form that is fading out must not go with it.
  return <>
    <div ref={box} class="tr-parts">
      {bookings.length === 0 && fixed ? <EmptyPanel level={2} icon="bookmark" title="No bookings yet" body="Whoever plans this trip can add them." /> : bookings.length === 0 ? (
        <EmptyPanel level={2} icon="bookmark" title="What you need at the counter" body="Keep the code, the times and the address of each booking here. They show on the plan too."
          action={{ label: "Add booking", onClick: () => setOpen({ kind: "add" }), haspopup: "dialog" }} secondary={{ label: "Paste a booking", onClick: () => setOpen({ kind: "paste" }), haspopup: "dialog" }} />
      ) : <>
        <div class="tr-bar tr-bookings-bar">
          <p class="muted tr-grow">Times are local to each place.</p>
          {!fixed && <><Button haspopup="dialog" onClick={() => setOpen({ kind: "paste" })}>Paste a booking</Button>
          <Button kind="primary" icon="plus" haspopup="dialog" onClick={() => setOpen({ kind: "add" })}>Add booking</Button></>}
        </div>
        {over.length > 0 && <Disclosure title={`Already past (${over.length})`} open={past} onToggle={setPast}>{cards(over)}</Disclosure>}
        {cards(rest)}
      </>}
    </div>
    {menu && <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${menu.booking.title}`} onClose={() => setMenu(null)}>
      <MenuItem icon="edit" onClick={() => { setMenu(null); edit(menu.booking); }}>Edit…</MenuItem>
      {timed && <MenuItem icon="cal" onClick={() => { setMenu(null); setEvent(timed); }}>Add to Schedule…</MenuItem>}
      {costs && !menu.booking.open && <MenuItem icon="users" onClick={() => { setMenu(null); costs.add(menu.booking); }}>Add its cost…</MenuItem>}
      <MenuItem icon="trash" danger onClick={() => { setMenu(null); void remove(menu.booking); }}>Delete</MenuItem>
    </Popover>}
    {event && <ToSchedule event={event} onClose={() => setEvent(null)} onAdded={() => { setEvent(null); desk.tell(`Added to Schedule: ${event.title}`); }} />}
    {open?.kind === "add" && <BookingForm trip={trip} people={data.people} onSave={save()} onClose={() => setOpen(null)} />}
    {open?.kind === "paste" && <PasteBooking trip={trip} people={data.people} onSave={save()} onClose={() => setOpen(null)} />}
    {open?.kind === "edit" && <BookingForm trip={trip} people={data.people} booking={open.booking} claim={open.claim} onSave={save(open.booking.id, open.made)} onClose={() => setOpen(null)} />}
  </>;
}

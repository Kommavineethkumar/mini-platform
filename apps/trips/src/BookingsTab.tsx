// The bookings, with what is needed at a counter: the code large, and one press to copy it, the address or the phone number.
import { Button, Disclosure, EmptyPanel, Icon, IconButton, MenuItem, Popover, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { BookingForm, PasteBooking } from "./BookingForm";
import { CopyButton, dots, TypeIcon } from "./parts";
import { ToSchedule } from "./dialogs";
import { bookingEvent, TYPE_NAMES, type TripEvent } from "./plan";
import { useSchedule } from "./schedule";
import { attempt, trips, under, type Desk } from "./shared";
import type { Made } from "./teamRooms";
import type { BookingOut, TripOut } from "./worker";

const MENU = 190;

function BookingCard({ b, desk, onMenu }: { b: BookingOut; desk: Desk; /** Left out where the bookings can only be read. */ onMenu?: (e: MouseEvent) => void }) {
  const line = (text: string | undefined, what: string) => text && <div class="tr-copy"><span class="tr-pick">{text}</span><CopyButton text={text} what={`the ${what} of ${b.title}`} onFail={desk.fail} /></div>;
  return (
    <li class="tr-booking" data-id={b.id} data-flip-key={b.id} tabIndex={-1} aria-label={b.title}>
      <header>
        <span class="tr-tile"><TypeIcon type={b.type} size={18} /></span>
        <div class="tr-grow"><h3 class="tr-title">{b.title}</h3><p class="muted num">{dots(TYPE_NAMES[b.type], b.when, b.addedBy && `Added by ${b.addedBy}`)}</p></div>
        {onMenu && <IconButton icon="more" label={`More for ${b.title}`} haspopup="menu" onClick={onMenu} />}
      </header>
      {b.code && <div class="tr-copy"><span class="tr-code tr-pick">{b.code}</span><CopyButton text={b.code} what={`the code of ${b.title}`} onFail={desk.fail} /></div>}
      {line(b.place, "address")}{line(b.phone, "phone number")}
      {(b.onlyYou || b.codeWith) && <p class="muted tr-small tr-shared"><Icon name="lock" size={13} /><span>{b.onlyYou ? "Only you see the code and phone number" : `${b.codeWith} has the code`}</span></p>}
      {b.note && <p class="tr-note">{b.note}</p>}
    </li>
  );
}

export function BookingsTab({ data, desk, show, onShown }: { data: TripOut; desk: Desk; /** The booking to bring into sight. */ show: string | null; onShown: () => void }) {
  const { trip, bookings } = data, { fixed } = desk;
  const [open, setOpen] = useState<{ kind: "add" | "paste" } | { kind: "edit"; booking: BookingOut; made?: Made } | null>(null);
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
  const cards = (some: readonly BookingOut[]) => <ul class="tr-bookings">{some.map((b) => <BookingCard key={b.id} b={b} desk={desk} onMenu={fixed ? undefined : (e) => setMenu({ ...under(e, MENU), booking: b })} />)}</ul>;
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
      <MenuItem icon="edit" onClick={() => { setMenu(null); setOpen({ kind: "edit", booking: menu.booking, made: trips.reading(trip.id, `b.${menu.booking.id}`) }); }}>Edit…</MenuItem>
      {timed && <MenuItem icon="cal" onClick={() => { setMenu(null); setEvent(timed); }}>Add to Schedule…</MenuItem>}
      <MenuItem icon="trash" danger onClick={() => { setMenu(null); void remove(menu.booking); }}>Delete</MenuItem>
    </Popover>}
    {event && <ToSchedule event={event} onClose={() => setEvent(null)} onAdded={() => { setEvent(null); desk.tell(`Added to Schedule: ${event.title}`); }} />}
    {open?.kind === "add" && <BookingForm trip={trip} onSave={save()} onClose={() => setOpen(null)} />}
    {open?.kind === "paste" && <PasteBooking trip={trip} onSave={save()} onClose={() => setOpen(null)} />}
    {open?.kind === "edit" && <BookingForm trip={trip} booking={open.booking} onSave={save(open.booking.id, open.made)} onClose={() => setOpen(null)} />}
  </>;
}

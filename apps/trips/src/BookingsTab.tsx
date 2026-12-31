// The bookings, with what is needed at a counter: the code large, and one press to copy it, the address or the phone number.
import { written } from "./core";
import { Avatar, Button, Chip, Disclosure, EmptyPanel, Icon, IconButton, MenuItem, Popover, useKeepFocus, useListMotion } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { BookingForm, PasteBooking, valuesOf } from "./BookingForm";
import { CopyButton, dots, TypeIcon } from "./parts";
import type { TripCosts } from "./costs";
import { ToSchedule } from "./dialogs";
import { editedIn } from "./edits";
import { LinkPage, openPage, PageLine, type Pages } from "./PagePart";
import { isWatched } from "./pages";
import type { PageOut } from "./pageStore";
import { bookingEvent, TYPE_NAMES, type TripEvent } from "./plan";
import { names, type Someone } from "./people";
import { useSchedule } from "./schedule";
import { Ways } from "./Ways";
import { seatsText } from "./seats";
import { carries, pastedPictures } from "./photo";
import { attempt, trips, under, type Desk } from "./shared";
import { TICKETS_MAX } from "./tickets";
import { usePick } from "./TicketView";
import type { TicketDesk } from "./useTickets";
import { StillToBook } from "./StillToBook";
import { typeOf } from "./paste";
import { telOf } from "./phone";
import type { BookingOut, TripOut } from "./worker";

const MENU = 190, FACES = 3;

function BookingCard({ b, people = [], desk, page, pages, tickets, onTicket, onEdit, onMenu }: { b: BookingOut; tickets: TicketDesk; /** Chooses the pictures of a ticket. Who can only read the bookings has a button for it: their tickets are their own. */ onTicket: () => void; page?: PageOut; pages: Pages; /** Opens its form with what its page says. */ onEdit?: () => void; /** On a shared trip. */ people?: readonly Someone[]; desk: Desk; /** Left out where the bookings can only be read. */ onMenu?: (e: MouseEvent) => void }) {
  const call = b.phone && telOf(b.phone);
  const line = (text: string | undefined, what: string, words: ComponentChildren = text) => text && <div class="tr-copy"><span class="tr-pick">{words}</span><CopyButton text={text} what={`the ${what} of ${b.title}`} onFail={desk.fail} /></div>;
  const by = people.find((p) => p.id === b.who), hasCode = !!by && !by.you && b.codeWith === by.name;
  const its = b.for && people.filter((p) => b.for?.includes(p.id));
  const has = tickets.of(b.id).length, busy = tickets.busy === b.id, [over, setOver] = useState(false);
  const drop = {
    onDragOver: (e: DragEvent) => { if (!carries(e)) return; e.preventDefault(); e.stopPropagation(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; setOver(true); },
    onDragLeave: (e: DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setOver(false); },
    onDrop: (e: DragEvent) => { if (!carries(e)) return; e.preventDefault(); e.stopPropagation(); setOver(false); void tickets.add(b, [...(e.dataTransfer?.files ?? [])]); },
  };
  return (
    <li class="tr-booking mini-home-card" data-id={b.id} data-flip-key={b.id} data-over={over ? "" : undefined} tabIndex={-1} aria-label={b.title} {...drop}>
      <header>
        <span class="tr-tile"><TypeIcon type={b.type} size={18} /></span>
        <div class="tr-grow"><h2 class="tr-title">{b.title}</h2><p class="muted num">{dots(TYPE_NAMES[b.type], b.when)}</p></div>
        {onMenu && <IconButton icon="more" label={`More for ${b.title}`} haspopup="menu" onClick={onMenu} />}
      </header>
      {page && <PageLine b={b} page={page} shared={people.length > 0} desk={desk} pages={pages} onEdit={onEdit} />}
      {b.code && <div class="tr-copy"><span class="tr-code tr-pick">{b.code}</span><CopyButton text={b.code} what={`the code of ${b.title}`} onFail={desk.fail} /></div>}
      {line(b.place, "address")}{line(b.phone, "phone number", call && <a class="tr-call num" href={call} target="_blank" rel="noopener noreferrer" aria-label={`Call ${b.title}, ${b.phone}`}>{b.phone}</a>)}
      {by && <p class="tr-who"><Avatar name={by.name} size={20} /><span>{`${by.you ? "You" : by.name} booked it${hasCode ? " and has the code" : ""}`}</span></p>}
      {!!its?.length && <p class="tr-who"><span class="tr-faces" aria-hidden="true">{its.slice(0, FACES).map((p) => <span key={p.id}><Avatar name={p.name} size={20} /></span>)}</span><span>{dots(`For ${names(its.map((p) => (p.you ? "you" : p.name)))}`, b.freeSeats !== undefined && seatsText(b.freeSeats))}</span></p>}
      {(b.onlyYou || (b.codeWith && !hasCode)) && <p class="muted tr-small tr-shared"><Icon name="lock" size={13} /><span>{b.onlyYou ? `Only you see the ${b.onlyYours === "code" ? "code" : b.onlyYours === "phone" ? "phone number" : "code and phone number"}` : `${b.codeWith} has the code`}</span></p>}
      {b.note && <p class="tr-note">{b.note}</p>}
      {(has > 0 || busy || (!onMenu && !b.over)) && <div class="tr-ticket-do">{busy ? <p class="muted tr-small" role="status">Adding the ticket…</p> : has ? <Button size="sm" icon="image" haspopup="dialog" label={`Show ${has === 1 ? "the ticket" : `${has} tickets`} of ${b.title}`} onClick={() => tickets.show(b.id)}>{has === 1 ? "Show ticket" : `Show ${has} tickets`}</Button> : <Button size="sm" kind="ghost" icon="plus" label={`Keep your ticket of ${b.title} here`} onClick={onTicket}>Keep your ticket here</Button>}</div>}
    </li>
  );
}

export function BookingsTab({ data, desk, pages, tickets, costs, show: asked, onShown }: { data: TripOut; desk: Desk; pages: Pages; tickets: TicketDesk; /** Where its costs are kept, while Shared costs is here. */ costs?: TripCosts | null; /** The booking to bring into sight. */ show: string | null; onShown: () => void }) {
  const { trip, people = [] } = data, { fixed } = desk;
  const me = people.find((p) => p.you)?.id ?? "", isMine = (b: BookingOut) => !b.for || b.for.includes(me);
  // On a shared trip some are for others alone, and the person can leave those out.
  const some = data.bookings.some((b) => !isMine(b)), [only, setOnly] = useState(false), bookings = some && only ? data.bookings.filter(isMine) : data.bookings;
  const [open, setOpen] = useState<{ kind: "paste" } | { kind: "add"; mine?: boolean } | { kind: "edit"; booking: BookingOut; claim?: boolean; news?: PageOut["news"] } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [picked, setPicked] = useState<string | null>(null), show = asked ?? picked;
  const [linking, setLinking] = useState<BookingOut | null>(null);
  const plans = useSchedule(), [event, setEvent] = useState<TripEvent | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box);
  const still = bookings.filter((b) => b.open), made = bookings.filter((b) => !b.open);
  const over = trip.status === "now" ? made.filter((b) => b.over) : [], rest = made.filter((b) => !over.includes(b));
  useListMotion(box, [...still, ...over, ...rest].map((b) => b.id), { view: data.bookings.length ? "" : "none" });
  const [past, setPast] = useState(false);

  useEffect(() => {
    if (!show) return;
    if (bookings !== data.bookings && !bookings.some((b) => b.id === show)) { setOnly(false); return; }
    if (over.some((b) => b.id === show)) setPast(true);
    const id = requestAnimationFrame(() => {
      const card = box.current?.querySelector<HTMLElement>(`li[data-id="${CSS.escape(show)}"]`);
      card?.scrollIntoView?.({ block: "center" });
      card?.focus({ preventScroll: true });
      setPicked(null);
      onShown();
    });
    return () => cancelAnimationFrame(id);
  }, [show, only]);

  /** The booking that the pictures now being chosen are for. */
  const picking = useRef<BookingOut | null>(null), { pick, input } = usePick((files) => { if (picking.current) void tickets.add(picking.current, files); });
  const chooseFor = (b: BookingOut) => { picking.current = b; pick(); };
  // A pasted picture goes to the booking that has the keyboard.
  const onPaste = useRef((_e: ClipboardEvent) => {});
  onPaste.current = (e) => {
    const files = pastedPictures(e), id = document.activeElement?.closest<HTMLElement>(".tr-booking")?.dataset.id, b = data.bookings.find((x) => x.id === id);
    if (!files.length || !b || document.querySelector('[role="dialog"]')) return;
    e.preventDefault();
    void tickets.add(b, files);
  };
  useEffect(() => { const paste = (e: ClipboardEvent) => onPaste.current(e); document.addEventListener("paste", paste); return () => document.removeEventListener("paste", paste); }, []);

  const edit = (booking: BookingOut, claim = false) => setOpen({ kind: "edit", booking, claim });
  const save = (was?: BookingOut, news?: PageOut["news"]) => async (v: Parameters<Parameters<typeof BookingForm>[0]["onSave"]>[0]) => {
    const r = await (was ? trips.call("trips.booking.update.v1", { trip: trip.id, item: was.id, ...editedIn({ ...valuesOf(was), type: was.type }, v) }, trips.reading(`b.${was.id}`, was)) : trips.call("trips.booking.add.v1", { trip: trip.id, ...v }));
    // What its page said is in the booking now, or the person left it out.
    if (was && news) await pages.seen(was.id).catch(() => {});
    setOpen(null);
    await desk.reload();
    // Its row is gone from what is still to book: the keyboard goes along to its card.
    if (was?.open && !r.booking.open) setPicked(r.booking.id);
    desk.tell(`${was ? "Saved" : "Added"}: ${r.booking.title}`, r.undo ?? undefined, r.booking.when);
  };
  const toBook = async (title: string) => { await trips.call("trips.booking.add.v1", { trip: trip.id, title: written(title.trim()), type: typeOf(title) ?? "other", bookedBy: "" }); await desk.reload(); };
  const take = (b: BookingOut, willBook: string, instead = false) => attempt(desk, async () => {
    try {
      const r = await trips.call("trips.booking.update.v1", { trip: trip.id, item: b.id, willBook, instead });
      desk.tell(willBook ? `You will book it: ${b.title}` : `Nobody will book it now: ${b.title}`, r.undo);
    } finally { await desk.reload(); }
  });
  const remove = (b: BookingOut) => attempt(desk, async () => {
    const r = await trips.call("trips.remove.v1", { trip: trip.id, items: [b.id] });
    await desk.reload();
    desk.tell(`Deleted: ${b.title}`, r.undo);
  });
  const ride = (id: string, driver?: string) => attempt(desk, async () => {
    try {
      const r = await trips.call("trips.booking.update.v1", { trip: trip.id, item: id, forMe: true });
      desk.tell(`You ride ${driver ? `with ${driver}` : "along"}: ${r.booking.title}`, r.undo);
    } finally { await desk.reload(); }
  });
  const forMe = (b: BookingOut, on: boolean) => attempt(desk, async () => {
    try {
      const r = await trips.call("trips.booking.update.v1", { trip: trip.id, item: b.id, forMe: on });
      desk.tell(on ? `It is for you too: ${b.title}` : `It is not for you now: ${b.title}`, r.undo);
    } finally { await desk.reload(); }
  });
  // As it is now: a teammate may have changed it since the menu opened.
  const at = menu ? data.bookings.find((b) => b.id === menu.id) : undefined, page = at && pages.of(at.id), timed = plans && at && !at.over ? bookingEvent(at) : null;
  const menuFor = (e: MouseEvent, b: BookingOut) => setMenu({ ...under(e, MENU), id: b.id });
  // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
  const cards = (some: readonly BookingOut[]) => <ul role="list" class="tr-bookings">{some.map((b) => <BookingCard key={b.id} b={b} people={data.people} desk={desk} page={pages.of(b.id)} pages={pages} tickets={tickets} onTicket={() => chooseFor(b)} onEdit={fixed ? undefined : () => setOpen({ kind: "edit", booking: b, news: pages.of(b.id)?.news })} onMenu={fixed ? undefined : (e) => menuFor(e, b)} />)}</ul>;
  const section = (still.length > 0 || (!fixed && trip.status !== "past")) && <StillToBook items={still} people={data.people} {...(fixed ? {} : { onAdd: toBook, onTake: (b) => void take(b, me), onBooked: (b) => edit(b, true), onMenu: menuFor })} />;
  // The menu and the forms stand outside the box: it settles as a whole, and a form that is fading out must not go with it.
  return <>
    {/* biome-ignore lint/a11y/noStaticElementInteractions: a file dropped beside a booking must not take the place of this window */}
    <div ref={box} class="tr-parts" onDragOver={(e) => { if (carries(e)) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "none"; } }} onDrop={(e) => { if (carries(e)) e.preventDefault(); }}>
      {data.bookings.length === 0 ? <>{fixed ? <EmptyPanel level={2} icon="bookmark" title="No bookings yet" body="Whoever plans this trip can add them." /> : (
        <EmptyPanel level={2} icon="bookmark" title="What you need at the counter" body="Keep the code, the times and the address of each booking here. They show on the plan too."
          action={{ label: "Add booking", onClick: () => setOpen({ kind: "add" }), haspopup: "dialog" }} secondary={{ label: "Paste a booking", onClick: () => setOpen({ kind: "paste" }), haspopup: "dialog" }} />
      )}{section}</> : <>
        <div class="tr-bar tr-bookings-bar">
          <p class="muted tr-grow">Times are local to each place.</p>
          {some && <Chip pressed={only} count={data.bookings.filter(isMine).length} title="Leave out what is only for others" onClick={() => setOnly(!only)}>For me</Chip>}
          {!fixed && <><Button haspopup="dialog" onClick={() => setOpen({ kind: "paste" })}>Paste a booking</Button>
          <Button kind="primary" icon="plus" haspopup="dialog" onClick={() => setOpen({ kind: "add" })}>Add booking</Button></>}
        </div>
        {section}
        {data.coming && <Ways coming={data.coming} people={people} onPick={setPicked} {...(fixed ? {} : { onAdd: () => setOpen({ kind: "add", mine: true }), onRide: (b: string, driver?: string) => void ride(b, driver) })} />}
        {over.length > 0 && <Disclosure title={`Already past (${over.length})`} open={past} onToggle={setPast}>{cards(over)}</Disclosure>}
        {rest.length > 0 ? cards(rest) : bookings.length === 0 && <p class="tr-tip">None of the bookings is for you.</p>}
      </>}
    </div>
    {input}
    {menu && at && <Popover x={menu.x} y={menu.y} width={MENU} label={`More for ${at.title}`} onClose={() => setMenu(null)}>
      <MenuItem icon="edit" onClick={() => { setMenu(null); edit(at); }}>Edit…</MenuItem>
      {at.open && !!trip.shared && (at.taker === me ? <MenuItem icon="x" onClick={() => { setMenu(null); void take(at, ""); }}>I can’t book it</MenuItem> : <>
        <MenuItem icon="user" onClick={() => { setMenu(null); void take(at, me, !!at.taker); }}>{at.taker ? "I’ll book it instead" : "I’ll book it"}</MenuItem>
        <MenuItem icon="check" onClick={() => { setMenu(null); edit(at, true); }}>I booked it…</MenuItem>
      </>)}
      {timed && <MenuItem icon="cal" onClick={() => { setMenu(null); setEvent(timed); }}>Add to Schedule…</MenuItem>}
      {page ? <>
        <MenuItem icon="globe" onClick={() => { setMenu(null); openPage(page.url); }}>Open its page</MenuItem>
        {pages.can && page.state === "link" && at.from && !at.over && !at.open && <MenuItem icon="eye" onClick={() => { setMenu(null); setLinking(at); }}>Watch its page…</MenuItem>}
        {page.state === "link" && <MenuItem icon="x" onClick={() => { setMenu(null); pages.remove(at); }}>Remove the link to its page</MenuItem>}
        {pages.can && isWatched(page) && at.from && !at.over && <MenuItem icon="edit" onClick={() => { setMenu(null); setLinking(at); }}>How it is watched…</MenuItem>}
        {isWatched(page) && !at.over && <MenuItem icon="eyeoff" onClick={() => { setMenu(null); pages.stop(at, page.url); }}>Stop watching its page</MenuItem>}
      </> : pages.can && at.from && !at.over && !at.open && <MenuItem icon="eye" onClick={() => { setMenu(null); setLinking(at); }}>Watch its page…</MenuItem>}
      {!at.open && tickets.of(at.id).length < TICKETS_MAX && <MenuItem icon="image" onClick={() => { setMenu(null); chooseFor(at); }}>{tickets.of(at.id).length ? "Add another ticket…" : "Add a ticket…"}</MenuItem>}
      {costs && !at.open && <MenuItem icon="plus" onClick={() => { setMenu(null); costs.add(at); }}>Add its cost…</MenuItem>}
      {(!isMine(at) ? at.freeSeats !== 0 : (at.for ? at.for.length > 1 : !!trip.shared?.going.length)) && <MenuItem icon={isMine(at) ? "x" : "check"} onClick={() => { setMenu(null); void forMe(at, !isMine(at)); }}>{isMine(at) ? "It is not for me" : at.freeSeats ? "Take a free seat" : "It is for me too"}</MenuItem>}
      <MenuItem icon="trash" danger onClick={() => { setMenu(null); void remove(at); }}>Delete</MenuItem>
    </Popover>}
    {event && <ToSchedule event={event} onClose={() => setEvent(null)} onAdded={(see) => { setEvent(null); desk.tell(`Added to Schedule: ${event.title}`, undefined, undefined, see); }} />}
    {linking && <LinkPage b={linking} page={pages.of(linking.id)} shared={!!trip.shared} pages={pages} onClose={() => setLinking(null)} />}
    {open?.kind === "add" && <BookingForm trip={trip} people={data.people} mine={open.mine} onSave={save()} onClose={() => setOpen(null)} />}
    {open?.kind === "paste" && <PasteBooking trip={trip} people={data.people} onSave={save()} onClose={() => setOpen(null)} />}
    {open?.kind === "edit" && <BookingForm trip={trip} people={data.people} booking={open.booking} claim={open.claim} news={open.news} onSave={save(open.booking, open.news)} onClose={() => setOpen(null)} />}
  </>;
}

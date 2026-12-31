// One trip: its head, its tabs, and the menu for the trip as a whole.
import { AsideTime, askTheAgent, Button, EmptyPanel, IconButton, MenuItem, MenuSep, Popover, SETTLE_SM, Skeleton, Tabs, useSettle } from "@mini/kit";
import { copyText } from "@mini/kit/src/copyText";
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { BookingsTab } from "./BookingsTab";
import { CostsTab } from "./CostsTab";
import { isAhead, plural } from "./core";
import { useTripCosts } from "./costs";
import { DeletedThings } from "./DeletedThings";
import { useOnSchedule } from "./schedule";
import { ExportTrip } from "./ImportTrip";
import { JournalTab } from "./JournalTab";
import { CopyPlan, DuplicateForm, SaveList, TripForm } from "./dialogs";
import { PackingTab, untickAll } from "./PackingTab";
import { usePages } from "./PagePart";
import { dots } from "./parts";
import { packText } from "./packs";
import { PlanTab } from "./PlanTab";
import { type Seat, stillTheirs } from "./leaving";
import { names } from "./people";
import { editedTrip } from "./edits";
import { attempt, explain, goAfterAll, trips, under, type Desk, type Place, type Sharing, type Tab } from "./shared";
import type { Made } from "./teamRooms";
import { StoryPage } from "./Story";
import { NotGoing, SharedLines, ShareTrip, StopSharing } from "./Together";
import { TicketView } from "./TicketView";
import { canCountDown, toCountdowns } from "./toCountdowns";
import { useJournal } from "./useJournal";
import { useTickets } from "./useTickets";
import type { TripOut } from "./worker";

const MENU = 280;
type Open = "edit" | "copy" | "duplicate" | "save" | "share" | "stop" | "leave" | "export" | "deleted";

export function TripPage({ data, tab: asked, at, desk, sharing, onTab, onBack, onOpen, onImport }: { data: TripOut; tab: Tab; /** The booking to bring into sight (shared.ts `Place`). */ at?: Place["at"]; desk: Desk; /** Null outside a team. */ sharing: Sharing | null; onTab: (t: Tab) => void; onBack: () => void; onOpen: (id: string) => void; onImport: () => void }) {
  const { trip, packing } = data, { shared } = trip, { fixed } = desk;
  const book = useJournal(trip.id, data.today, data.days.filter((d) => d.day <= data.today).map((d) => d.day), desk);
  /** There is something to tell of once the trip began, and what was written stays in reach whatever becomes of its dates. */
  const tells = trip.status === "now" || trip.status === "past" || !!book.journal?.pages.size;
  const costs = useTripCosts(data, !sharing, asked === "costs"), tab: Tab = (asked === "costs" && costs === null) || (asked === "journal" && !tells && !!book.journal) ? "plan" : asked;
  const pages = usePages(data, desk), tickets = useTickets(data, desk), ticketOf = tickets.shown ? data.bookings.find((b) => b.id === tickets.shown) : undefined;
  const calendar = useOnSchedule(trip, data.today);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const made = useRef<Made | undefined>(undefined), /** The trip as its form was opened. */ before = useRef(trip);
  const [starting, setStarting] = useState(false);
  /** What they do for the trip, as it was when they said that they do not go. */
  const [theirs, setTheirs] = useState<ReturnType<typeof stillTheirs>>([]);
  /** The page that is kept of the trip stands in place of its tabs. */
  const [story, setStory] = useState(false);
  const [show, setShow] = useState<string | null>(null), [toDo, setToDo] = useState(false);
  useEffect(() => { if (at) setShow(at.booking); }, [at]);
  const title = useRef<HTMLHeadingElement>(null), panel = useRef<HTMLDivElement>(null);
  useSettle(panel, tab, SETTLE_SM);
  useEffect(() => title.current?.focus({ preventScroll: true }), []);

  const edit = () => { made.current = trips.reading("t", trip); before.current = trip; setOpen("edit"); };
  const pick = (run: () => void) => () => { setMenu(null); run(); };
  const remove = () => attempt(desk, async () => {
    const r = await trips.call("trips.delete.v1", { trip: trip.id });
    onBack();
    if (r.missed && r.schedule) desk.missed(`Deleted: ${trip.name}`, r.schedule, trip, true, r.undo); else desk.tell(`Deleted: ${trip.name}`, r.undo, r.schedule);
  });
  const clear = () => attempt(desk, async () => {
    const r = await trips.call("trips.remove.v1", { trip: trip.id, items: packing.groups.flatMap((g) => g.items.map((i) => i.id)) });
    await desk.reload();
    desk.tell("Emptied the packing list", r.undo);
  });
  const copyList = async () => { if (await copyText(packText(packing.groups))) desk.tell("Copied the packing list", undefined, "As plain text, to send to someone."); else desk.fail(new Error("This window cannot copy.")); };
  // Escape goes back to the trips, as the arrow does. A menu, a window and a line that is open take it first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && !e.repeat && !(e.target as HTMLElement | null)?.closest?.("input, textarea, select, [role=dialog]")) { e.preventDefault(); onBack(); } };
    if (story) return;
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack, story]);
  const toSchedule = async (): Promise<void> => {
    try { const done = await calendar.press(); if (done) desk.tell(done.text, undefined, undefined, done.see); }
    catch (e) { desk.tell(explain(e), undefined, undefined, { label: "Try again", run: () => void toSchedule() }); }
  };
  /** After the person said that they do not go: what they left to the others, and the seats that are free again. */
  const left = (r: { left: number; key: string } | null, seats: readonly Seat[]) => {
    const free = seats.length ? `Free again: your seat in ${names(seats.map((s) => `“${s.title}”`))}` : "", back = () => goAfterAll(trip.id, seats, r?.key);
    if (r) desk.tell(`Left to the others: ${plural(r.left, "thing")}`, back, `They see that nobody does ${r.left === 1 ? "it" : "them"} yet.${free && ` ${free}.`}`);
    else if (free) desk.tell(free, back);
  };
  const leave = () => attempt(desk, async () => { const seats = await sharing?.going(false); await desk.reload(); left(null, seats ?? []); });
  if (story) return <StoryPage data={data} desk={desk} book={book} onBack={() => setStory(false)} />;
  return <>
    <header class="tr-head tr-trip-head">
      <IconButton icon="left" label="All trips" onClick={onBack} />
      <div class="tr-grow">
        <h1 ref={title} class="mini-home-figure" tabIndex={-1}>{trip.name}</h1>
        <p class="muted">{dots(trip.when, trip.dates, trip.places)}</p>
        {trip.from && isAhead(trip) && <AsideTime host={mini} date={{ id: trip.id, title: trip.name, day: trip.from, open: { view: "main", params: { trip: trip.id } } }} />}
        {shared && sharing && <SharedLines shared={shared} sharing={sharing} desk={desk} />}
        {shared && !shared.unread && calendar.behind && <p class="muted tr-behind"><span>Your Schedule shows this trip as it was before.</span><Button size="sm" onClick={() => void toSchedule()}>Update</Button></p>}
      </div>
      <IconButton icon="more" label="More" haspopup="menu" onClick={(e) => setMenu(under(e, MENU))} />
    </header>
    <Tabs label="Parts of the trip" value={tab} onChange={onTab} items={[{ value: "plan", label: "Plan" }, { value: "bookings", label: "Bookings" }, { value: "packing", label: "Packing" }, ...(costs || tab === "costs" ? [{ value: "costs" as const, label: "Costs" }] : []), ...(tells || tab === "journal" ? [{ value: "journal" as const, label: "Journal" }] : [])]} />
    <div ref={panel} role="tabpanel" aria-label={{ plan: "Plan", bookings: "Bookings", packing: "Packing", costs: "Costs", journal: "Journal" }[tab]}>
      {tab === "costs" ? (costs ? <CostsTab data={data} costs={costs} /> : <div aria-busy="true"><Skeleton height={96} /></div>)
        : tab === "journal" ? <JournalTab data={data} desk={desk} book={book} onStory={() => setStory(true)} />
        : shared?.unread && tab !== "packing" ? (sharing?.offline
        ? <EmptyPanel level={2} icon="cloudoff" title="This trip has not been read yet" body="It was shared while this computer was away. It comes as soon as you are online." />
        : <div class="tr-parts" aria-busy="true"><Skeleton height={48} /><Skeleton height={120} /></div>)
        : tab === "plan" ? <PlanTab data={data} desk={desk} pages={pages} tickets={tickets} toDo={toDo} onToDo={() => setToDo(false)} onDates={edit} onBooking={(id) => { setShow(id); onTab("bookings"); }} />
        : tab === "bookings" ? <BookingsTab data={data} desk={desk} pages={pages} tickets={tickets} costs={costs} show={show} onShown={() => setShow(null)} />
        : <PackingTab data={data} desk={desk} starting={starting} onStart={setStarting} />}
    </div>
    {menu && <Popover x={menu.x} y={menu.y} width={MENU} label="More" onClose={() => setMenu(null)}>
      {tab === "packing" && packing.total > 0 && <>
        <MenuItem icon="list" onClick={pick(() => setStarting(true))}>Add from a list…</MenuItem>
        <MenuItem icon="bookmark" onClick={pick(() => setOpen("save"))}>Save as my list…</MenuItem>
        <MenuItem icon="copy" onClick={pick(() => void copyList())}>Copy the packing list</MenuItem>
        {packing.packed > 0 && <MenuItem icon="refresh" onClick={pick(() => void untickAll(data, desk))}>Untick all</MenuItem>}
        <MenuItem icon="x" onClick={pick(() => void clear())}>Empty the packing list</MenuItem>
        <MenuSep />
      </>}
      {!fixed && <MenuItem icon="edit" onClick={pick(edit)}>Edit trip…</MenuItem>}
      {tab !== "packing" && !shared && trip.status === "ahead" && trip.from && <MenuItem icon="agent" onClick={pick(() => void askTheAgent((ask) => mini.intents.send(ask), `Get my trip “${trip.name}” ready: tell me what is still to book, pack or do before I leave.`, (m) => desk.tell(m)))}>Ask the Agent what is left to do</MenuItem>}
      {/* Once there is something on it, the list itself has the way to add more. */}
      {tab !== "packing" && !fixed && !shared?.unread && !data.todo && (trip.status === "ahead" || trip.status === "open") && <MenuItem icon="check" onClick={pick(() => { setToDo(true); if (tab !== "plan") onTab("plan"); })}>To do before you go</MenuItem>}
      {tab !== "packing" && calendar.label && <MenuItem icon="cal" onClick={pick(() => void toSchedule())}>{calendar.label}</MenuItem>}
      {tab !== "packing" && canCountDown(trip, data.today) && <MenuItem icon="clock" onClick={pick(() => void attempt(desk, () => toCountdowns(trip)))}>Count down to it</MenuItem>}
      <MenuItem icon="copy" onClick={pick(() => setOpen("copy"))}>Copy the plan…</MenuItem>
      <MenuItem icon="layers" onClick={pick(() => setOpen("duplicate"))}>Duplicate trip…</MenuItem>
      {!shared && sharing?.canWrite && <MenuItem icon="share" onClick={pick(() => setOpen("share"))}>{`Share with ${sharing.place}…`}</MenuItem>}
      {shared?.iGo && !fixed && <MenuItem icon="x" onClick={pick(() => { const all = isAhead(trip) ? stillTheirs(data) : []; if (all.length) { setTheirs(all); setOpen("leave"); } else void leave(); })}>I’m not going</MenuItem>}
      {/* On the packing list the menu is about packing, and these two are about the plan and the bookings. */}
      {tab !== "packing" && !shared && <MenuItem icon="upload" onClick={pick(onImport)}>Import a calendar file…</MenuItem>}
      {tab !== "packing" && !shared?.unread && <MenuItem icon="download" onClick={pick(() => setOpen("export"))}>Export trip…</MenuItem>}
      {shared && !shared.unread && sharing?.gone.past && <MenuItem icon="trash" onClick={pick(() => setOpen("deleted"))}>Recently deleted…</MenuItem>}
      {(!shared || sharing?.canStop) && <MenuSep />}
      {shared ? sharing?.canStop && <MenuItem icon="lock" onClick={pick(() => setOpen("stop"))}>Stop sharing…</MenuItem>
        : <MenuItem icon="trash" danger onClick={pick(() => void remove())}>Delete trip</MenuItem>}
    </Popover>}
    {open === "edit" && <TripForm trip={trip} planned={[...data.days.flatMap((d) => d.entries), ...data.outside].filter((e) => e.kind === "item").length + data.bookings.filter((b) => b.open && b.from).length} due={(data.todo ?? []).filter((t) => t.day && !t.done).length} onClose={() => setOpen(null)} onSave={async (v) => {
      const r = await trips.call("trips.update.v1", { trip: trip.id, ...editedTrip(before.current, v) }, made.current);
      setOpen(null);
      const now = await desk.reload(), out = now && r.trip.from ? now.outside.length : 0;
      const more = [r.schedule, out > data.outside.length && `Outside the new dates: ${plural(out, "thing")}`].filter(Boolean).join(". ");
      if (r.missed) desk.missed(`Saved: ${r.trip.name}`, more, r.trip, false, r.undo); else desk.tell(`Saved: ${r.trip.name}`, r.undo, more || undefined);
      calendar.look();
    }} />}
    {ticketOf && <TicketView key={ticketOf.id} trip={trip.id} b={ticketOf} shared={!!shared} tickets={tickets} desk={desk} />}
    {open === "export" && <ExportTrip trip={trip} desk={desk} hasDetails={data.bookings.some((b) => b.code || b.phone || b.note)} onClose={() => setOpen(null)} />}
    {open === "copy" && <CopyPlan data={data} onClose={() => setOpen(null)} onCopied={() => { setOpen(null); desk.tell("Copied the plan"); }} />}
    {open === "duplicate" && <DuplicateForm trip={trip} today={data.today} onClose={() => setOpen(null)} onSave={async (v) => {
      const r = await trips.call("trips.duplicate.v1", { trip: trip.id, ...v });
      setOpen(null);
      onOpen(r.trip.id);
      desk.tell(`Duplicated: ${r.trip.name}`, r.undo, r.trip.dates ?? "Without dates");
    }} />}
    {open === "share" && sharing && <ShareTrip trip={trip} bookings={data.bookings} toDo={!!data.todo} sharing={sharing} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void desk.reload(); desk.tell(`Shared with ${sharing.place}: ${trip.name}`); }} />}
    {open === "leave" && sharing && <NotGoing trip={trip} theirs={theirs} sharing={sharing} onClose={() => setOpen(null)} onDone={(r, seats, failed) => {
      setOpen(null);
      void desk.reload();
      left(r, seats);
      if (failed) desk.fail(failed);
    }} />}
    {open === "deleted" && sharing && <DeletedThings sharing={sharing} today={data.today} onClose={() => setOpen(null)} />}
    {open === "stop" && sharing && <StopSharing trip={trip} suggested={!!data.dates?.length} toDo={!!data.todo} sharing={sharing} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void desk.reload(); desk.tell(`Yours alone again: ${trip.name}`); }} />}
    {open === "save" && <SaveList trip={trip} count={packing.total} onClose={() => setOpen(null)} onSave={async (name) => {
      const r = await trips.call("trips.packing.save.v1", { trip: trip.id, name });
      setOpen(null);
      desk.tell(`${r.replaced ? "Replaced" : "Saved"} the list “${r.list.name}”`, r.undo);
    }} />}
  </>;
}

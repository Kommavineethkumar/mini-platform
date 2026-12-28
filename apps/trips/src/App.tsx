// What is on screen: the list of trips, or one trip on one of its tabs. Every change goes through the worker's actions; App says what
// was done and holds the way back. In a team it also holds the rooms of the trips that are shared there.
import { useBrought, windowOpen } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { mini } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { crossing, tellFirstDone } from "@mini/sdk/firstDone";
import { mineId } from "@mini/sdk/linked";
import { asksFirstStep, askTheAgent, EmptyPanel, ErrorNote, MenuItem, Popover, Skeleton, ToastStack, useDelayed, useKeepFocus, type StackToast } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { PasteBooking } from "./BookingForm";
import { PAGE_INTENT } from "./fromPage";
import { PageBooking, type Keep } from "./PageBooking";
import { isAhead, linkKey, plural, type TripRow } from "./core";
import { DeletedTrips, TripForm } from "./dialogs";
import type { FirstTripValues } from "./FirstTrip";
import { ImportTrip } from "./ImportTrip";
import { useScreenSettles } from "./motion";
import { tripOfCard } from "./pages";
import { clock, RemindDialog, useReminder } from "./RemindDialog";
import { onceMore } from "./schedule";
import { attempt, explain, goes, showing, trips, under, useTrips, type Desk, type Place, type Sharing, type Tab } from "./shared";
import { TripPage } from "./TripPage";
import { TripsPage } from "./TripsPage";
import { useTeam } from "./useTeam";
import type { Undo } from "./worker";

const TITLE = "Trips";
/** Long enough to read and to take back; the stack waits while it is pointed at or has the keyboard. */
const TOAST_MS = 8000;
const MENU = 250;
/** A teammate's changes often come several at once: they are read once. */
const GATHER_MS = 60;
/** As much of a text from another app as a booking is read from (paste.ts). */
const TEXT_MAX = 50_000;
const TABS: readonly unknown[] = ["plan", "bookings", "packing", "costs", "journal"] satisfies Tab[];

export function App() {
  const [place, setPlace] = useState<Place | null>(null);
  const [adding, setAdding] = useState(false);
  /** How often Mini asked for the first step (`startWith: "first"`). */
  const [first, setFirst] = useState(0);
  const [deleted, setDeleted] = useState(false);
  const [importing, setImporting] = useState<{ trip?: string; brought?: BroughtFile[] } | null>(null);
  // A file chosen in Mini's "Bring something in" opens the import with it; something half written stays.
  useBrought((take) => onBroughtFiles(mini, take), (brought) => (windowOpen() ? "Finish or close what is open in Trips first." : setImporting({ brought })));
  /** Text another app sent, for a booking, and which of them it is. */
  const [arrived, setArrived] = useState<{ text: string; n: number; /** Added for it just now. */ to?: TripRow } | null>(null);
  /** A booking on a page, from the Browser. */
  const [offered, setOffered] = useState<{ page: unknown; n: number } | null>(null);
  const [reminder, setReminder] = useReminder(), [reminding, setReminding] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [toasts, setToasts] = useState<StackToast[]>([]);
  const page = useRef<HTMLElement>(null), quiet = useRef(false), toastId = useRef(0), /** The message of the last import, while it offers Undo. */ imported = useRef(0), came = useRef<string | null>(null);

  const drop = (id: StackToast["id"]) => setToasts((all) => all.filter((t) => t.id !== id));
  const say = (t: Omit<StackToast, "id" | "duration">) => { const id = ++toastId.current; setToasts((all) => [...all, { ...t, id, duration: TOAST_MS }]); return id; };
  const fail = useCallback((e: unknown) => { say({ text: typeof e === "string" ? e : explain(e), kind: "warn" }); }, []);
  const again = useRef<() => void>(() => {});
  const team = useTeam(() => again.current(), (text, offer) => {
    const id: number = say({ text, kind: "warn", ...(offer ? { actions: [{ label: offer.label, run: () => { drop(id); void offer.run().then((done) => say({ text: done }), fail); } }] } : {}) });
  });
  // A trip that a team no longer shares says so itself.
  const { list, trip, error, reload } = useTrips(place?.trip ?? null, () => !team || team.personal, (was) => { setPlace(null); if (!was?.trip.shared && !quiet.current) fail("That trip is not there any more."); });
  const rows = useRef<readonly TripRow[]>([]); rows.current = list?.trips ?? [];
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    again.current = () => { clearTimeout(timer); timer = setTimeout(() => void reload(), GATHER_MS); };
    return () => { clearTimeout(timer); again.current = () => {}; };
  }, [reload]);
  const named = trip?.trip.shared ? trip.trip : null, id = place?.trip ?? "";
  // The room of a shared trip stays open while the trip is on screen. Asked for each time: it opens again with the view.
  useEffect(() => team?.show(named?.id ?? null));
  const sharing: Sharing | null = team && !team.personal ? {
    place: team.place, canWrite: team.canWrite, offline: team.offline, canStop: team.canStop(id),
    share: (codes) => team.share(id, codes), stop: () => team.stop(id), going: (yes) => goes(id, yes),
    // An Undo that is still on screen has nothing left to undo then.
    gone: { past: named && team.past(id), there: (of) => team.inRoom(id, of), back: async (item) => { await team.bringBack(id, item); setToasts([]); await reload(); } },
  } : null;

  const desk: Desk = {
    // A second try takes the trip as it is by then: it may have been changed since.
    missed: (text, sub, of, gone = false, undo) => desk.tell(text, undo, sub, { label: "Try again", run: () => {
      void onceMore(rows.current.find((t) => t.id === of.id) ?? of, gone).then((done) => desk.tell(done, undo), () => desk.missed(text, sub, of, gone, undo));
    } }),
    fail, reload, fixed: !!named && !sharing?.canWrite, 
    takingBack: async (work) => {
      quiet.current = true;
      try {
        const r = await work();
        // Reads that are on their way still ask for the trip that went, so it stays no news until another one is opened.
        if (r?.deletedTrip === undefined) quiet.current = false; else if (r.deletedTrip === place?.trip) setPlace(null);
        return r;
      } catch (e) { quiet.current = false; throw e; }
    },
    tell: (text, undo, sub, see) => {
      const id: number = say({ text, ...(sub ? { sub } : {}), ...(see || undo ? { actions: [...(see ? [{ label: see.label, run: () => { drop(id); see.run(); } }] : []), ...(undo ? [{ label: "Undo", run: async () => {
        drop(id);
        if (typeof undo === "function") {
          await attempt(desk, async () => { const left = await undo(); if (left) say({ text: left }); });
          await reload();
          return;
        }
        // The undone thing may be the trip on screen: a copy that goes away again.
        const leaving = undo.action === "trips.delete.v1" && undo.input.trip === place?.trip;
        try {
          const r = await desk.takingBack(async (): Promise<{ message?: string; deletedTrip?: string; schedule?: string; missed?: true; trip?: TripRow; deleted?: { id: string; name: string } } | null> => (await trips.call(undo.action as "trips.import.undo.v1", undo.input as { id: string }, { undo: true })) ?? null);
          if (leaving) setPlace(null);
          await reload();
          // An import says what it left, because the person had changed it.
          if (undo.action === "trips.import.undo.v1" && typeof r?.message === "string") say({ text: r.message });
          // What it could not put right on Schedule is not left for them to find there.
          if (r?.missed && r.schedule && r.trip) desk.missed(`${undo.action === "trips.restore.v1" ? "Back again" : "Changed back"}: ${r.trip.name}`, r.schedule, r.trip);
          if (r?.missed && r.schedule && r.deleted) desk.missed(`Deleted: ${r.deleted.name}`, r.schedule, r.deleted, true);
        } catch (e) { fail(e); }
      } }] : [])] } : {}) });
      if (typeof undo === "object" && undo.action === "trips.import.undo.v1") imported.current = id;
    },
  };

  useEffect(() => mini.onViewParams((p) => {
    if (asksFirstStep(p)) setFirst((n) => n + 1);
    if (typeof p.trip === "string") setPlace({ trip: p.trip, tab: TABS.includes(p.tab) ? (p.tab as Tab) : "plan" });
  }), []);
  // A press on the island's entry about a booking's page.
  useEffect(() => mini.activities.onOpen(({ id }) => { const trip = tripOfCard(id); if (trip) setPlace({ trip, tab: "bookings" }); return { ok: true }; }), []);
  // A link to a trip, from a teammate or from something in another app, and which one is on screen. The team only hears of a shared one.
  const linked = useRef<(key: string) => void>(() => {});
  linked.current = (key) => void (async () => {
    const id = mineId(key) ?? key, mine = id !== key;
    // Read anew, and by whose trip it is: a link can come from a stranger, so a bare key opens none of the person's own that they do not share.
    const find = async () => (await trips.call("trips.list.v1", {})).trips.some((t) => t.id === id && (t.shared ? !!team && !team.personal && (!mine || t.shared.mine) : mine));
    // The team's list may still be on its way.
    let there: boolean | null = await find();
    if (!there) { there = team ? await team.has(id) : false; if (there) there = await find(); }
    if (windowOpen()) say({ text: "Finish or close what is open in Trips first." });
    else if (there) { await reload(); setPlace({ trip: id, tab: "plan" }); }
    else fail(mine ? "That trip is not there any more." : there === null ? "You are offline, so the trip could not be opened. Try again later." : "That trip is not shared with you here, or not any more.");
  })().catch(fail);
  useEffect(() => mini.shared?.onOpen((key) => linked.current(key)), []);
  const key = trip ? linkKey(trip.trip) : null;
  useEffect(() => { mini.shared?.linkable?.(key && trip ? { key, title: trip.trip.name } : null); }, [key, trip?.trip.name]);
  useEffect(() => showing(named ? { key: named.id, title: named.name } : null), [named?.id, named?.name]);
  // "Add to a trip", from text in another app or a page in the Browser. It is read here only once the person presses, and saved only by them.
  useEffect(() => mini.on("intent", ({ intent, data }) => {
    if (intent === PAGE_INTENT) { setArrived(null); setOffered((was) => ({ page: data, n: (was?.n ?? 0) + 1 })); return; }
    const text = intent === "share.text" ? (data as { text?: unknown } | null)?.text : undefined;
    if (typeof text === "string" && text.trim()) setArrived((was) => ({ text: text.slice(0, TEXT_MAX), n: (was?.n ?? 0) + 1 }));
  }), []);
  /** The pane keeps what it was opened with, so the text would come again with every start of Mini. */
  const settled = (params: Record<string, unknown>) => { setArrived(null); setOffered(null); mini.ui.openView({ view: mini.view.id, slot: mini.view.slot, params }); };
  useEffect(() => {
    const row = trip?.trip ?? (isAhead(list?.trips[0]) ? list?.trips[0] : undefined);
    if (list) mini.ui.setTitle(TITLE, row ? `${row.name}: ${row.when}` : undefined);
  }, [list, trip]);
  // The first trip with days, made since Trips was opened: Mini may offer to show them in Schedule.
  const dated = (list?.trips ?? []).filter((t) => t.from && isAhead(t)), days = useRef(crossing()).current(mini.context?.workspace, !!list, dated.length > 0) ? dated[0] : undefined;
  useEffect(() => tellFirstDone(days ? { what: "trip.dates", id: days.id, day: days.from } : null), [days?.id, days?.from]);
  const waiting = !list || (place && !trip);
  // A trip is read in a moment, so what was on screen stays that long; only a slower read shows that it is under way.
  const column = useRef<HTMLDivElement>(null), drawn = useRef<ComponentChildren>(null), at = useRef({ screen: "", tab: "" }), slow = useDelayed(!!waiting);
  if (!waiting) at.current = { screen: place?.trip ?? (list.trips.length ? "trips" : "none"), tab: place?.tab ?? "" };
  const { screen, tab } = at.current;
  useKeepFocus(column);
  useScreenSettles(column, screen);
  useEffect(() => { if (place) quiet.current = false; }, [place?.trip]);
  // Each page and each tab starts at its top. The list is found again where it was left, with its past trips open if they were.
  const down = useRef(0), [past, setPast] = useState<boolean | null>(null), [query, setQuery] = useState("");
  useLayoutEffect(() => {
    if (!page.current) return;
    page.current.scrollTop = screen === "trips" ? down.current : 0;
    if (screen === "trips") down.current = 0;
  }, [screen, tab]);
  // Back in the list, the keyboard is on the trip that was open.
  useEffect(() => {
    if (place) { came.current = place.trip; return; }
    const id = came.current;
    came.current = null;
    if (id) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"] button`)?.focus());
  }, [place?.trip]);

  // Where a booking can go: not to a trip that can only be looked at.
  const mine = (list?.trips ?? []).filter((t) => !t.shared || sharing?.canWrite), into = arrived?.to ?? mine.find(isAhead);
  const open = (id: string, tab: Tab = "plan") => setPlace({ trip: id, tab });
  /** Keeps what a page said, in the trip it goes to. What is kept once is not kept again when a later one fails and the press is repeated. */
  const kept = useRef<{ n: number; trip?: { id: string; name: string }; made?: Undo; done: Map<number, { id: string; title: string; undo: Undo }>; }>({ n: 0, done: new Map() });
  async function keepFromPage({ trip: to, items, link, watch }: Keep, n: number) {
    if (kept.current.n !== n) kept.current = { n, done: new Map() };
    const k = kept.current;
    if ("id" in to) k.trip = { id: to.id, name: list?.trips.find((t) => t.id === to.id)?.name ?? "" };
    else if (!k.made) { const r = await trips.call("trips.add.v1", to); k.trip = r.trip; k.made = r.undo ?? undefined; }
    const at = k.trip as { id: string; name: string };
    for (const { key, values, item } of items) {
      if (k.done.has(key)) continue;
      const r = item ? await trips.call("trips.booking.update.v1", { trip: at.id, item, ...values }) : await trips.call("trips.booking.add.v1", { trip: at.id, title: "", ...values });
      k.done.set(key, { id: r.booking.id, title: r.booking.title, undo: r.undo as Undo });
    }
    const done = [...k.done.values()], [one] = done, changed = items.length === 1 && !!items[0]?.item;
    // The bookings are kept whatever comes of this.
    const failed = watch && one ? await trips.call("trips.page.set.v1", { trip: at.id, item: one.id, url: watch }).then(() => "", explain) : "";
    // A booking that was there keeps the page it has. Without its link a new one is as good, so nothing is said of that.
    if (link) for (const { key, item } of items) { const b = k.done.get(key); if (b && !item && !(watch && !failed && b === one)) await trips.call("trips.page.set.v1", { trip: at.id, item: b.id, url: link, watch: false }).catch(() => {}); }
    settled({ trip: at.id, tab: "bookings" });
    open(at.id, "bookings");
    await reload();
    const undo: Undo | (() => Promise<undefined>) = k.made ?? (done.length === 1 && one ? one.undo : async () => { for (const d of [...done].reverse()) await trips.call(d.undo.action as "trips.remove.v1", d.undo.input as { trip: string; items: string[] }); return undefined; });
    desk.tell(changed ? `Saved: ${one?.title}` : `Added to ${at.name}: ${done.length === 1 ? one?.title : plural(done.length, "booking")}`, undo, watch ? (failed ? `The page could not be watched. ${failed}` : "Its page is watched.") : undefined);
  }
  /** The trip of the first line, with its packing list. One Undo takes both back. */
  async function makeFirst({ pack, ...v }: FirstTripValues) {
    const r = await trips.call("trips.add.v1", v);
    // The trip is there either way: a list that did not come is said, and can be made on its tab.
    const list = pack && await trips.call("trips.packing.start.v1", { trip: r.trip.id, from: "questions", ...pack }).catch((e) => { fail(e); return null; });
    open(r.trip.id);
    desk.tell(`Added: ${r.trip.name}`, r.undo ?? undefined, list ? `With ${plural(list.added, "thing")} to pack, on the Packing tab.` : undefined);
  }
  if (!waiting) drawn.current = place && trip ? <TripPage key={place.trip} data={trip} tab={place.tab} at={place.at} desk={desk} sharing={sharing} onImport={() => setImporting({ trip: place.trip })} onTab={(tab) => setPlace({ ...place, tab })} onBack={() => setPlace(null)} onOpen={open} />
    : <><ErrorNote error={error} /><TripsPage list={list} column={column} past={past} onPast={setPast} query={query} onQuery={setQuery} onOpen={(id, tab) => { down.current = page.current?.scrollTop ?? 0; open(id, tab); }} first={first} onFirst={makeFirst} onAdd={() => setAdding(true)} onImport={() => setImporting({})} onAsk={() => void askTheAgent((ask) => mini.intents.send(ask), "set-up-trip", fail)} onMore={(e) => setMenu(under(e, MENU))} /></>;
  return (
    <main ref={page} class="mini-root trips" data-page-scroll>
      <div ref={column} class="tr-column" aria-busy={waiting ? true : undefined}>
        {waiting && (error || slow || !drawn.current) ? (error
          ? <EmptyPanel kind="error" title="Your trips could not be read" body={error} action={place ? { label: "All trips", onClick: () => setPlace(null) } : { label: "Try again", onClick: () => void reload() }} />
          : <div class="tr-parts" aria-hidden="true"><Skeleton height={34} /><Skeleton height={120} /><Skeleton height={48} /></div>)
          : drawn.current}
      </div>
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label="More" onClose={() => setMenu(null)}>
        {!!list?.trips.length && <MenuItem icon="bell" check={reminder.on} onClick={() => { setMenu(null); setReminding(true); }}>Remind me in the morning</MenuItem>}
        <MenuItem icon="upload" onClick={() => { setMenu(null); setImporting({}); }}>Import a calendar file…</MenuItem>
        {!!list?.deleted.length && <MenuItem icon="trash" onClick={() => { setMenu(null); setDeleted(true); }}>Deleted trips…</MenuItem>}
      </Popover>}
      {adding && <TripForm today={list?.today ?? ""} onClose={() => setAdding(false)} onSave={async (v) => {
        const r = await trips.call("trips.add.v1", v);
        setAdding(false);
        open(r.trip.id);
        desk.tell(`Added: ${r.trip.name}`, r.undo ?? undefined);
      }} />}
      {importing && <ImportTrip brought={importing.brought} trip={importing.trip} desk={desk} onTakenBack={() => drop(imported.current)} onOpen={(id) => { if (id !== place?.trip) open(id); }} onClose={() => setImporting(null)} />}
      {reminding && <RemindDialog was={reminder} onClose={() => setReminding(false)} onSave={async (next) => { await setReminder(next); setReminding(false); say({ text: next.on ? `Reminder on, at ${clock(next.at)}` : "Reminder off" }); }} />}
      {offered && list && <PageBooking key={offered.n} page={offered.page} today={list.today} trips={mine} onClose={() => settled({})} onOpen={(id, booking) => { settled({ trip: id, tab: "bookings" }); setPlace({ trip: id, tab: "bookings", at: { booking } }); }}
        read={async (id) => (await trips.call("trips.get.v1", { trip: id, bookings: true })).bookings} canWatch={async () => (await trips.call("trips.pages.list.v1", {})).can} onSave={(k) => keepFromPage(k, offered.n)} />}
      {arrived && list && (into
        ? <PasteBooking key={arrived.n} trip={into} trips={mine} text={arrived.text} onClose={() => settled({})} onSave={async (v, to) => {
          const r = await trips.call("trips.booking.add.v1", { trip: to.id, ...v });
          settled({ trip: to.id, tab: "bookings" });
          open(to.id, "bookings");
          await reload();
          desk.tell(`Added to ${to.name}: ${r.booking.title}`, r.undo ?? undefined, r.booking.when);
        }} />
        : <TripForm key={arrived.n} today={list.today} sub="No trip is coming up. Add the one this text is for, and the text comes next." onClose={() => settled({})} onSave={async (v) => { const { trip: to } = await trips.call("trips.add.v1", v); await reload(); setArrived({ ...arrived, to }); }} />)}
      {deleted && list && <DeletedTrips deleted={list.deleted} onClose={() => setDeleted(false)} onRestore={(id) => attempt(desk, async () => {
        const r = await trips.call("trips.restore.v1", { id });
        setDeleted(false);
        await reload();
        if (r.missed && r.schedule) desk.missed(`Back again: ${r.trip.name}`, r.schedule, r.trip); else desk.tell(`Back again: ${r.trip.name}`);
      })} />}
      <ToastStack items={toasts} label="Messages" center pauseOnHover pauseWhenHidden onDismiss={drop} />
    </main>
  );
}

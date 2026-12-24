// What is on screen: the list of trips, or one trip on one of its tabs. Every change goes through the worker's actions; App says what
// was done and holds the way back.
import { mini } from "@mini/sdk";
import { EmptyPanel, ErrorNote, MenuItem, Popover, Skeleton, ToastStack, useDelayed, useKeepFocus, type StackToast } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { PasteBooking } from "./BookingForm";
import type { TripRow } from "./core";
import { DeletedTrips, TripForm } from "./dialogs";
import { useScreenSettles } from "./motion";
import { clock, RemindDialog, useReminder } from "./RemindDialog";
import { attempt, explain, trips, under, useTrips, type Desk, type Place, type Tab } from "./shared";
import { TripPage } from "./TripPage";
import { TripsPage } from "./TripsPage";

const TITLE = "Trips";
/** Long enough to read and to take back; the stack waits while it is pointed at or has the keyboard. */
const TOAST_MS = 8000;
const MENU = 250;
/** As much of a text from another app as a booking is read from (paste.ts). */
const TEXT_MAX = 50_000;
const TABS: readonly unknown[] = ["plan", "bookings", "packing"] satisfies Tab[];

export function App() {
  const [place, setPlace] = useState<Place | null>(null);
  const [adding, setAdding] = useState<{ name?: string } | null>(null);
  const [deleted, setDeleted] = useState(false);
  /** Text another app sent, for a booking, and which of them it is. */
  const [arrived, setArrived] = useState<{ text: string; n: number; /** Added for it just now. */ to?: TripRow } | null>(null);
  const [reminder, setReminder] = useReminder(), [reminding, setReminding] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [toasts, setToasts] = useState<StackToast[]>([]);
  const page = useRef<HTMLElement>(null), toastId = useRef(0), came = useRef<string | null>(null);

  const drop = (id: StackToast["id"]) => setToasts((all) => all.filter((t) => t.id !== id));
  const say = (t: Omit<StackToast, "id" | "duration">) => { const id = ++toastId.current; setToasts((all) => [...all, { ...t, id, duration: TOAST_MS }]); return id; };
  const fail = useCallback((e: unknown) => { say({ text: typeof e === "string" ? e : explain(e), kind: "warn" }); }, []);
  const { list, trip, error, reload } = useTrips(place?.trip ?? null, () => { setPlace(null); fail("That trip is not there any more."); });

  const desk: Desk = {
    fail, reload,
    tell: (text, undo, sub) => {
      const id: number = say({ text, ...(sub ? { sub } : {}), ...(undo ? { actions: [{ label: "Undo", run: async () => {
        drop(id);
        // The undone thing may be the trip on screen: a copy that goes away again.
        const leaving = undo.action === "trips.delete.v1" && undo.input.trip === place?.trip;
        try { await mini.call(undo.action, undo.input); if (leaving) setPlace(null); await reload(); } catch (e) { fail(e); }
      } }] } : {}) });
    },
  };

  useEffect(() => mini.onViewParams((p) => {
    if (typeof p.trip === "string") setPlace({ trip: p.trip, tab: TABS.includes(p.tab) ? (p.tab as Tab) : "plan" });
  }), []);
  // "Add to a trip", from text in another app. It is read here only once the person presses, and saved only by them.
  useEffect(() => mini.on("intent", ({ intent, data }) => {
    const text = intent === "share.text" ? (data as { text?: unknown } | null)?.text : undefined;
    if (typeof text === "string" && text.trim()) setArrived((was) => ({ text: text.slice(0, TEXT_MAX), n: (was?.n ?? 0) + 1 }));
  }), []);
  /** The pane keeps what it was opened with, so the text would come again with every start of Mini. */
  const settled = (params: Record<string, unknown>) => { setArrived(null); mini.ui.openView({ view: mini.view.id, slot: mini.view.slot, params }); };
  useEffect(() => {
    const row = trip?.trip ?? (list?.trips[0]?.status === "past" ? undefined : list?.trips[0]);
    if (list) mini.ui.setTitle(TITLE, row ? `${row.name}: ${row.when}` : undefined);
  }, [list, trip]);
  const waiting = !list || (place && !trip);
  // A trip is read in a moment, so what was on screen stays that long; only a slower read shows that it is under way.
  const column = useRef<HTMLDivElement>(null), drawn = useRef<ComponentChildren>(null), at = useRef({ screen: "", tab: "" }), slow = useDelayed(!!waiting);
  if (!waiting) at.current = { screen: place?.trip ?? (list.trips.length ? "trips" : "none"), tab: place?.tab ?? "" };
  const { screen, tab } = at.current;
  useKeepFocus(column);
  useScreenSettles(column, screen);
  // Each page and each tab starts at its top.
  useEffect(() => page.current?.scrollTo?.(0, 0), [screen, tab]);
  // Back in the list, the keyboard is on the trip that was open.
  useEffect(() => {
    if (place) { came.current = place.trip; return; }
    const id = came.current;
    came.current = null;
    if (id) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"] button`)?.focus());
  }, [place?.trip]);

  const into = arrived?.to ?? list?.trips.find((t) => t.status !== "past");
  const open = (id: string, tab: Tab = "plan") => setPlace({ trip: id, tab });
  if (!waiting) drawn.current = place && trip ? <TripPage key={place.trip} data={trip} tab={place.tab} desk={desk} onTab={(tab) => setPlace({ ...place, tab })} onBack={() => setPlace(null)} onOpen={open} />
    : <><ErrorNote error={error} /><TripsPage list={list} column={column} onOpen={open} onAdd={(name) => setAdding({ ...(name ? { name } : {}) })} onMore={(e) => setMenu(under(e, MENU))} /></>;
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
        {!!list?.deleted.length && <MenuItem icon="trash" onClick={() => { setMenu(null); setDeleted(true); }}>Deleted trips…</MenuItem>}
      </Popover>}
      {adding && <TripForm name={adding.name} onClose={() => setAdding(null)} onSave={async (v) => {
        const r = await trips.call("trips.add.v1", v);
        setAdding(null);
        open(r.trip.id);
        desk.tell(`Added: ${r.trip.name}`, r.undo);
      }} />}
      {reminding && <RemindDialog was={reminder} onClose={() => setReminding(false)} onSave={async (next) => { await setReminder(next); setReminding(false); say({ text: next.on ? `Reminder on, at ${clock(next.at)}` : "Reminder off" }); }} />}
      {arrived && list && (into
        ? <PasteBooking key={arrived.n} trip={into} trips={list.trips} text={arrived.text} onClose={() => settled({})} onSave={async (v, to) => {
          const r = await trips.call("trips.booking.add.v1", { trip: to.id, ...v });
          settled({ trip: to.id, tab: "bookings" });
          open(to.id, "bookings");
          await reload();
          desk.tell(`Added to ${to.name}: ${r.booking.title}`, r.undo, r.booking.when);
        }} />
        : <TripForm key={arrived.n} sub="No trip is coming up. Add the one this text is for, and the text comes next." onClose={() => settled({})} onSave={async (v) => { const { trip: to } = await trips.call("trips.add.v1", v); await reload(); setArrived({ ...arrived, to }); }} />)}
      {deleted && list && <DeletedTrips deleted={list.deleted} onClose={() => setDeleted(false)} onRestore={(id) => attempt(desk, async () => {
        const r = await trips.call("trips.restore.v1", { id });
        setDeleted(false);
        await reload();
        desk.tell(`Back again: ${r.trip.name}`);
      })} />}
      <ToastStack items={toasts} label="Messages" center pauseOnHover pauseWhenHidden onDismiss={drop} />
    </main>
  );
}

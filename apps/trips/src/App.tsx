// What is on screen: the list of trips, or one trip on one of its tabs. Every change goes through the worker's actions; App says what
// was done and holds the way back.
import { mini } from "@mini/sdk";
import { EmptyPanel, ErrorNote, MenuItem, Popover, Skeleton, ToastStack, type StackToast } from "@mini/kit";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { DeletedTrips, TripForm } from "./dialogs";
import { attempt, explain, trips, under, useTrips, type Desk, type Place, type Tab } from "./shared";
import { ImportTrip } from "./ImportTrip";
import { TripPage } from "./TripPage";
import { TripsPage } from "./TripsPage";

const TITLE = "Trips";
/** Long enough to read and to take back; the stack waits while it is pointed at or has the keyboard. */
const TOAST_MS = 8000;
const MENU = 230;
const TABS: readonly unknown[] = ["plan", "bookings", "packing"] satisfies Tab[];

export function App() {
  const [place, setPlace] = useState<Place | null>(null);
  const [adding, setAdding] = useState<{ name?: string } | null>(null);
  const [deleted, setDeleted] = useState(false);
  const [importing, setImporting] = useState<{ trip?: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [toasts, setToasts] = useState<StackToast[]>([]);
  const page = useRef<HTMLElement>(null), toastId = useRef(0), came = useRef<string | null>(null);

  const drop = (id: StackToast["id"]) => setToasts((all) => all.filter((t) => t.id !== id));
  const say = (t: Omit<StackToast, "id" | "duration">) => { const id = ++toastId.current; setToasts((all) => [...all, { ...t, id, duration: TOAST_MS }]); return id; };
  const fail = useCallback((e: unknown) => { say({ text: typeof e === "string" ? e : explain(e), kind: "warn" }); }, []);
  const { list, trip, error, reload } = useTrips(place?.trip ?? null, () => { setPlace(null); fail("That trip is not there any more."); });

  const desk: Desk = {
    fail, reload, left: (trip) => { if (trip !== undefined && trip === place?.trip) setPlace(null); },
    tell: (text, undo, sub) => {
      const id: number = say({ text, ...(sub ? { sub } : {}), ...(undo ? { actions: [{ label: "Undo", run: async () => {
        drop(id);
        // The undone thing may be the trip on screen: a copy that goes away again.
        const leaving = undo.action === "trips.delete.v1" && undo.input.trip === place?.trip;
        try {
          const r = (await mini.call(undo.action, undo.input)) as { message?: unknown; deletedTrip?: unknown } | null;
          if (leaving || (r?.deletedTrip !== undefined && r.deletedTrip === place?.trip)) setPlace(null);
          await reload();
          // An import says what it left, because the person had changed it.
          if (typeof r?.message === "string") say({ text: r.message });
        } catch (e) { fail(e); }
      } }] } : {}) });
    },
  };

  useEffect(() => mini.onViewParams((p) => {
    if (typeof p.trip === "string") setPlace({ trip: p.trip, tab: TABS.includes(p.tab) ? (p.tab as Tab) : "plan" });
  }), []);
  useEffect(() => {
    const row = trip?.trip ?? (list?.trips[0]?.status === "past" ? undefined : list?.trips[0]);
    if (list) mini.ui.setTitle(TITLE, row ? `${row.name}: ${row.when}` : undefined);
  }, [list, trip]);
  // Each page and each tab starts at its top.
  useEffect(() => page.current?.scrollTo?.(0, 0), [place?.trip, place?.tab]);
  // Back in the list, the keyboard is on the trip that was open.
  useEffect(() => {
    if (place) { came.current = place.trip; return; }
    const id = came.current;
    came.current = null;
    if (id) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"] button`)?.focus());
  }, [place?.trip]);

  const open = (id: string, tab: Tab = "plan") => setPlace({ trip: id, tab });
  const waiting = !list || (place && !trip);
  return (
    <main ref={page} class="mini-root trips" data-page-scroll>
      <div class="tr-column" aria-busy={waiting ? true : undefined}>
        {waiting ? (error
          ? <EmptyPanel kind="error" title="Your trips could not be read" body={error} action={place ? { label: "All trips", onClick: () => setPlace(null) } : { label: "Try again", onClick: () => void reload() }} />
          : <div class="tr-parts" aria-hidden="true"><Skeleton height={34} /><Skeleton height={120} /><Skeleton height={48} /></div>)
          : place && trip ? <TripPage key={place.trip} data={trip} tab={place.tab} desk={desk} onImport={() => setImporting({ trip: place.trip })} onTab={(tab) => setPlace({ ...place, tab })} onBack={() => setPlace(null)} onOpen={open} />
          : list && <><ErrorNote error={error} /><TripsPage list={list} onOpen={open} onAdd={(name) => setAdding({ ...(name ? { name } : {}) })} onImport={() => setImporting({})} onMore={(e) => setMenu(under(e, MENU))} /></>}
      </div>
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label="More" onClose={() => setMenu(null)}>
        <MenuItem icon="upload" onClick={() => { setMenu(null); setImporting({}); }}>Import a calendar file…</MenuItem>
        {!!list?.deleted.length && <MenuItem icon="trash" onClick={() => { setMenu(null); setDeleted(true); }}>Deleted trips…</MenuItem>}
      </Popover>}
      {adding && <TripForm name={adding.name} onClose={() => setAdding(null)} onSave={async (v) => {
        const r = await trips.call("trips.add.v1", v);
        setAdding(null);
        open(r.trip.id);
        desk.tell(`Added: ${r.trip.name}`, r.undo);
      }} />}
      {importing && <ImportTrip trip={importing.trip} desk={desk} onOpen={(id) => { if (id !== place?.trip) open(id); }} onClose={() => setImporting(null)} />}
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

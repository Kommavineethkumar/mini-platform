// The tickets of the bookings of the trip on screen, and every change to them with its way back.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { plural, problem } from "./core";
import type { PhotoRef } from "./journal";
import type { Kv } from "./journalStore";
import { readShot } from "./photo";
import { attempt, type Desk } from "./shared";
import { newId } from "./store";
import { addTicket, dropTickets, isTicketKey, readTickets, takeOff, tidyTickets, type Tickets, TICKETS_MAX, TOO_MANY } from "./tickets";
import type { BookingOut, TripOut } from "./worker";

const kv: Kv = { cap: (capability, op, args) => mini.cap(capability, op, args) };
/** One change writes several values: they are read once. */
const GATHER_MS = 60;
const NONE: readonly PhotoRef[] = [];

export interface TicketDesk {
  of: (booking: string) => readonly PhotoRef[];
  /** The booking that a picture is being added to. */
  busy: string;
  add: (b: Pick<BookingOut, "id" | "title">, files: readonly File[]) => Promise<void>;
  remove: (b: Pick<BookingOut, "id" | "title">, id: string) => Promise<void>;
  /** Opens them large, or closes them. */
  show: (booking: string | null) => void; shown: string | null;
}

const isPdf = (f: File): boolean => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
/** What was left out of `files`, in the person's words. */
function leftOut(pdf: number, cannot: readonly string[], over: number): string {
  return [
    pdf && `${pdf === 1 ? "A PDF" : "PDFs"} cannot be kept here. Open ${pdf === 1 ? "it" : "each"}, take a screenshot of the ticket and add that.`,
    cannot.length && `${cannot.length === 1 ? `“${(cannot[0] ?? "").slice(0, 40)}”` : plural(cannot.length, "file")} cannot be opened here. Try a JPEG or PNG.`,
    over && `${plural(over, "picture")} left out: a booking keeps up to ${TICKETS_MAX}.`,
  ].filter(Boolean).join(" ");
}

export function useTickets(data: TripOut, desk: Desk): TicketDesk {
  const trip = data.trip.id, [state, setState] = useState<{ trip: string; all: Tickets }>({ trip, all: new Map() }), [busy, setBusy] = useState(""), [shown, show] = useState<string | null>(null);
  const turn = useRef(0), adding = useRef(false), live = useRef(desk), all: Tickets = state.trip === trip ? state.all : new Map();
  live.current = desk;
  const load = useCallback(async () => {
    const mine = ++turn.current, read = await readTickets(kv, trip).catch(() => null);
    if (read && mine === turn.current) setState({ trip, all: read });
  }, [trip]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    void load();
    const off = mini.on("storage.changed", (e) => {
      const change = e as { appId?: string; workspace?: string; key?: string };
      if (change.appId !== mini.app.id || change.workspace !== mini.context.workspace || (change.key && !isTicketKey(change.key))) return;
      clearTimeout(timer);
      timer = setTimeout(() => void load(), GATHER_MS);
    });
    return () => { turn.current++; clearTimeout(timer); off(); };
  }, [load]);
  // Of a shared trip that was not read yet, nobody knows which bookings are gone.
  useEffect(() => { if (state.trip === trip && state.all.size && !data.trip.shared?.unread) void tidyTickets(kv, trip, state.all, new Set(data.bookings.map((b) => b.id)), Date.now()).catch(() => {}); }, [state, data]);

  const undoing = (work: () => Promise<unknown>) => async () => { await work(); await load(); return undefined; };
  return {
    of: (booking) => all.get(booking)?.photos ?? NONE, busy, shown, show,
    add: (b, files) => attempt(live.current, async () => {
      if (!files.length) return;
      if (adding.current) throw problem("A ticket is still being added. Wait a moment.");
      const pictures = files.filter((f) => !isPdf(f)), room = TICKETS_MAX - (all.get(b.id)?.photos.length ?? 0), cannot: string[] = [], made: string[] = [];
      if (room <= 0 && pictures.length) throw problem(TOO_MANY);
      let over = 0;
      adding.current = true; setBusy(b.id);
      try {
        for (const file of pictures) {
          if (made.length >= room) { over++; continue; }
          const shot = await readShot(file, true);
          if (!shot) { cannot.push(file.name); continue; }
          const id = newId();
          await addTicket(kv, trip, b.id, { id, ratio: shot.ratio }, shot);
          made.push(id);
        }
      } finally { adding.current = false; setBusy(""); await load(); }
      const left = leftOut(files.length - pictures.length, cannot, over);
      if (!made.length) throw problem(left);
      live.current.tell(`Added ${made.length === 1 ? "a ticket" : plural(made.length, "ticket")} to ${b.title}`, undoing(() => dropTickets(kv, trip, b.id, made)), left || (data.trip.shared ? "Only you see it, on this computer." : "It stays here, also without a connection."));
    }),
    remove: (b, id) => attempt(live.current, async () => {
      const back = await takeOff(kv, trip, b.id, id, Date.now());
      await load();
      if (back) live.current.tell(`Removed a ticket of ${b.title}`, undoing(back));
    }),
  };
}

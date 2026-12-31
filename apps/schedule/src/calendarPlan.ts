// What an import of one or more calendars would add, the adding itself, and the way back. Pure but for the room that is passed in.
import type { CalendarCsv } from "./calendarCsv";
import type { IcsEvent, IcsRead, IcsSkipped } from "./ics";
import type { Own } from "./ownRemind";
import { lastDay, type ScheduleEvent } from "./model";

/** One calendar of what was chosen: a file, or one file inside a ZIP. */
export interface Calendar {
  key: string;
  name: string;
  read: IcsRead;
  /** A CSV keeps its text, so its dates can be read again the other way round. */
  csv?: Pick<CalendarCsv, "unsure" | "dayFirst"> & { text: string };
}

/** Most events in a room, as the shared schedule holds it too (`COLLAB_LIMITS.roomEntries`). */
export const ROOM_MAX = 2_000;
/** With fewer past events than this there is no question to ask: everything comes. */
export const ASK_FROM = 20;
/** How many events go in or out in one write: what a room sends in one request. */
const CHUNK = 50;

/** Over before today. A repeating event is over once its last time is. */
export function isPast(e: ScheduleEvent, today: number): boolean {
  if ((e.repeat ?? "none") === "none") return e.end <= today;
  const last = lastDay(e);
  return last !== null && last < today;
}

export interface Chosen {
  events: IcsEvent[];
  skipped: IcsSkipped[];
  shortened: number;
  /** Repeats that come in as single dates (ics.ts). */
  dated: NonNullable<IcsRead["dated"]>;
  /** Events that are over, whether or not they come along. */
  past: number;
  /** Events that more than one of the calendars hold: they come in once. */
  twice: number;
}

/** The events of the ticked calendars, each once, with or without the ones that are over. */
export function chosenEvents(calendars: readonly Calendar[], o: { fromToday: boolean; today: number }): Chosen {
  const out: Chosen = { events: [], skipped: [], shortened: 0, dated: [], past: 0, twice: 0 };
  const seen = new Set<string>();
  for (const { read } of calendars) {
    out.skipped.push(...read.skipped);
    out.shortened += read.shortened;
    out.dated.push(...(read.dated ?? []));
    for (const e of read.events) {
      if (seen.has(e.id)) { out.twice++; continue; }
      seen.add(e.id);
      const past = isPast(e.value, o.today);
      if (past) out.past++;
      if (!past || !o.fromToday) out.events.push(e);
    }
  }
  return out;
}

/** The part of a room an import uses. */
export interface ImportRoom {
  /** "loading" until what it holds has been read. */
  readonly status?: string;
  get(id: string): { value: ScheduleEvent; seq: number; pending?: boolean } | undefined;
  batch(ops: ({ op: "set"; id: string; value: ScheduleEvent; ifSeq?: number } | { op: "del"; id: string; ifSeq?: number })[]): Promise<void>;
}
/** An event the import added, and its version then. */
export type AddedItem = [id: string, seq: number];

const chunks = <T>(all: readonly T[]): T[][] => Array.from({ length: Math.ceil(all.length / CHUNK) }, (_, i) => all.slice(i * CHUNK, (i + 1) * CHUNK));

/**
 * Create only (`ifSeq: 0`): an event that appeared here since the files were read is not overwritten. What is in the room
 * afterwards is what was added, whatever the reply said. `goOn` is asked before each write: the person may have gone elsewhere.
 */
export async function addEvents(room: ImportRoom, events: readonly IcsEvent[], o: { goOn: () => boolean; onAdded?: (items: AddedItem[], done: number) => void }): Promise<{ items: AddedItem[]; failure?: unknown }> {
  const items: AddedItem[] = [];
  let done = 0;
  for (const part of chunks(events)) {
    if (!o.goOn()) return { items, failure: new Error("This schedule changed. Choose the file again.") };
    const fresh = part.filter((e) => room.get(e.id) === undefined);
    let failure: unknown;
    try {
      if (fresh.length) await room.batch(fresh.map((e) => ({ op: "set" as const, id: e.id, value: e.value, ifSeq: 0 })));
    } catch (e) { failure = e; }
    for (const { id } of fresh) { const here = room.get(id); if (here && !here.pending) items.push([id, here.seq]); }
    done += part.length;
    o.onAdded?.(items, done);
    if (failure !== undefined) return { items, failure };
  }
  return { items };
}
/** Of the events that were added, those that came with reminders: by id, for this person alone (ownRemind.ts). One that is over needs none. */
export const remindersOf = (events: readonly IcsEvent[], items: readonly AddedItem[], today: number): [string, Own][] => {
  const there = new Set(items.map(([id]) => id));
  return events.flatMap((e): [string, Own][] => (e.remind && there.has(e.id) && !isPast(e.value, today) ? [[e.id, e.remind]] : []));
};

/** Takes back what the import added and nobody changed since. What was changed stays; what is gone already is fine. */
export async function takeBackEvents(room: ImportRoom, items: readonly AddedItem[], o: { goOn: () => boolean; onGone?: (done: number, of: number) => void }): Promise<{ gone: number; changed: number; failure?: unknown }> {
  const here = items.flatMap(([id, seq]) => { const now = room.get(id); return now ? [{ id, seq, same: !now.pending && now.seq === seq }] : []; });
  const same = here.filter((e) => e.same), out = { gone: 0, changed: here.length - same.length };
  for (const part of chunks(same)) {
    if (!o.goOn()) return { ...out, failure: new Error("This schedule changed, so the rest was left as it is.") };
    try { await room.batch(part.map(({ id, seq }) => ({ op: "del" as const, id, ifSeq: seq }))); }
    catch (failure) { return { ...out, gone: out.gone + part.filter(({ id }) => !room.get(id)).length, failure }; }
    out.gone += part.length;
    o.onGone?.(out.gone, same.length);
  }
  return out;
}

// ------------------------------------------------------------------ the last import, kept for later

export const LAST_IMPORT_KEY = "schedule.last-import.v1";
export interface LastImport {
  /** The calendar or file it came from. */
  name: string;
  at: number;
  /** Kept as Only me events, or in a schedule that is this person's alone. */
  private: boolean;
  items: AddedItem[];
}

/** What storage holds, or null when it is not something this app wrote. */
export function readLastImport(value: unknown): LastImport | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Partial<Record<keyof LastImport, unknown>>;
  if (typeof v.name !== "string" || typeof v.at !== "number" || !Number.isFinite(v.at) || typeof v.private !== "boolean" || !Array.isArray(v.items)) return null;
  const items = v.items.flatMap((i: unknown): AddedItem[] => (Array.isArray(i) && typeof i[0] === "string" && typeof i[1] === "number" ? [[i[0], i[1]]] : []));
  return items.length ? { name: v.name.slice(0, 120), at: v.at, private: v.private, items } : null;
}

const events = (n: number): string => `${n.toLocaleString()} ${n === 1 ? "event" : "events"}`;

/** "Took back 41 events. 2 events stay, because they changed since the import." */
export function takenBackWords({ gone, changed }: { gone: number; changed: number }): string {
  const back = gone ? `Took back ${events(gone)}.` : "Nothing was taken back.";
  return changed ? `${back} ${events(changed)} ${changed === 1 ? "stays, because it" : "stay, because they"} changed since the import.` : gone ? back : "Everything from that import is gone already.";
}

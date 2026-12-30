// Whole days of a team in several time zones. An event of whole days is kept as the midnights of whoever made it, so somebody
// further west met the 10th as "1:30 PM on the 9th to 1:30 PM on the 10th". With the zone it was made in beside it (`zone`), it is the
// same dates for everyone. Read here, such an event has the midnights of this device and names no zone, so everything that looks at
// it takes it for the whole days it is; written, it has those of the zone it was in. An older Mini reads and writes it as before.
import type { CollabEntry, CollabRoom } from "@mini/sdk";
import { atClock, clockZone, dayOn, eventProblem, type ScheduleEvent, type Span, type Stored } from "./model";
import { isWholeDays } from "./wholeDays";
import { zoneHere } from "./zoneTime";

/** The first and the day after the last date of an event that is whole days in its own zone, as days here; null for any other. */
function datesOf(e: ScheduleEvent): Span | null {
  if (clockZone(e) === null || !(e.end > e.start)) return null;
  const start = dayOn(e, e.start), end = dayOn(e, e.end);
  return atClock(e, start, 0) === e.start && atClock(e, end, 0) === e.end ? { start, end } : null;
}

/** The event as it is on this device. */
export function daysHere(e: ScheduleEvent): ScheduleEvent {
  const dates = datesOf(e);
  if (!dates) return e;
  const { zone: _zone, ...rest } = e;
  return { ...rest, ...dates };
}

/** The events among what a shared schedule's room holds, as they are here, for whoever reads that room without this app's page. */
export const eventsHere = (entries: Iterable<{ id: string; value: unknown }>): Stored[] =>
  [...entries].flatMap(({ id, value }) => (eventProblem(value) === null ? [{ id, value: daysHere(value as ScheduleEvent), private: false, readOnly: true }] : []));

/** What is stored for it: its dates in the zone it was in, `before`, else in the one here. */
export function daysKept(e: ScheduleEvent, before?: ScheduleEvent): ScheduleEvent {
  if (e.zone !== undefined || !isWholeDays(e)) return e;
  const zone = before && datesOf(before) ? before.zone : zoneHere();
  return zone ? { ...e, zone, start: atClock({ zone }, e.start, 0), end: atClock({ zone }, e.end, 0) } : e;
}

type Room = CollabRoom<ScheduleEvent, never>;
/** A shared schedule's room, with whole days read and written that way. Everything else about it is the room's own. */
export function withDaysHere(room: Room): Room {
  const entries = new WeakMap<CollabEntry<ScheduleEvent>, CollabEntry<ScheduleEvent>>(), values = new WeakMap<ScheduleEvent, ScheduleEvent>();
  // The same entry, with the same value, for as long as it is the same one there: what is drawn from it is not worked out again.
  const here = (e: CollabEntry<ScheduleEvent>): CollabEntry<ScheduleEvent> => {
    let is = entries.get(e);
    if (!is) {
      const value = values.get(e.value) ?? daysHere(e.value);
      values.set(e.value, value);
      is = value === e.value ? e : { ...e, value };
      entries.set(e, is);
    }
    return is;
  };
  const kept = (id: string, value: ScheduleEvent) => daysKept(value, room.get(id)?.value);
  const own: Partial<Room> = {
    get: (id) => { const e = room.get(id); return e && here(e); },
    entries: () => room.entries().map(here),
    update: async (id, value, o) => { const e = await room.update(id, kept(id, value), o); return e && here(e); },
    batch: (ops, o) => room.batch(ops.map((op) => (op.op === "set" ? { ...op, value: kept(op.id, op.value) } : op)), o),
  };
  return new Proxy({} as Room, {
    has: (_, name) => name in room,
    get: (_, name) => {
      if (Object.hasOwn(own, name)) return own[name as keyof Room];
      const value: unknown = Reflect.get(room, name, room);
      return typeof value === "function" ? value.bind(room) : value;
    },
  });
}

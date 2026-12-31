// Whole days of a team in several time zones. An event of whole days is kept as the midnights of whoever made it, so somebody
// further west met the 10th as "1:30 PM on the 9th to 1:30 PM on the 10th". With the zone it was made in beside it (`zone`), it is the
// same dates for everyone. Read here, such an event has the midnights of this device and names no zone, so everything that looks at
// it takes it for the whole days it is; written, it has those of the zone it was in. An older Mini reads and writes it as before.
import type { CollabEntry, CollabRoom } from "@mini/sdk";
import { LIMITS, addDays, atClock, clockZone, dayFromKey, dayKey, dayOn, eventProblem, indexOfDay, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import { whereOf } from "./where";
import { isWholeDays } from "./wholeDays";
import { knowsZone, zoneHere } from "./zoneTime";

type HostKept = Person & { zone?: unknown; where?: unknown; skipped?: unknown };
/**
 * The event as a shared schedule holds it. The form of an older Schedule (before 27 December 2026) writes only the fields it knows, so a
 * teammate's new title there took the place and the time zone off for everyone. It does hand the stored host on as it is, so both stand
 * there too (as `from` does, origin.ts), and with them the deleted days this version knows of. Only written by `onHost` and read by `offHost`: nothing else in the app sees them there.
 */
export function onHost(e: ScheduleEvent): ScheduleEvent {
  const { zone: _zone, where: _where, skipped: _skipped, ...host } = e.host as HostKept;
  return { ...e, host: { ...host, ...(e.where ? { where: e.where } : {}), ...(e.zone ? { zone: e.zone, ...(e.skipped?.length ? { skipped: e.skipped } : {}) } : {}) } as Person };
}
/**
 * A day that an older Schedule deleted is named as it is on the clock there: Monday, for the Tuesday of the series. Where the series has
 * nothing on that day it can only be the one before or after, and that one goes for everyone. The old name stays for the older ones.
 */
function withDaysDeleted(e: ScheduleEvent, known: unknown): ScheduleEvent {
  const has = (day: number) => indexOfDay(e, day) !== null, meant = (e.skipped ?? []).flatMap((key) => {
    const day = dayFromKey(key);
    if (day === null || (Array.isArray(known) && known.includes(key)) || has(day)) return [];
    const beside = [addDays(day, -1), addDays(day, 1)].filter(has);
    return beside.length === 1 ? beside.map(dayKey) : [];
  });
  return meant.length ? { ...e, skipped: [...new Set([...(e.skipped ?? []), ...meant])].sort().slice(-LIMITS.skipped) } : e;
}
/** The event with its place and its zone back where they belong. A zone that no longer fits what the event became there is left out. */
export function offHost(e: ScheduleEvent): ScheduleEvent {
  const kept = (e as Partial<ScheduleEvent> | null)?.host as HostKept | undefined;
  if (!kept || typeof kept !== "object" || !("zone" in kept || "where" in kept)) return e;
  const { zone, where, skipped, ...host } = kept;
  const next = { ...e, host, ...(typeof where === "string" && where && where.length <= LIMITS.where && !whereOf(e) ? { where } : {}) };
  if (!knowsZone(zone)) return next;
  const there = e.zone === undefined ? { ...next, zone } : next, repeats = (e.repeat ?? "none") !== "none";
  if (e.zone === undefined && !((repeats || datesOf(there)) && eventProblem(there) === null)) return next;
  return repeats ? withDaysDeleted(there, skipped) : there;
}

/** The first and the day after the last date of an event that is whole days in its own zone, as days here; null for any other. */
function datesOf(e: ScheduleEvent): Span | null {
  if (clockZone(e) === null || !(e.end > e.start)) return null;
  const start = dayOn(e, e.start), end = dayOn(e, e.end);
  return atClock(e, start, 0) === e.start && atClock(e, end, 0) === e.end ? { start, end } : null;
}

/** The event as it is on this device. */
export function daysHere(stored: ScheduleEvent): ScheduleEvent {
  const e = offHost(stored), dates = datesOf(e);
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
  const kept = (id: string, value: ScheduleEvent) => { const before = room.get(id)?.value; return onHost(daysKept(value, before && offHost(before))); };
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

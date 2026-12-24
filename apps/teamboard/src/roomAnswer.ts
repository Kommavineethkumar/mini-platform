// Who has room as data (`teamboard.room.v1`): the view's own counts and days (room.ts, roomAhead.ts, roomElsewhere.ts), for the
// Agent and other apps. Pure. By name and in no other order: it says what is known and picks nobody. Times only, never what
// an event is about.
import type { Person } from "./core";
import { ROOM_DAYS, cellOf } from "./roomAhead";
import type { Ahead, AwaySpan } from "./roomAhead";
import type { Elsewhere } from "./roomElsewhere";
import { SLICES } from "./room";
import type { Room, RoomRow, Slice } from "./room";
import { addDays } from "./plan";

export interface RoomPerson extends Record<Slice, number> {
  /** An assignee the change actions take; left out for somebody who has left the board. */
  id?: string;
  name: string;
  you?: true;
  /** Left out where the other boards could not be read. */
  elsewhere?: number;
  away: { from: string; to: string; cover?: string }[];
  /** Days with shared or busy time in Schedule; one not listed has none known. */
  busy: { day: string; minutes: number }[];
}
export interface RoomAnswer { people: RoomPerson[]; nobody: { id: string; title: string; due?: string }[]; nobodyCount: number; from: string; to: string; /** What could not be read, in words. */ missing: string[] }

/** The tasks nobody has that are listed, at most; the count is of all of them. */
const NOBODY_MAX = 50;
const counts = (r: RoomRow): Record<Slice, number> => Object.fromEntries(SLICES.map((s) => [s, r[s].length])) as Record<Slice, number>;
const span = (s: AwaySpan) => ({ from: s.from, to: s.to, ...(s.cover ? { cover: s.cover } : {}) });

export function roomAnswer(i: { room: Room; people: readonly Pick<Person, "id" | "name">[]; meId: string; ahead: Ahead | null; elsewhere: Elsewhere | null; today: string; /** This team's schedule was never opened on this computer. */ unopened?: boolean }): RoomAnswer {
  const names = new Map(i.people.map((p) => [`user:${p.id}`, p]));
  const days = Array.from({ length: ROOM_DAYS }, (_, n) => addDays(i.today, n));
  const people = i.room.people.map((r): RoomPerson => {
    const p = r.here ? names.get(r.key) : undefined;
    const busy = p ? days.map((day) => ({ day, minutes: cellOf(day, [], p.id, i.ahead).minutes })).filter((d) => d.minutes > 0) : [];
    const other = p && i.elsewhere && !i.elsewhere.missed.has(p.id) ? i.elsewhere.by.get(p.id)?.length ?? 0 : undefined;
    return {
      ...(p ? { id: p.id } : {}), name: p?.name ?? r.name, ...(p && p.id === i.meId ? { you: true as const } : {}), ...counts(r),
      ...(other === undefined ? {} : { elsewhere: other }), away: p ? (i.ahead?.by.get(p.id)?.away ?? []).map(span) : [], busy,
    };
  });
  const missing = [
    ...(i.ahead ? [] : [`${i.unopened ? "This team's schedule has not been opened on this computer yet" : "Schedule could not be read"}, so days away and busy time are not known.`]),
    ...(i.ahead?.asOf ? [`Days away and busy time are from ${i.ahead.asOf}, when Schedule was last open on this computer.`] : []),
    ...(i.ahead?.until ? [`Busy time is not all known from ${i.ahead.until}.`] : []),
    ...(!i.elsewhere ? ["Tasks on other boards could not be counted."] : i.elsewhere.missed.size ? ["Tasks on other boards could not be counted for everybody."] : []),
  ];
  return {
    people, nobodyCount: i.room.unassigned.length,
    nobody: i.room.unassigned.slice(0, NOBODY_MAX).map((t) => ({ id: t.id, title: t.title, ...(t.due ? { due: t.due } : {}) })),
    from: i.today, to: days.at(-1) ?? i.today, missing,
  };
}

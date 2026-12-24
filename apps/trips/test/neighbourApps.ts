// Schedule and Shared costs as far as a trip reaches them: what stands on the person's Schedule for a trip, and the groups for its costs.
import type { ScheduleEvent } from "../../schedule/src/model";
import { changeAsked, removeAsked, type Before, type ChangeRoom } from "../../schedule/src/askedChange";
import { createAsked } from "../../schedule/src/askedEvent";
import { originEvents } from "../../schedule/src/originEvents";

/** Schedule's own code (askedEvent.ts, askedChange.ts, originEvents.ts) on a list in memory in place of its room. */
export function schedule(app: string | null = "dev.mini.trips") {
  const held = new Map<string, { id: string; value: ScheduleEvent; seq: number; by: string; at: number }>();
  let seq = 0, kept: Before[] = [];
  const room = {
    entries: () => [...held.values()],
    update: async (id: string, value: ScheduleEvent) => { const e = { id, value, seq: ++seq, by: "me", at: 0 }; held.set(id, e); return e; },
    remove: async (id: string) => { held.delete(id); },
  } satisfies ChangeRoom;
  const store = { read: async () => kept, write: async (all: Before[]) => { kept = all; } };
  const day = (ts: number) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  return {
    held,
    /** Each event as "Goa 2027-05-14..2027-05-21". */
    get days() { return [...held.values()].map(({ value: v }) => `${v.title} ${day(v.start)}..${day(v.end - 1)}`).sort(); },
    actions: {
      "schedule.event.create.v1": (input: unknown) => createAsked(input, {
        me: { id: "me", name: "Me" }, now: Date.now(), remindersOn: true, inScope: () => true, newId: () => `e${seq + 1}`,
        plan: { hasPrivate: true, privateReadOnly: false, scopeKind: "personal", roomReadOnly: false }, roomFor: () => room,
      }),
      "schedule.event.change.v1": (input: unknown) => changeAsked(input, { app, reads: true }, room, store, Date.now()),
      "schedule.event.remove.v1": (input: unknown) => removeAsked(input, app, room, store),
      "schedule.origin.events.v1": (input: unknown) => originEvents([...held.values()].map((e) => ({ ...e, private: true, readOnly: false })), input, Date.now(), { origins: [], onlyMe: new Set(), known: () => true }),
    },
  };
}

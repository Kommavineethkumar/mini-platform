// A team updates one by one: what a teammate's Schedule of 26 December does to an event that names a place and a time zone, neither of
// which it knows, or to one of its dates, and what everybody else sees of it then. With MINI_E2E_OLDER (docs/dev/TESTING.md, "Old and new Minis together") the
// form and the model are really that day's; without it, the first tests have what they do with the fields, written out.
import { describe, expect, it } from "vitest";
import type { CollabRoom } from "@mini/sdk";
import { eventsHere, withDaysHere } from "../src/daysHere";
import * as form from "../src/form";
import * as model from "../src/model";
import { eventProblem, expandEvents, type ScheduleEvent } from "../src/model";

function inZone<T>(zone: string, run: () => T): T {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
}
const asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" };
/** A stored room, and the shared schedule over it as this version has it. */
function shared() {
  const held = new Map<string, { id: string; value: ScheduleEvent; seq: number }>();
  const raw = {
    get: (id: string) => held.get(id), entries: () => [...held.values()],
    update: async (id: string, value: ScheduleEvent) => { const e = { id, value: structuredClone(value), seq: (held.get(id)?.seq ?? 0) + 1 }; held.set(id, e); return e; },
  };
  return { raw, room: withDaysHere(raw as unknown as CollabRoom<ScheduleEvent, never>) };
}
const standUp = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({
  title: "Stand-up", kind: "meeting", start: Date.UTC(2027, 0, 5, 4, 30), end: Date.UTC(2027, 0, 5, 5, 0), host: asha, attendees: [ben], notes: "Bring the numbers", where: "Room 4", repeat: "weekly", zone: "Asia/Kolkata", ...o,
});
const starts = (e: ScheduleEvent, from: number, to: number) => expandEvents([{ id: "e", value: e, private: false, readOnly: false }], { start: from, end: to }).map((o) => new Date(o.value.start).toISOString().slice(0, 16));
const APRIL = [Date.UTC(2027, 3, 1), Date.UTC(2027, 3, 15)] as const;

type Form = Pick<typeof form, "draftOf" | "eventOf">;
const at = process.env.MINI_E2E_OLDER;
const written: Form = { draftOf: form.draftOf, eventOf: (d, host, known, base) => {
  const e = form.eventOf(d, host, known, base);
  if (!e) return null;
  const { where: _where, zone: _zone, ...known_ } = e;
  return known_;
} };
const forms: [string, () => Promise<Form>][] = [["as it is written out here", async () => written], ...(at ? [["of that day itself", () => import(/* @vite-ignore */ `${at}/apps/schedule/src/form.ts`) as Promise<Form>] as [string, () => Promise<Form>]] : [])];

describe.each(forms)("the form of an older Schedule, %s", (_, load) => {
  /** Ben saves it in New York, as he reads it. */
  const saves = async (raw: ReturnType<typeof shared>["raw"], change: Partial<form.Draft>) => {
    const { draftOf, eventOf } = await load(), e = raw.get("e")!.value;
    const next = inZone("America/New_York", () => eventOf({ ...draftOf(e, "everyone"), ...change }, e.host, [], e));
    await raw.update("e", next!);
  };

  it("does not take the place or the time zone off a repeating event for everybody else", async () => {
    const { raw, room } = shared();
    await room.update("e", standUp());
    await saves(raw, { title: "Weekly" });
    expect(raw.get("e")!.value).not.toHaveProperty("where");
    expect(room.get("e")!.value).toEqual(standUp({ title: "Weekly" }));
    // After the clocks changed in London it is still at 10:00 in Kolkata, for a page and for whoever reads the room without one.
    for (const e of [room.get("e")!.value, eventsHere(raw.entries())[0]!.value]) inZone("Europe/London", () => expect(starts(e, ...APRIL)).toEqual(["2027-04-06T04:30", "2027-04-13T04:30"]));
  });

  it("keeps whole days on their dates", async () => {
    const { raw, room } = shared(), day = inZone("Asia/Kolkata", () => ({ start: new Date(2027, 2, 10).getTime(), end: new Date(2027, 2, 11).getTime() }));
    const { repeat: _r, ...once } = standUp(day);
    await room.update("e", once);
    await saves(raw, { title: "Offsite" });
    inZone("America/New_York", () => expect(eventsHere(raw.entries())[0]!.value).toMatchObject({ title: "Offsite", where: "Room 4", start: new Date(2027, 2, 10).getTime(), end: new Date(2027, 2, 11).getTime() }));
  });

  it("gives an event that no longer repeats no zone, and one whose days the zone does not have none either", async () => {
    const { raw, room } = shared();
    await room.update("e", standUp());
    await saves(raw, { repeat: "none" });
    expect(room.get("e")!.value).not.toHaveProperty("zone");
    // Friday evening in New York is Saturday in Kolkata, where an event of every weekday cannot begin.
    await room.update("e", standUp());
    await saves(raw, { repeat: "weekdays", date: "2027-01-08", start: "20:00", end: "20:30" });
    inZone("America/New_York", () => { expect(eventProblem(raw.get("e")!.value)).toBeNull(); expect(room.get("e")!.value).toMatchObject({ repeat: "weekdays", where: "Room 4" }); expect(room.get("e")!.value).not.toHaveProperty("zone"); });
  });
});

type Model = Pick<typeof model, "expandEvents" | "skipDay">;
const models: [string, () => Promise<Model>][] = [["as this version counts them without the zone", async () => model], ...(at ? [["of that day itself", () => import(/* @vite-ignore */ `${at}/apps/schedule/src/model.ts`) as Promise<Model>] as [string, () => Promise<Model>]] : [])];
describe.each(models)("one date deleted in an older Schedule, with the days %s", (_, load) => {
  // [where Ben is, where the series keeps its clock, the Tuesday it begins, what his Schedule calls the second one]
  it.each([
    ["America/New_York", "Asia/Kolkata", Date.UTC(2027, 0, 5, 2, 30), "2027-01-11"],
    ["Europe/London", "Asia/Kolkata", Date.UTC(2027, 0, 5, 2, 30), "2027-01-12"],
    ["Asia/Kolkata", "America/New_York", Date.UTC(2027, 0, 5, 23, 0), "2027-01-13"],
  ])("in %s, of a series in %s, is that date for everybody, and no other", async (zone, clock, start, named) => {
    const { raw, room } = shared(), { expandEvents: list, skipDay } = await load(), week = 7 * 24 * 3_600_000, range = { start, end: start + 4 * week };
    await room.update("e", standUp({ zone: clock, start, end: start + 1_800_000, skipped: ["2027-01-19"] }));
    const e = raw.get("e")!.value, { zone: _zone, ...plain } = e;
    await raw.update("e", inZone(zone, () => {
      const second = list([{ id: "e", value: plain, private: false, readOnly: false }], range).find((o) => o.value.start === start + week)!;
      expect(second.day).toBe(named);
      return skipDay(e, second.day)!;
    }));
    const left = [start, start + 3 * week].map((ts) => new Date(ts).toISOString().slice(0, 16));
    for (const value of [room.get("e")!.value, eventsHere(raw.entries())[0]!.value]) expect(starts(value, range.start, range.end)).toEqual(left);
    // Saved here again, nothing more goes.
    await room.update("e", { ...room.get("e")!.value, title: "Weekly" });
    expect(starts(room.get("e")!.value, range.start, range.end)).toEqual(left);
    expect(raw.get("e")!.value.skipped).toContain(named);
  });
});

it("does not bring back a place that was taken off here, nor show the host as anything but a person", async () => {
  const { raw, room } = shared();
  await room.update("e", standUp());
  const { where: _where, ...without } = room.get("e")!.value;
  expect(without.host).toEqual(asha);
  await room.update("e", without);
  expect(room.get("e")!.value).toEqual(without);
  expect(raw.get("e")!.value.host).toEqual({ ...asha, zone: "Asia/Kolkata" });
});

it("is read where the day of the week is another one, though only its host still says the zone", async () => {
  // Monday at 8:00 in Kolkata is Sunday evening in New York.
  const { zone: _zone, ...e } = standUp({ repeat: "weekdays", start: Date.UTC(2027, 0, 4, 2, 30), end: Date.UTC(2027, 0, 4, 3, 0) });
  inZone("America/New_York", () => {
    expect(eventProblem(e)).not.toBeNull();
    expect(eventsHere([{ id: "e", value: { ...e, host: { ...asha, zone: "Asia/Kolkata" } } }])[0]?.value).toMatchObject({ zone: "Asia/Kolkata", host: asha });
  });
});

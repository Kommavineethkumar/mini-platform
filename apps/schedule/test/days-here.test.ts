// An event of whole days everyone sees is on the same dates for people in every time zone.
import { expect, it, vi } from "vitest";
import type { CollabRoom } from "@mini/sdk";
import { daysHere, daysKept, withDaysHere } from "../src/daysHere";
import { dayKey, expandEvents, type ScheduleEvent } from "../src/model";
import { replyId, turnoutOf, type Said } from "../src/replies";
import { isWholeDays, wholeSpan } from "../src/wholeDays";
import { storedEvents } from "../src/widgets";

const PLACES = ["Asia/Kolkata", "Europe/London", "America/New_York", "Australia/Lord_Howe", "Pacific/Apia", "America/Sao_Paulo"];
function inZone<T>(zone: string, run: () => T): T {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
}
const asha = { id: "u2", name: "Asha" }, ben = { id: "u3", name: "Ben" };
/** From `first` to `last`, whole days, as somebody's own Schedule makes it there. */
const offsite = (first = [2027, 2, 10], last = first, o: Partial<ScheduleEvent> = {}): ScheduleEvent =>
  ({ title: "Offsite", kind: "meeting", host: asha, attendees: [ben], ...wholeSpan(new Date(first[0] as number, first[1] as number, first[2]).getTime(), new Date(last[0] as number, last[1] as number, last[2]).getTime()), ...o });
const dates = (e: ScheduleEvent) => [dayKey(e.start), dayKey(e.end)];

it("is on the dates it was made on, wherever it is read", () => {
  // Over the change of the clocks in New York.
  const kept = inZone("Asia/Kolkata", () => daysKept(offsite([2027, 2, 10], [2027, 2, 16])));
  // Browsers still write the older name of this one.
  expect(kept.zone).toMatch(/^Asia\/(Kolkata|Calcutta)$/);
  for (const zone of PLACES) inZone(zone, () => {
    const here = daysHere(kept);
    expect(isWholeDays(here), zone).toBe(true);
    expect(dates(here), zone).toEqual(["2027-03-10", "2027-03-17"]);
    expect(here).not.toHaveProperty("zone");
    expect(storedEvents([{ id: "e", record: { value: kept, seq: 1 } }], false)[0]?.value, zone).toEqual(here);
  });
});

it("repeats on the same dates everywhere, without the ones that were taken out", () => {
  const kept = inZone("Pacific/Apia", () => daysKept(offsite([2027, 0, 31], [2027, 0, 31], { repeat: "monthly", until: "2027-05-31", skipped: ["2027-04-30"] })));
  for (const zone of PLACES) inZone(zone, () => {
    const on = expandEvents([{ id: "e", value: daysHere(kept), private: false, readOnly: false }], { start: Date.UTC(2027, 0, 1), end: Date.UTC(2028, 0, 1) });
    expect(on.map((o) => o.day), zone).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-05-31"]);
    expect(on.every((o) => isWholeDays(o.value)), zone).toBe(true);
  });
});

it("stays in the zone it was made in when somebody elsewhere changes it, so an older Mini there reads it as before", () => {
  const kept = inZone("Asia/Kolkata", () => daysKept(offsite()));
  inZone("America/New_York", () => {
    expect(daysKept({ ...daysHere(kept), title: "Offsite, Goa" }, kept)).toEqual({ ...kept, title: "Offsite, Goa" });
    const moved = daysKept({ ...daysHere(kept), ...wholeSpan(new Date(2027, 2, 14).getTime(), new Date(2027, 2, 14).getTime()) }, kept);
    expect([moved.zone, new Date(moved.start).toISOString()]).toEqual([kept.zone, "2027-03-13T18:30:00.000Z"]);
  });
});

it("leaves an event with hours, and whole days from before this, as they are", () => {
  const { zone: _zone, ...older } = inZone("Asia/Kolkata", () => daysKept(offsite()));
  const hours: ScheduleEvent = { ...older, start: Date.UTC(2027, 2, 10, 4, 30), end: Date.UTC(2027, 2, 10, 5, 30), repeat: "weekly", zone: "Asia/Kolkata" };
  inZone("America/New_York", () => {
    expect(daysHere(older)).toBe(older);
    expect(daysHere(hours)).toBe(hours);
    expect(daysKept(hours)).toBe(hours);
    expect(daysKept(older)).toBe(older);
  });
});

it("does not ask again because the answer came from another time zone, and does when the date changed", () => {
  const kept = inZone("Asia/Kolkata", () => daysKept(offsite()));
  const said = inZone("America/New_York", (): Said => { const e = daysHere(kept); return { id: replyId("e", dayKey(e.start), ben.id), eventId: "e", by: ben.id, seq: 1, pending: false, answer: "yes", start: e.start, of: e.start, name: "Ben" }; });
  inZone("Asia/Kolkata", () => {
    const changed = (e: ScheduleEvent) => turnoutOf({ event: e, day: dayKey(e.start), start: e.start, said: [said], me: asha }).people.find((p) => p.person.id === ben.id);
    expect(changed(daysHere(kept))).toMatchObject({ answer: "yes", changed: false });
    expect(changed(offsite([2027, 2, 11]))).toMatchObject({ answer: "yes", changed: true });
  });
});

it("is read and written that way through the room, and the same entry stays the same one", async () => {
  const kept = inZone("Asia/Kolkata", () => daysKept(offsite()));
  const rows = new Map([["e", { id: "e", value: kept, seq: 4, by: "u2", at: 0 }]]);
  const wrote = vi.fn();
  const raw = {
    get status() { return "live"; }, get: (id: string) => rows.get(id), entries: () => [...rows.values()],
    update: async (id: string, value: ScheduleEvent, o?: unknown) => { wrote(id, value, o); return { id, value, seq: 5, by: "u3", at: 0 }; },
    batch: async (ops: unknown) => { wrote(ops); },
  } as unknown as CollabRoom<ScheduleEvent, never>;
  const prior = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const room = withDaysHere(raw), e = room.get("e");
    expect(room.status).toBe("live");
    expect(e && dates(e.value)).toEqual(["2027-03-10", "2027-03-11"]);
    expect(room.entries()[0]).toBe(e);
    const saved = await room.update("e", { ...(e?.value as ScheduleEvent), title: "Trip" }, { ifSeq: 4 });
    expect(wrote).toHaveBeenLastCalledWith("e", { ...kept, title: "Trip", host: { ...asha, zone: kept.zone } }, { ifSeq: 4 });
    expect(dates(saved.value)).toEqual(["2027-03-10", "2027-03-11"]);
    await room.batch([{ op: "set", id: "new", value: offsite([2027, 3, 1]), ifSeq: 0 }, { op: "del", id: "e" }]);
    expect(wrote).toHaveBeenLastCalledWith([{ op: "set", id: "new", value: { ...offsite([2027, 3, 1]), zone: "America/New_York", host: { ...asha, zone: "America/New_York" } }, ifSeq: 0 }, { op: "del", id: "e" }]);
  } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
});

// The times of shared records for people in different time zones (sdk/types/recordTimes.ts, sdk/js/src/teamTimes.ts).
import { afterEach, describe, expect, it } from "vitest";
import { recordTimes, timesHere, writtenElsewhere } from "@mini/types/recordTimes";
import type { CollabEntry } from "@mini/types";
import type { CollabRoom } from "../src/collab";
import { CollabConflictError } from "../src/errors";
import type { RecordValue } from "../src/teamRecords";
import { onThisClock } from "../src/teamTimes";

const was = process.env.TZ, INDIA = "Asia/Kolkata", LONDON = "Europe/London";
afterEach(() => { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; });
const at = (zone: string) => { process.env.TZ = zone; };

describe("a time in a shared record", () => {
  it("is the same moment on everybody's clock, and the field itself stays as its writer had it", () => {
    at(INDIA);
    const kept = recordTimes().sent("a", { title: "Sign in fails", start: "2026-12-29T02:30", due: "2026-12-31" });
    expect(kept).toEqual({ title: "Sign in fails", start: "2026-12-29T02:30", "~at:start": "2026-12-29T02:30+05:30", due: "2026-12-31" });
    at(LONDON);
    expect(timesHere(kept)).toEqual({ title: "Sign in fails", start: "2026-12-28T21:00", due: "2026-12-31" });
    at("America/St_Johns");
    expect(timesHere(kept).start).toBe("2026-12-28T17:30");
  });
  it("says which times were written on another clock, as they stood there", () => {
    at(INDIA);
    const kept = recordTimes().sent("a", { title: "Sign in fails", start: "2026-12-29T02:30", end: "2026-12-29T03:00", due: "2026-12-31" });
    expect(writtenElsewhere(kept)).toBeNull();
    expect(writtenElsewhere({ title: "One", start: "2026-12-29T02:30" })).toBeNull();
    at(LONDON);
    expect(writtenElsewhere(kept)).toEqual({ start: "2026-12-29T02:30+05:30", end: "2026-12-29T03:00+05:30" });
    // Changed since by a Mini from before: nobody knows whose time that is.
    expect(writtenElsewhere({ ...kept, start: "2026-12-29T04:00" })).toEqual({ end: "2026-12-29T03:00+05:30" });
  });
  it("goes by the zone as it is on that day", () => {
    at(LONDON);
    const t = recordTimes();
    expect(t.sent("a", { x: "2026-01-05T09:00", y: "2026-07-05T09:00" })).toMatchObject({ "~at:x": "2026-01-05T09:00+00:00", "~at:y": "2026-07-05T09:00+01:00" });
    at("America/New_York");
    // The hour that is not there in spring, and a day that is not in the calendar, stay words.
    expect(t.sent("b", { x: "2026-03-08T02:30", y: "2026-02-31T09:00", z: "2026-13-01T09:00" })).toEqual({ x: "2026-03-08T02:30", y: "2026-02-31T09:00", z: "2026-13-01T09:00" });
  });
  it("goes back as it came when somebody elsewhere changes another field, and says their own zone when they change it", () => {
    at(INDIA);
    const raw = recordTimes().sent("a", { title: "One", start: "2026-12-29T02:30", end: null });
    at(LONDON);
    const tom = recordTimes(), seen = tom.here("a", raw);
    expect(tom.sent("a", { ...seen, title: "Two" })).toEqual({ ...raw, title: "Two" });
    expect(tom.sent("a", { ...seen, end: "2026-12-28T22:00" })).toEqual({ ...raw, end: "2026-12-28T22:00", "~at:end": "2026-12-28T22:00+00:00" });
    expect(tom.sent("a", { ...seen, start: "2026-12-28T20:00" })).toMatchObject({ start: "2026-12-28T20:00", "~at:start": "2026-12-28T20:00+00:00" });
    expect(tom.sent("a", { ...seen, start: null })).toEqual({ title: "One", start: null, end: null });
  });
  it("from before, or changed by a Mini from before, is read as it stands and is given no zone nobody knows", () => {
    at(LONDON);
    const t = recordTimes(), old = { start: "2026-12-29T02:30" };
    expect(t.here("a", old)).toBe(old);
    expect(t.sent("a", { ...old, title: "New" })).toEqual({ ...old, title: "New" });
    const later = { start: "2026-12-29T04:00", "~at:start": "2026-12-29T02:30+05:30" };
    expect(t.here("b", later)).toEqual({ start: "2026-12-29T04:00" });
    // What stands beside it counts for nothing, and goes back as it came: a save is no change to it.
    expect(t.sent("b", { start: "2026-12-29T04:00", done: true })).toEqual({ ...later, done: true });
    for (const odd of [5, "soon", "2026-12-29T02:30", "2026-12-29T02:30+99:99", null]) expect(timesHere({ start: "2026-12-29T02:30", "~at:start": odd })).toEqual(old);
  });
  it("can be changed again after a Mini from before changed, emptied or dropped it", () => {
    at(LONDON);
    const beside = { "~at:start": "2026-12-29T02:30+05:30" };
    for (const left of [{ start: "2026-12-29T04:00", ...beside }, { start: null, ...beside }, { start: "", ...beside }, { ...beside }]) {
      const t = recordTimes(), seen = t.here("a", left);
      expect(seen).not.toHaveProperty("~at:start");
      // What it was changed from is what the Portal has, so it takes the change for one and not for a clash.
      expect(t.sent("a", seen)).toEqual(left);
      expect(t.sent("a", { ...seen, title: "Two" })).toEqual({ ...left, title: "Two" });
      expect(t.sent("a", { ...seen, start: "2026-12-30T09:00" })).toEqual({ start: "2026-12-30T09:00", "~at:start": "2026-12-30T09:00+00:00" });
      expect(timesHere(t.sent("a", { ...seen, start: null }))).toEqual({ start: null });
    }
  });
  it("is given back the same object while nothing changed, so a page that compares draws nothing twice", () => {
    at(LONDON);
    const t = recordTimes(), raw = { start: "2026-12-29T02:30", "~at:start": "2026-12-29T02:30+05:30" };
    expect(t.here("a", raw)).toBe(t.here("a", raw));
  });
});

describe("the room of a table", () => {
  const raw = { title: "One", start: "2026-12-29T02:30", "~at:start": "2026-12-29T02:30+05:30" }, here = { title: "One", start: "2026-12-28T21:00" };
  const entry = (value: RecordValue): CollabEntry<RecordValue> => ({ id: "a", value, seq: 3, by: "ravi", at: 5 }) as CollabEntry<RecordValue>;
  function fake() {
    const calls: unknown[] = [], subs = new Map<string, (e: unknown) => void>();
    let refuse = false;
    const room = {
      status: "live", name: "k.t-x", get: () => entry(raw), entries: () => [entry(raw)], view: () => ({ entries: [entry(raw)], arrangement: {} }),
      update: async (...a: unknown[]) => { calls.push(a); if (refuse) throw new CollabConflictError(entry(raw)); return entry(a[1] as RecordValue); },
      batch: async (ops: unknown) => { calls.push(ops); }, remove: async function (this: unknown, id: string) { calls.push([this === room, id]); },
      waiting: () => [{ id: "a", op: "set", value: raw, was: raw, at: 1 }], unsent: () => [{ id: "a", op: "set", value: raw, code: "x", at: 1 }, { id: "k", op: "arr", value: raw, code: "x", at: 1 }],
      subscribe: (type: string, cb: (e: unknown) => void) => { subs.set(type, cb); return () => {}; },
    };
    return { room: onThisClock(room as unknown as CollabRoom<RecordValue, unknown>), calls, tell: (type: string, e: unknown) => subs.get(type)?.(e), refuse: () => { refuse = true; } };
  }
  it("shows and tells everything on this clock", () => {
    at(LONDON);
    const f = fake(), told: unknown[] = [];
    expect([f.room.status, f.room.get("a")?.value, f.room.entries()[0]?.value, f.room.view().entries[0]?.value]).toEqual(["live", here, here, here]);
    expect(f.room.waiting()[0]).toMatchObject({ value: here, was: here });
    expect([f.room.written("a"), f.room.abroad()]).toEqual([{ start: "2026-12-29T02:30+05:30" }, true]);
    at(INDIA);
    expect(fake().room.abroad()).toBe(false);
    at(LONDON);
    expect(f.room.unsent().map((w) => w.value)).toEqual([here, raw]);
    f.room.subscribe("change", (e) => told.push(e.entries[0]?.value));
    f.room.subscribe("conflict", (e) => told.push(e.mine, e.theirs.value));
    f.room.subscribe("refused", (e) => told.push(e.writes[0]?.value, e.writes[0]?.base));
    f.tell("change", { entries: [entry(raw)], removed: [] });
    f.tell("conflict", { id: "a", mine: raw, theirs: entry(raw) });
    f.tell("refused", { writes: [{ id: "a", op: "set", value: raw, base: raw }] });
    expect(told).toEqual([here, here, here, here, here]);
  });
  it("sends what nobody touched as it came, in what is changed and in what it was changed from", async () => {
    at(LONDON);
    const f = fake();
    f.room.entries();
    expect((await f.room.update("a", { ...here, title: "Two" }, { base: here })).value).toEqual({ ...here, title: "Two" });
    await f.room.batch([{ op: "set", id: "a", value: { ...here, title: "Three" }, base: here }, { op: "del", id: "b" }]);
    await f.room.remove("a");
    expect(f.calls).toEqual([["a", { ...raw, title: "Two" }, { base: raw }], [{ op: "set", id: "a", value: { ...raw, title: "Three" }, base: raw }, { op: "del", id: "b" }], [true, "a"]]);
    expect(f.room.sentAs("a", here)).toEqual(raw);
    f.refuse();
    await expect(f.room.update("a", here)).rejects.toMatchObject({ current: { value: here } });
  });
});

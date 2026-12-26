// Moving and calling off a meeting the person hosts: what is written, and everything that leaves it alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

// A Thursday, two in the afternoon.
const at = (day: number, h: number, m = 0) => new Date(2027, 0, day, h, m).getTime(), NOW = at(7, 14);
// biome-ignore lint/suspicious/noExplicitAny: read field by field
type Out = Record<string, any>;
const act = (id: string) => (p: FakePortal, input: unknown = {}): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)[id](input, p.ctx({}) as WorkerCtx);
const move = act("platform.team.meeting.move.v1"), cancel = act("platform.team.meeting.cancel.v1");
const ASHA = { id: "u_asha", name: "Asha" }, BEN = { id: "u_ben", name: "Ben" }, VIC = { id: "u_vic", name: "Vic" };
const event = (over: Out = {}) => ({ title: "Launch check", kind: "meeting", start: at(8, 10), end: at(8, 11), host: ASHA, attendees: [BEN, VIC], notes: "Bring the list.", ...over });
const put = (p: FakePortal, id: string, value: unknown) => { p.rooms.schedule ??= new Map(); p.rooms.schedule.set(id, { value, seq: 3, by: "u_asha", at: 1 }); };
const withOne = (over: Out = {}) => { const p = fakePortal({}); put(p, "e1", event(over)); return p; };
const IT = { event: "e1", title: "Launch check", to: ["Vic", "Ben"] }, OFF = { ...IT, start: "2027-01-08T10:00" };
const MOVE = { ...IT, was: "2027-01-08T10:00", start: "2027-01-08T15:30", minutes: 30 };

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("platform.team.meeting.move", () => {
  it("gives the meeting its new time, keeps the rest and says who moved it", async () => {
    const p = withOne();
    expect(await move(p, MOVE)).toEqual({ moved: true, title: "Launch check", was: "2027-01-08T10:00", start: "2027-01-08T15:30", end: "2027-01-08T16:00", to: ["Ben", "Vic"] });
    expect(p.rooms.schedule.get("e1")?.value).toEqual(event({ start: at(8, 15, 30), end: at(8, 16), notes: "Bring the list.\n\nMoved by Mini agent for Asha." }));
    // Moved again, the words stand there once. The meeting is not in its own way.
    await move(p, { ...MOVE, was: MOVE.start, start: "2027-01-08T15:45" });
    expect(p.rooms.schedule.get("e1")?.value).toMatchObject({ notes: "Bring the list.\n\nMoved by Mini agent for Asha." });
  });

  it("moves nothing when somebody is busy, unless the person wants it anyway", async () => {
    const p = withOne();
    put(p, "e2", event({ title: "Design review", start: at(8, 15), end: at(8, 16), host: VIC, attendees: [] }));
    await expect(move(p, MOVE)).rejects.toThrow(/Vic is busy then: .*Nothing was moved/);
    expect(p.sent).toEqual([]);
    expect(await move(p, { ...MOVE, anyway: true })).toMatchObject({ moved: true, note: expect.stringMatching(/Vic is busy then/) });
  });
});

describe("platform.team.meeting.cancel", () => {
  it("takes a meeting off, or one time of one that repeats", async () => {
    const p = withOne();
    expect(await cancel(p, OFF)).toEqual({ calledOff: true, title: "Launch check", start: "2027-01-08T10:00", to: ["Ben", "Vic"] });
    expect(p.rooms.schedule.has("e1")).toBe(false);
    const q = withOne({ repeat: "weekly" }), next = { ...OFF, start: "2027-01-15T10:00" };
    await expect(cancel(q, next)).rejects.toThrow(/repeats/);
    expect(await cancel(q, { ...next, onlyThisTime: true })).toMatchObject({ calledOff: true, start: "2027-01-15T10:00", onlyThisTime: true });
    expect(q.rooms.schedule.get("e1")?.value).toEqual(event({ repeat: "weekly", skipped: ["2027-01-15"] }));
    await expect(cancel(q, { ...next, onlyThisTime: true })).rejects.toThrow(/changed since/);
  });
});

it("leaves alone what the person did not set up, was not shown, or may not change", async () => {
  const cases: [Out, Out, RegExp][] = [
    [{ host: BEN, attendees: [ASHA, VIC] }, {}, /Ben set this meeting up/], [{ title: "Launch" }, {}, /changed since/], [{ start: at(8, 9) }, {}, /changed since/],
    [{ attendees: [BEN] }, {}, /Ben is on this meeting. Name all/], [{ attendees: [] }, {}, /Nobody else is on this event/], [{}, { event: "e9" }, /not on the Schedule/], [{}, { to: "Ben" }, /everybody on it/],
  ];
  for (const [over, input, words] of cases) {
    const p = withOne(over);
    await expect(move(p, { ...MOVE, ...input })).rejects.toThrow(words);
    await expect(cancel(p, { ...OFF, ...input })).rejects.toThrow(words);
    expect(p.sent).toEqual([]);
  }
  await expect(move(withOne({ repeat: "daily" }), MOVE)).rejects.toThrow(/moved in Schedule/);
  await expect(move(withOne(), { ...MOVE, start: MOVE.was, minutes: 60 })).rejects.toThrow(/at that time already/);
  await expect(cancel(withOne(), { ...OFF, onlyThisTime: true })).rejects.toThrow(/does not repeat/);
  await expect(move(withOne(), { ...MOVE, was: "2027-01-07T10:00" })).rejects.toThrow(/is over/);
  const p = fakePortal({ refuse: { "POST orgs/o1/collab": { status: 403, code: "forbidden", message: "No." } } });
  put(p, "e1", event());
  await expect(cancel(p, OFF)).rejects.toThrow("Asha may look here but not change it.");
});

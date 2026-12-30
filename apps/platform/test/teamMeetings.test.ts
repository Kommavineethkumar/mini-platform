// Meetings with the team and the person's answer to one: what waits for them, what is sent, and when nothing is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

// A Thursday, two in the afternoon.
const at = (day: number, h: number, m = 0) => new Date(2027, 0, day, h, m).getTime(), NOW = at(7, 14);
// biome-ignore lint/suspicious/noExplicitAny: read field by field
type Out = Record<string, any>;
const act = (id: string) => (p: FakePortal, input: unknown = {}, over: Partial<WorkerCtx> = {}): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)[id](input, p.ctx(over) as WorkerCtx);
const meetings = act("platform.team.meetings.v1"), answer = act("platform.team.meeting.answer.v1");
const ASHA = { id: "u_asha", name: "Asha" }, BEN = { id: "u_ben", name: "Ben" }, VIC = { id: "u_vic", name: "Vic" };
const event = (over: Out = {}) => ({ title: "Launch check", kind: "meeting", start: at(8, 10), end: at(8, 11), host: BEN, attendees: [ASHA, VIC], ...over });
const put = (p: FakePortal, room: string, id: string, value: unknown, by = "u_ben", seq = 1) => { p.rooms[room] ??= new Map(); p.rooms[room].set(id, { value, seq, by, at: 1 }); };
const said = (p: FakePortal, who: { id: string; name: string }, a: string, over: Out = {}, day = "2027-01-08") => put(p, "schedule-replies", `e1~${day}~${who.id}`, { answer: a, start: at(8, 10), of: at(8, 10), name: who.name, ...over }, who.id, 5);
const YES = { event: "e1", title: "Launch check", start: "2027-01-08T10:00", answer: "Coming" };
const withOne = (over: Out = {}) => { const p = fakePortal({}); put(p, "schedule", "e1", event(over)); return p; };

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("platform.team.meetings", () => {
  it("says who is coming and what waits for the person", async () => {
    const p = withOne({ notes: "Bring the list." });
    put(p, "schedule", "mine", event({ title: "Demo", start: at(9, 9), end: at(9, 10), host: ASHA, attendees: [BEN] }));
    put(p, "schedule", "alone", event({ title: "Focus", host: ASHA, attendees: [] }));
    put(p, "schedule", "theirs", event({ title: "Ben and Vic", attendees: [VIC] }));
    put(p, "schedule", "odd", { title: 7 });
    said(p, VIC, "maybe", { note: "On a train", via: "Claude" });
    const r = await meetings(p);
    expect(r).toMatchObject({ place: { kind: "project", name: "Launch" }, now: "2027-01-07T14:00", asks: 1, gaps: [], untrusted: { source: "your team" } });
    expect(r.meetings).toEqual([
      { event: "e1", title: "Launch check", start: "2027-01-08T10:00", end: "2027-01-08T11:00", host: "Ben", people: [{ name: "Ben", host: true }, { name: "Vic", answer: "Maybe", note: "On a train", via: "Claude" }], asks: true, note: "Bring the list." },
      { event: "mine", title: "Demo", start: "2027-01-09T09:00", end: "2027-01-09T10:00", host: "You", hosting: true, people: [{ name: "Ben" }] },
    ]);
    expect((await meetings(p, { show: "asks" })).meetings.map((m: Out) => m.event)).toEqual(["e1"]);
    expect((await meetings(p, { person: "Vic" })).meetings.map((m: Out) => m.event).sort()).toEqual(["e1", "theirs"]);
    expect(await meetings(p, { limit: 1 })).toMatchObject({ asks: 1, more: 1 });
    expect(p.sent).toEqual([]);
  });

  it("has the whole days of a teammate far away on their dates", async () => {
    // The 9th in Kiritimati, 14 hours ahead of UTC.
    const start = Date.UTC(2027, 0, 9) - 14 * 3_600_000, p = withOne({ start, end: start + 86_400_000, zone: "Pacific/Kiritimati" });
    expect((await meetings(p)).meetings[0]).toMatchObject({ start: "2027-01-09T00:00", end: "2027-01-10T00:00" });
  });

  it("asks again when the time changed, and claims nothing when the answers cannot be read", async () => {
    const p = withOne({ start: at(8, 15), end: at(8, 16) });
    said(p, ASHA, "yes");
    expect((await meetings(p)).meetings[0]).toMatchObject({ yours: "Coming", asks: true });
    const q = fakePortal({ refuse: { "schedule-replies": { status: 500, code: "internal", message: "No." } } });
    put(q, "schedule", "e1", event());
    const r = await meetings(q);
    expect(r).toMatchObject({ asks: 0, gaps: ["Who is coming could not be read just now."] });
    expect(r.meetings[0]).not.toHaveProperty("asks");
  });
});

describe("platform.team.meeting.answer", () => {
  it("writes the answer Schedule's own buttons write, marked with the agent", async () => {
    const p = withOne();
    expect(await answer(p, { ...YES, note: " 10 minutes  late " })).toEqual({ answered: true, title: "Launch check", start: "2027-01-08T10:00", answer: "Coming", host: "Ben" });
    expect(p.sent.map((s) => s.path)).toEqual(["orgs/o1/collab/project/p1/dev.mini.schedule/schedule-replies/ops"]);
    expect(p.rooms["schedule-replies"].get("e1~2027-01-08~u_asha")?.value).toEqual({ answer: "yes", start: at(8, 10), of: at(8, 10), name: "Asha", note: "10 minutes late", via: "Mini agent" });
    expect((await meetings(p, { show: "asks" })).meetings).toEqual([]);
    expect(await answer(p, { ...YES, note: "10 minutes late" })).toMatchObject({ already: true });
    expect(p.sent.length).toBe(1);
    expect(await answer(p, { ...YES, answer: "Cannot come" })).toMatchObject({ was: "Coming", answer: "Cannot come" });
  });

  it("answers one time of a repeating meeting", async () => {
    const p = withOne({ repeat: "weekly" });
    expect((await meetings(p, { show: "asks" })).meetings.map((m: Out) => [m.start, m.repeats])).toEqual([["2027-01-08T10:00", true], ["2027-01-15T10:00", true]]);
    await answer(p, { ...YES, start: "2027-01-15T10:00", answer: "Maybe" });
    expect([...p.rooms["schedule-replies"].keys()]).toEqual(["e1~2027-01-15~u_asha"]);
    expect((await meetings(p, { show: "asks" })).meetings.map((m: Out) => m.start)).toEqual(["2027-01-08T10:00"]);
  });

  it("replaces an answer from before the meeting moved to another day", async () => {
    const p = withOne({ start: at(11, 10), end: at(11, 11) });
    said(p, ASHA, "yes");
    await answer(p, { ...YES, start: "2027-01-11T10:00" });
    expect([...p.rooms["schedule-replies"].keys()]).toEqual(["e1~2027-01-11~u_asha"]);
  });

  it("sends nothing for a meeting that changed or is gone, or an answer nobody can give", async () => {
    const p = withOne();
    for (const [over, words] of [[{ title: "Launch" }, /changed since/], [{ start: "2027-01-08T11:00" }, /changed since/], [{ event: "e9" }, /not on the Schedule/], [{ start: "2027-01-07T10:00" }, /is over/], [{ answer: "yes" }, /must be one of Coming, Maybe, Cannot come/], [{ answer: "constructor" }, /must be one of/], [{ note: "x".repeat(81) }, /at most 80/]] as const)
      await expect(answer(p, { ...YES, ...over })).rejects.toThrow(words);
    expect(p.sent).toEqual([]);
    const q = fakePortal({ refuse: { "POST orgs/o1/collab": { status: 403, code: "forbidden", message: "No." } } });
    put(q, "schedule", "e1", event());
    await expect(answer(q, YES)).rejects.toThrow("Asha may look here but not change it.");
  });
});

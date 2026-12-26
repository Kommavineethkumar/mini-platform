// When the person and teammates could meet, and the invitation: what the times go by, and when nothing is sent.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { aboutId, aboutValue } from "@mini/types/aboutPeople";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

// A Thursday, two in the afternoon.
const at = (day: number, h: number, m = 0) => new Date(2027, 0, day, h, m).getTime(), NOW = at(7, 14);
// biome-ignore lint/suspicious/noExplicitAny: read field by field
type Out = Record<string, any>;
const act = (id: string) => (p: FakePortal, input: unknown = {}, over: Partial<WorkerCtx> = {}): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)[id](input, p.ctx(over) as WorkerCtx);
const times = act("platform.team.times.v1"), invite = act("platform.team.meeting.invite.v1");
const event = (who: string, name: string, start: number, end: number, title = "Design review") => ({ title, kind: "meeting", start, end, host: { id: who, name }, attendees: [] });
const put = (p: FakePortal, room: string, id: string, value: unknown) => { p.rooms[room] ??= new Map(); p.rooms[room].set(id, { value, seq: 1, by: "u_ben", at: 1 }); };
const MEET = { to: ["Ben"], title: "Launch check", start: "2027-01-08T10:00", minutes: 30 };

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("platform.team.times", () => {
  it("says when nobody is busy, what it goes by and what is not known", async () => {
    const p = fakePortal({});
    put(p, "schedule", "e1", event("u_ben", "Ben", at(7, 14), at(7, 18)));
    const r = await times(p, { people: ["Ben", "Nobody", "Sam"], minutes: 45 });
    expect(r.times[0]).toEqual({ start: "2027-01-08T08:00", end: "2027-01-08T08:45" });
    expect(r).toMatchObject({ minutes: 45, people: [{ name: "Ben" }], notHere: ["Nobody"], gaps: [expect.stringMatching(/2 people here are called Sam/)], untrusted: { source: "your team" } });
    expect(r.goesBy).toMatch(/Goes by the events on this schedule/);
    expect(p.sent).toEqual([]);
    expect((await times(p, { people: ["Vic"], from: "2027-01-12" })).times[0].start).toBe("2027-01-12T08:00");
    expect((await times(p, { people: ["Vic"] })).goesBy).toMatch(/No event here names Vic/);
  });

  it("keeps to the hours people wrote, and leaves out whoever is away with somebody covering", async () => {
    const p = fakePortal({ status: [["u_ben", { v: 1, text: "Away", at: 1, until: at(12, 0), day: "2027-01-12", cover: { id: "u_vic", name: "Vic" } }]] });
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    p.rooms.about = new Map([[aboutId("u_ben"), { value: aboutValue({ does: "", reach: "", note: "", hours: { from: 13 * 60, to: 17 * 60, zone } }, "Ben"), seq: 1, by: "u_ben", at: 1 }]]);
    const r = await times(p, { people: ["Ben"] });
    expect(r.people).toEqual([{ name: "Ben", status: { text: "Away", until: "2027-01-12" }, away: true }]);
    expect(r.times[0].start).toBe("2027-01-12T13:00");
    expect(r.times.every((t: Out) => t.start.slice(11) >= "13:00")).toBe(true);
  });

  it("refuses what it cannot look for, and goes on without what cannot be read", async () => {
    const p = fakePortal({ refuse: { "schedule-busy": { status: 500, code: "internal", message: "No." } } });
    for (const [input, words] of [[{ people: ["Asha"] }, /somebody other than Asha/], [{ people: ["Nobody"] }, /Nobody here is called Nobody/], [{ people: ["Ben"], minutes: 5 }, /minutes/], [{ people: ["Ben"], from: "soon" }, /from must be a day/]] as const)
      await expect(times(p, input)).rejects.toThrow(words);
    expect((await times(p, { people: ["Ben"] })).gaps).toEqual(["The busy times people share could not be read just now."]);
  });
});

describe("platform.team.meeting.invite", () => {
  it("puts one event on the place's Schedule, marked with the agent", async () => {
    const p = fakePortal({}), r = await invite(p, { ...MEET, note: "Bring the list." });
    expect(r).toEqual({ invited: true, event: expect.any(String), title: "Launch check", start: "2027-01-08T10:00", end: "2027-01-08T10:30", to: ["Ben"] });
    expect(p.sent.map((s) => s.path)).toEqual(["orgs/o1/collab/project/p1/dev.mini.schedule/schedule/ops"]);
    expect(p.rooms.schedule.get(r.event)?.value).toEqual({ title: "Launch check", kind: "meeting", start: at(8, 10), end: at(8, 10, 30), host: { id: "u_asha", name: "Asha" }, attendees: [{ id: "u_ben", name: "Ben" }], notes: "Bring the list.\n\nAdded by Mini agent for Asha." });
    expect(await invite(p, MEET)).toEqual({ ...r, already: true });
    expect(p.sent.length).toBe(1);
  });

  it("sends nothing when somebody is busy or away then, unless that is known", async () => {
    const p = fakePortal({ status: [["u_vic", { v: 1, text: "Away", at: 1, until: at(12, 0), day: "2027-01-12", cover: { id: "u_ben", name: "Ben" } }]] });
    put(p, "schedule", "e1", event("u_ben", "Ben", at(8, 9), at(8, 11)));
    await expect(invite(p, { ...MEET, to: ["Ben", "Vic"] })).rejects.toMatchObject({ code: "conflict", message: expect.stringMatching(/Vic is away until 2027-01-12T00:00\. Ben is busy then: Design review\. Nothing was sent/) });
    expect(p.sent).toEqual([]);
    expect(await invite(p, { ...MEET, anyway: true })).toMatchObject({ invited: true, note: "Ben is busy then: Design review." });
  });

  it("refuses what is over, unclear or for somebody who would not see it", async () => {
    const p = fakePortal({});
    for (const [over, words] of [[{ start: "2027-01-07T13:00" }, /is over/], [{ start: "2027-02-30T10:00" }, /like 2026-12-28T14:00/], [{ start: "2027-01-08T10:00Z" }, /own clock/], [{ start: "2029-01-08T10:00" }, /days ahead/], [{ title: " " }, /title/], [{ to: ["Asha"] }, /is the host/], [{ to: [] }, /1 to 8/], [{ to: ["Sam"] }, /2 people here are called Sam/]] as const)
      await expect(invite(p, { ...MEET, ...over })).rejects.toThrow(words);
    await expect(invite(fakePortal({ refuse: { "POST orgs/o1/collab": { status: 403, code: "forbidden", message: "No." } } }), MEET)).rejects.toThrow("Asha may look here but not change it.");
    expect(p.sent).toEqual([]);
  });
});

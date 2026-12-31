// Moving an event, or taking it off, from outside the screen (schedule.event.change.v1, schedule.event.remove.v1): which events can be
// named, what stays when only a part is asked for, what the answer gives away, and the way back. Plain functions with a fake room.
import { CollabConflictError } from "@mini/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Before, type BeforeStore, type ChangeRoom, addedWayBack, bindChanger, changeAsked, planWayBack, putBackAsked, readBefore, removeAsked, runChange, runRemove } from "../src/askedChange";
import { UNDO_ACTION, bindUndoer, createAsked, eventFromAsk, fromRefused, runUndo } from "../src/askedEvent";
import type { Person, ScheduleEvent } from "../src/model";
import type { Origin } from "../src/origin";

const at = (day: number, hour = 0, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const NOW = at(5, 9, 30), TRIPS = "dev.mini.trips";
const me: Person = { id: "u1", name: "Rico" };
const trip: Origin = { app: TRIPS, title: "Goa", back: { view: "main", params: { trip: "t1" } } };
const goa: ScheduleEvent = { title: "Goa", kind: "meeting", start: at(12), end: at(17), host: me, attendees: [], from: trip };
const dentist: ScheduleEvent = { title: "Dentist", kind: "meeting", start: at(6, 15), end: at(6, 16), host: me, attendees: [], notes: "Bring the card" };

function room(rows: Record<string, ScheduleEvent>) {
  const held = new Map(Object.entries(rows).map(([id, value], i) => [id, { id, value, seq: i + 1, by: "u1", at: 0 }]));
  let seq = held.size;
  const meet = (id: string, ifSeq: number | undefined) => { if (ifSeq !== undefined && ifSeq !== (held.get(id)?.seq ?? 0)) throw new CollabConflictError({ id, value: held.get(id)?.value, seq: 0, by: "u1", at: 0 }); };
  return {
    held, value: (id: string) => held.get(id)?.value,
    entries: () => [...held.values()],
    update: vi.fn(async (id: string, value: ScheduleEvent, o?: { ifSeq?: number }) => { meet(id, o?.ifSeq); const e = { id, value, seq: ++seq, by: "u1", at: 0 }; held.set(id, e); return e; }),
    remove: vi.fn(async (id: string, o?: { ifSeq?: number }) => { meet(id, o?.ifSeq); held.delete(id); }),
  } satisfies ChangeRoom & Record<string, unknown>;
}
function store(): BeforeStore & { all: Before[] } {
  const s = { all: [] as Before[], read: async () => readBefore(JSON.parse(JSON.stringify(s.all))), write: async (all: Before[]) => { s.all = all; } };
  return s;
}
const person = { app: null, reads: true }, assistant = { app: null, reads: false };
const change = (r: ChangeRoom, input: unknown, by = person, s: BeforeStore = store()) => changeAsked(input, by, r, s, NOW);

describe("adding whole days for a thing in another app", () => {
  const ask = { title: "Goa", date: "2024-02-12", until: "2024-02-16", from: { app: TRIPS, title: "Goa", view: "main", params: { trip: "t1" } } };
  it("makes one event from midnight to midnight that knows the way back", () => {
    expect(eventFromAsk(ask, NOW, me)).toEqual({ value: goa });
    expect(eventFromAsk({ title: "Day off", date: "2024-02-12", until: "2024-02-12" }, NOW, me)).toMatchObject({ value: { start: at(12), end: at(13) } });
    // Days that are on now can be written down; ones that are over cannot.
    expect(eventFromAsk({ ...ask, date: "2024-02-03", until: "2024-02-05" }, NOW, me)).toMatchObject({ value: { start: at(3), end: at(6) } });
    expect(eventFromAsk({ ...ask, date: "2024-02-01", until: "2024-02-04" }, NOW, me)).toEqual({ message: "Those days have already passed." });
  });
  it("says what is wrong in plain words", () => {
    expect(eventFromAsk({ ...ask, until: "2024-02-11" }, NOW, me)).toMatchObject({ message: expect.stringContaining("before the first day") });
    expect(eventFromAsk({ ...ask, until: "2024-02-26" }, NOW, me)).toMatchObject({ message: expect.stringContaining("at most 14 days") });
    expect(eventFromAsk({ ...ask, until: "2024-02-25" }, NOW, me)).toHaveProperty("value");
    expect(eventFromAsk({ ...ask, time: "09:00" }, NOW, me)).toMatchObject({ message: expect.stringContaining("not both") });
    expect(eventFromAsk({ title: "Goa", date: "2024-02-12" }, NOW, me)).toMatchObject({ message: expect.stringContaining("last day as until") });
    for (const from of [{ app: TRIPS, title: "Goa" }, { app: TRIPS, title: "Goa", view: "main", params: {} }, "Trips", { ...ask.from, app: "no app!" }]) expect(eventFromAsk({ ...ask, from }, NOW, me)).toMatchObject({ message: expect.stringContaining("Say which app") });
  });
  it("lets an app speak for its own things alone", () => {
    expect(fromRefused(ask, { kind: "app", appId: TRIPS })).toBeNull();
    expect(fromRefused(ask, { kind: "app", appId: "dev.mini.notes" })).toContain("its own things");
    for (const actor of [{ kind: "user" }, { kind: "agent" }]) expect(fromRefused(ask, actor)).toBeNull();
  });
});

describe("changing one", () => {
  it("keeps what the ask leaves out: the length, the time, the notes, the way back", async () => {
    const r = room({ goa, dentist });
    expect(await change(r, { id: "goa", date: "2024-02-19" })).toMatchObject({ changed: true, title: "Goa", start: "2024-02-19T00:00", until: "2024-02-23" });
    expect(r.value("goa")).toEqual({ ...goa, start: at(19), end: at(24) });
    expect(await change(r, { id: "goa", until: "2024-02-21" })).toMatchObject({ start: "2024-02-19T00:00", until: "2024-02-21" });
    expect(await change(r, { id: "dentist", date: "2024-02-08" })).toMatchObject({ start: "2024-02-08T15:00", end: "2024-02-08T16:00" });
    expect(await change(r, { id: "me:dentist", time: "09:15", title: "Dentist, upstairs" })).toMatchObject({ title: "Dentist, upstairs", start: "2024-02-08T09:15", end: "2024-02-08T10:15" });
    expect(r.value("dentist")?.notes).toBe("Bring the card");
    await change(r, { id: "dentist", notes: "" });
    expect(r.value("dentist")).not.toHaveProperty("notes");
    // An hour that becomes a whole day, and back.
    expect(await change(r, { id: "dentist", until: "2024-02-08" })).toMatchObject({ until: "2024-02-08" });
    expect(await change(r, { id: "dentist", minutes: 30 })).toMatchObject({ changed: false, message: expect.stringContaining("Give the time") });
    expect(await change(r, { id: "dentist", time: "10:00" })).toMatchObject({ start: "2024-02-08T10:00", end: "2024-02-08T10:30" });
  });
  it("writes nothing when nothing changes, or when it cannot be so", async () => {
    const r = room({ goa });
    expect(await change(r, { id: "goa", date: "2024-02-12", until: "2024-02-16" })).toMatchObject({ changed: false, message: "It is like that already." });
    for (const bad of [{ date: "2024-01-01" }, { date: "soon" }, { until: "2024-02-01" }, { title: " " }, { until: "2024-02-20", time: "09:00" }]) expect(await change(r, { id: "goa", ...bad }), JSON.stringify(bad)).toMatchObject({ changed: false, message: expect.any(String) });
    expect(r.update).not.toHaveBeenCalled();
  });
  it("leaves events with other people, live ones and series to the person", async () => {
    const r = room({ team: { ...dentist, attendees: [{ id: "u2", name: "Sam" }] }, live: { ...dentist, live: true }, gym: { ...dentist, repeat: "weekly" } });
    for (const id of ["team", "live"]) for (const run of [change(r, { id, date: "2024-02-09" }), removeAsked({ id }, null, r, store())]) expect(await run).toMatchObject({ message: expect.stringContaining("Other people") });
    for (const run of [change(r, { id: "gym@2024-02-06", date: "2024-02-09" }), removeAsked({ id: "gym" }, null, r, store())]) expect(await run).toMatchObject({ message: expect.stringContaining("repeats") });
    expect(r.held.size).toBe(3);
  });
  it("an app reaches only the events of its own things", async () => {
    const r = room({ goa, dentist });
    expect(await changeAsked({ id: "goa", date: "2024-02-13" }, { app: TRIPS, reads: false }, r, store(), NOW)).toMatchObject({ changed: true });
    expect(await changeAsked({ id: "dentist", date: "2024-02-13" }, { app: TRIPS, reads: false }, r, store(), NOW)).toMatchObject({ changed: false, message: expect.stringContaining("not among") });
    expect(await removeAsked({ id: "goa" }, "dev.mini.notes", r, store())).toMatchObject({ removed: false });
  });
  it("is for another thing of the same app when that is asked, with everything else as the person has it", async () => {
    const r = room({ goa: { ...goa, title: "Goa, out of office", notes: "Ask Vic to water the plants" } }), s = store(), had = r.value("goa");
    const from = { app: TRIPS, title: "Goa", view: "main", params: { trip: "t2" } }, asks = { app: TRIPS, reads: false };
    const { undo, ...said } = await changeAsked({ id: "goa", from }, asks, r, s, NOW);
    expect(said).toMatchObject({ changed: true, id: "goa", until: "2024-02-16" });
    expect(r.value("goa")).toEqual({ ...had, from: { ...trip, back: { view: "main", params: { trip: "t2" } } } });
    expect(await changeAsked({ id: "goa", from }, asks, r, s, NOW)).toMatchObject({ changed: false, message: "It is like that already." });
    for (const bad of ["t2", { ...from, params: {} }, { ...from, app: "no app!" }]) expect(await changeAsked({ id: "goa", from: bad }, asks, r, s, NOW)).toMatchObject({ changed: false, message: expect.stringContaining("which app") });
    expect(await putBackAsked(undo?.input, TRIPS, r, s)).toMatchObject({ removed: true });
    expect(r.value("goa")).toEqual(had);
  });
  it("tells an assistant that may not read the event none of its words", async () => {
    const r = room({ dentist }), s = store();
    const moved = await change(r, { id: "dentist", date: "2024-02-08" }, assistant, s), gone = await removeAsked({ id: "dentist" }, null, r, s);
    expect(moved.changed && gone.removed).toBe(true);
    expect(JSON.stringify([moved, gone])).not.toMatch(/Dentist|card/);
    expect(await change(room({ dentist }), { id: "dentist", title: "Doctor" }, assistant)).toMatchObject({ title: "Doctor" });
  });
  it("gives way to a change made meanwhile", async () => {
    const r = room({ goa }), stale = r.entries();
    await r.update("goa", { ...goa, title: "Goa with Sam" });
    expect(await change({ ...r, entries: () => stale }, { id: "goa", date: "2024-02-19" })).toMatchObject({ changed: false, message: expect.stringContaining("changed just now") });
    expect(r.value("goa")?.title).toBe("Goa with Sam");
  });
});

describe("the way back", () => {
  it("puts a changed event and a removed one back exactly, once", async () => {
    const r = room({ goa, dentist }), s = store();
    const { undo } = await change(r, { id: "dentist", date: "2024-02-08", notes: "", title: "x" }, person, s);
    expect(undo).toMatchObject({ action: UNDO_ACTION, input: { id: "dentist", version: 3 } });
    expect(await putBackAsked(undo?.input, null, r, s)).toMatchObject({ removed: true });
    expect(r.value("dentist")).toEqual(dentist);
    expect(await putBackAsked(undo?.input, null, r, s)).toBeNull();
    const gone = await removeAsked({ id: "goa" }, null, r, s);
    expect(r.value("goa")).toBeUndefined();
    expect(await putBackAsked(gone.undo?.input, null, r, s)).toMatchObject({ removed: true });
    expect(r.value("goa")).toEqual(goa);
  });
  it("leaves an event that changed since, and is not another app's to use", async () => {
    const r = room({ goa }), s = store();
    const { undo } = await change(r, { id: "goa", date: "2024-02-19" }, person, s);
    expect(await putBackAsked(undo?.input, "dev.mini.notes", r, s)).toBeNull();
    await r.update("goa", { ...goa, title: "Goa with Sam" });
    expect(await putBackAsked(undo?.input, null, r, s)).toMatchObject({ removed: false, message: expect.stringContaining("changed just now") });
  });
  it("several changes to one event are taken back one after the other, the last one first, and none of them twice", async () => {
    const r = room({ goa }), s = store(), undos = [];
    undos.push((await change(r, { id: "goa", date: "2024-02-19" }, person, s)).undo);
    undos.push((await change(r, { id: "goa", title: "Goa with Sam" }, person, s)).undo);
    undos.push((await removeAsked({ id: "goa" }, null, r, s)).undo);
    const [moved, named, gone] = undos.map((u) => u?.input), put = (input: unknown) => putBackAsked(input, null, r, s);
    expect(await put(named)).toMatchObject({ removed: false });
    expect(await put(gone)).toMatchObject({ removed: true });
    expect(await put(gone)).toBeNull();
    expect(r.value("goa")).toMatchObject({ title: "Goa with Sam", start: at(19) });
    expect(await put(moved)).toMatchObject({ removed: false });
    expect(await put(named)).toMatchObject({ removed: true });
    expect(await put(moved)).toMatchObject({ removed: true });
    expect(r.value("goa")).toEqual(goa);
    expect(await put(moved)).toBeNull();
    expect(s.all).toHaveLength(3);
  });
  it("a change made in between keeps the ones before it from being put back", async () => {
    const r = room({ goa }), s = store(), first = await change(r, { id: "goa", date: "2024-02-19" }, person, s), second = await change(r, { id: "goa", title: "Goa with Sam" }, person, s);
    await putBackAsked(second.undo?.input, null, r, s);
    await r.update("goa", { ...goa, title: "Mine" });
    expect(await putBackAsked(first.undo?.input, null, r, s)).toMatchObject({ removed: false });
    expect(r.value("goa")?.title).toBe("Mine");
  });
  it("a device that cannot keep it offers none, and the change stands", async () => {
    const r = room({ goa });
    const said = await change(r, { id: "goa", date: "2024-02-19" }, person, { read: async () => { throw new Error("locked"); }, write: async () => {} });
    expect([said.changed, said.undo, r.value("goa")?.start]).toEqual([true, undefined, at(19)]);
  });
  it("an assistant may use a way back it was given, through the same action", async () => {
    const asked = vi.fn(async () => ({ removed: true }));
    bindUndoer(asked);
    expect(await runUndo({ id: "goa", version: 2 }, { kind: "agent" }, 100, 10, "run_1")).toEqual({ removed: true });
    expect(asked).toHaveBeenCalledWith({ id: "goa", version: 2 }, undefined);
    bindUndoer(null);
  });
});

describe("asked before the screen is ready", () => {
  afterEach(() => bindChanger(null));
  it("waits for it, says who asks, and never throws", async () => {
    expect(await runChange({ id: "goa" }, { kind: "user" }, undefined, 20, 5)).toMatchObject({ changed: false, message: expect.stringContaining("still opening") });
    const change = vi.fn(async () => ({ changed: true })), remove = vi.fn(async () => { throw new Error("secret /Users/me"); });
    setTimeout(() => bindChanger({ change, remove }), 10);
    await runChange({ id: "a" }, { kind: "user" }, undefined, 500, 5);
    await runChange({ id: "b" }, { kind: "agent", appId: "dev.mini.agent" }, "run_1", 500, 5);
    await runChange({ id: "c" }, { kind: "app", appId: TRIPS }, undefined, 500, 5);
    expect(change.mock.calls).toEqual([[{ id: "a" }, null, true], [{ id: "b" }, null, false], [{ id: "c" }, TRIPS, false]]);
    expect(await runRemove({ id: "a" }, { kind: "user" }, undefined, 100, 5)).toEqual({ removed: false, message: "Could not take that event off your schedule. Try again." });
  });
});

describe("taking back what an assistant added", () => {
  const add = async (r: ReturnType<typeof room>, s: BeforeStore) => addedWayBack(await createAsked({ title: "Dentist", date: "2024-02-12", time: "09:00" }, {
    me, now: NOW, remindersOn: true, newId: () => "new1", inScope: () => true, roomFor: () => r, plan: { hasPrivate: true, privateReadOnly: false, scopeKind: "personal", roomReadOnly: false },
  }), s);
  it("takes the event off again, once, and only that one", async () => {
    const r = room({}), s = store(), made = await add(r, s);
    expect(made).toMatchObject({ created: true, undo: { action: "schedule.event.undo.v1", input: { id: "new1" }, title: "Take it off your schedule" } });
    expect(await putBackAsked({ ...made.undo!.input, id: "e1" }, null, r, s)).toBeNull();
    expect(await putBackAsked(made.undo!.input, null, r, s)).toMatchObject({ removed: true });
    expect(r.value("new1")).toBeUndefined();
    expect(await putBackAsked(made.undo!.input, null, r, s)).toBeNull();
  });
  it("takes it off for the person's Undo in a chat, which the Agent's app asks for, and for no other app", async () => {
    const r = room({}), s = store(), made = await add(r, s);
    expect(await putBackAsked(made.undo!.input, "dev.mini.notes", r, s)).toBeNull();
    expect(await putBackAsked(made.undo!.input, "dev.mini.agent", r, s)).toMatchObject({ removed: true });
    expect(r.value("new1")).toBeUndefined();
  });
  it("takes it off after a change to it was taken back", async () => {
    const r = room({}), s = store(), made = await add(r, s), moved = await change(r, { id: "new1", date: "2024-02-13" }, person, s);
    expect(await putBackAsked(moved.undo?.input, null, r, s)).toMatchObject({ removed: true });
    expect(await putBackAsked(made.undo!.input, null, r, s)).toMatchObject({ removed: true });
    expect(r.entries()).toEqual([]);
  });
  it("leaves it once the person has changed it", async () => {
    const r = room({}), s = store(), made = await add(r, s);
    await r.update("new1", { ...r.value("new1")!, title: "Dentist, bring the card" });
    expect(await putBackAsked(made.undo!.input, null, r, s)).toMatchObject({ removed: false });
    expect(r.value("new1")?.title).toBe("Dentist, bring the card");
  });
  it("names no way back for an event that was there already", async () => {
    const r = room({}), s = store();
    await add(r, s);
    expect(await add(r, s)).not.toHaveProperty("undo");
  });
});

describe("several changes to one event", () => {
  const undone = async (r: ChangeRoom, s: BeforeStore, u: { input: unknown } | undefined) => { const out = await putBackAsked(u?.input, null, r, s); expect(out).toMatchObject({ removed: true }); return out?.undo; };
  it("go back newest first, and are made again the other way", async () => {
    const r = room({ dentist }), s = store(), stands = [r.value("dentist")], undos: ({ input: unknown } | undefined)[] = [];
    for (const ask of [{ date: "2024-02-08" }, { time: "17:00", notes: "" }]) { undos.unshift((await change(r, { id: "dentist", ...ask }, person, s)).undo); stands.push(r.value("dentist")); }
    undos.unshift((await removeAsked({ id: "dentist" }, null, r, s)).undo); stands.push(undefined);
    const again: typeof undos = [];
    for (const [i, u] of undos.entries()) { again.unshift(await undone(r, s, u)); expect(r.value("dentist")).toEqual(stands[2 - i]); }
    for (const [i, u] of again.entries()) { await undone(r, s, u); expect(r.value("dentist")).toEqual(stands[i + 1]); }
    // The first ways back still hold after that.
    for (const u of undos) await undone(r, s, u);
    expect(r.value("dentist")).toEqual(dentist);
  });
  it("are left alone once the person changed it", async () => {
    const r = room({ dentist }), s = store(), first = await change(r, { id: "dentist", date: "2024-02-08" }, person, s), second = await change(r, { id: "dentist", time: "17:00" }, person, s);
    expect(await putBackAsked(first.undo?.input, null, r, s)).toMatchObject({ removed: false });
    const again = await undone(r, s, second.undo);
    await r.update("dentist", { ...dentist, title: "Mine" });
    expect(await putBackAsked(again?.input, null, r, s)).toMatchObject({ removed: false });
    expect(await putBackAsked(first.undo?.input, null, r, s)).toMatchObject({ removed: false });
    expect(r.value("dentist")?.title).toBe("Mine");
  });
});

it("takes a day plan back as one, but for a block that was moved since", async () => {
  const r = room({ moved: { ...dentist, title: "Slides" }, off: { ...dentist, title: "Call" } }), s = store();
  const before = { moved: r.value("moved") as ScheduleEvent, off: r.value("off") as ScheduleEvent }, after = { ...before.moved, start: at(6, 17), end: at(6, 18) };
  const report = await r.update("new", { ...dentist, title: "Report" }), slides = await r.update("moved", after);
  await r.remove("off");
  const { undo } = await planWayBack([
    { id: "new", before: null, after: report.value, ifSeq: 0, seq: report.seq }, { id: "moved", before: before.moved, after, ifSeq: 1, seq: slides.seq }, { id: "off", before: before.off, after: null, ifSeq: 2, seq: 0 },
  ], s);
  const back = await putBackAsked(undo?.input, null, r, s);
  expect([back?.removed, back?.message, r.value("new"), r.value("moved"), r.value("off")]).toEqual([true, undefined, undefined, before.moved, before.off]);
  expect(await putBackAsked(back?.undo?.input, null, r, s)).toMatchObject({ removed: true });
  expect([r.value("new")?.title, r.value("moved"), r.value("off")]).toEqual(["Report", after, undefined]);
  await r.update("moved", { ...after, start: at(6, 19), end: at(6, 20) });
  expect(await putBackAsked(undo?.input, null, r, s)).toMatchObject({ removed: true, leftCount: 1, text: "1 block was changed since, so it was left as it is. The rest is as it was before the plan." });
  expect([r.value("new"), r.value("moved")?.start, r.value("off")]).toEqual([undefined, at(6, 19), before.off]);
});

describe("one that is on now", () => {
  // It is half past nine, and this began at nine.
  const call: ScheduleEvent = { title: "Call", kind: "meeting", start: at(5, 9), end: at(5, 10), host: me, attendees: [] };
  it("goes on for longer or ends sooner, though its start has passed", async () => {
    for (const [ask, end] of [[{ minutes: 90 }, at(5, 10, 30)], [{ minutes: 30 }, at(5, 9, 30)], [{ date: "2024-02-05", time: "09:00", minutes: 75 }, at(5, 10, 15)]] as const) {
      const r = room({ a: call });
      expect(await change(r, { id: "a", ...ask })).toMatchObject({ changed: true, start: "2024-02-05T09:00" });
      expect(r.value("a")).toMatchObject({ start: call.start, end });
    }
  });
  it("still does not move to a time that has passed, and one that is over stays", async () => {
    const r = room({ a: call, b: { ...call, start: at(5, 8), end: at(5, 9) } });
    for (const ask of [{ id: "a", time: "08:00" }, { id: "a", date: "2024-02-04" }, { id: "b", minutes: 120 }]) expect(await change(r, ask)).toEqual({ changed: false, message: "That time has already passed." });
    expect(await change(r, { id: "a", minutes: 2 })).toEqual({ changed: false, message: "An event lasts at least 5 minutes." });
  });
});

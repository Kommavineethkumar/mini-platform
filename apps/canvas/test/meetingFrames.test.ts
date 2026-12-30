// @vitest-environment happy-dom
// A board for a meeting (meetingFrames.ts): what Schedule may send, one frame however many press, and whose time is shown.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRoom } from "@mini/sdk";
import {
  AGENDA_MAX, agendaLines, ASK_LASTS, dayOf, eventParams, framesOf, freshTimes, lastTime, MAKING_MS, meetingLab, meetingLink, meetingOps, meetingProblem, MEETINGS_ROOM, meetingSize, meetingView,
  OFFLINE, onlyMine, openMeeting, readMeetingAsk, SECTIONS, spanFor, whenSaid, madeSaid, type Meeting, type MeetingEntry, type MeetingRoom, type MeetingValue, type OpenMeeting,
} from "../src/meetingFrames";
import { buildTree, type BoxShape, type Doc, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { fakeCollab, relay, teamScope } from "./teamNet";
import { createCollabRoom } from "../../../sdk/js/src/collab";
import { fakeCollabHost, fakePortal, teamScope as memberOf } from "../../../sdk/js/test/harness";

const at = (d: number, h: number, m = 0) => new Date(2027, 0, d, h, m).getTime();
const START = at(14, 15), END = at(14, 16), NOW = at(10, 9);
const sent = (over: object = {}) => ({ v: 1, key: "e1", title: "Weekly planning", start: START, end: END, ...over });
const read = (over: object = {}, when: unknown = NOW) => readMeetingAsk({ meeting: sent(over), at: when }, NOW);

describe("what Schedule sends", () => {
  it("is read field by field, and anything else is left out", () => {
    expect(read({ people: ["Asha"], link: "https://x", agenda: "- One\n2. Two" })).toEqual({ key: "e1", title: "Weekly planning", start: START, end: END, agenda: ["One", "Two"], more: 0, at: NOW });
    expect(read({ key: "s@2027-01-14", series: "s" })).toMatchObject({ key: "s@2027-01-14", series: "s" });
    expect(read({ title: "  " })?.title).toBe("Meeting");
    expect(read({ title: `a\u202eb\n${"x".repeat(300)}` })?.title).toMatch(/^a b x{115}…$/);
  });
  it("is dropped when it is old, or not in shape", () => {
    expect(read({}, NOW - ASK_LASTS - 1)).toBeNull();
    for (const when of [null, "now", Number.NaN]) expect(read({}, when)).toBeNull();
    for (const bad of [{ v: 2 }, { key: "" }, { key: "a b" }, { key: "x".repeat(300) }, { key: 4 }, { series: "s" }, { key: "s@tomorrow", series: "s" }, { title: 3 }, { start: "1" }, { end: START - 1 }, { start: Infinity }]) expect(read(bad), JSON.stringify(bad)).toBeNull();
    for (const p of [null, [], {}, { meeting: [] }, "x"]) expect(readMeetingAsk(p, NOW)).toBeNull();
  });
  it("makes notes of the lines there are, without marks, headings and bare addresses, and counts the rest", () => {
    expect(agendaLines("Agenda:\n\n* Budget\n[ ] Hiring\nhttps://meet.example/abc\n# Later\n1) Offsite")).toEqual({ lines: ["Budget", "Hiring", "Offsite"], more: 0 });
    const { lines, more } = agendaLines(Array.from({ length: 12 }, (_, i) => `Point ${i}`).join("\n"));
    expect([lines.length, more]).toEqual([AGENDA_MAX, 4]);
    expect(madeSaid({ agenda: lines, more })).toBe("The first 8 of 12 lines from the event are in it as sticky notes.");
    expect(agendaLines("y".repeat(900)).lines[0]).toHaveLength(200);
  });
  it("knows an Only me event, and a switch that is on", () => {
    expect([onlyMine({ key: "me:e1" }), onlyMine({ key: "e1" })]).toEqual([true, false]);
    expect([true, "true", undefined].map((labsBoardTime) => meetingLab({ labsBoardTime }))).toEqual([true, false, false]);
  });
});

describe("the frame", () => {
  const doc: Doc = new Map(), tree = buildTree(doc);
  const make = (agenda: string[]) => { let n = 0; return meetingOps({ title: "Weekly planning", agenda }, { doc, tree, middle: { x: 0, y: 0 }, nextId: () => `a:${++n}` as ShapeId }); };
  it("is named after the meeting and holds its four places, with a note for each line, none over another", () => {
    for (const n of [0, 1, 3, 4, 8]) {
      const agenda = Array.from({ length: n }, (_, i) => (i % 2 ? "Short" : "A longer point that runs over several lines of a sticky note, as people write them, and then goes on for a bit"));
      const { ops, frame, start } = make(agenda), shapes = ops.map((o) => (o.op === "create" ? { id: o.id, ...(o.shape as BoxShape) } : null)).filter((x) => x !== null);
      expect(shapes).toHaveLength(meetingSize(agenda).shapes);
      expect(shapes[0]).toMatchObject({ id: frame, kind: "frame", text: "Weekly planning", w: meetingSize(agenda).w, h: meetingSize(agenda).h, parent: { id: "root" } });
      const inside = (id: string) => shapes.filter((s) => s.parent.id === id);
      expect(inside(frame).map((s) => s.text)).toEqual([...SECTIONS]);
      const talk = inside(frame)[0];
      expect(inside(talk?.id ?? "").map((s) => s.text)).toEqual(n ? agenda : [undefined]);
      // The first words go under Notes, or to what to talk about when there is nothing there yet.
      const first = shapes.find((s) => s.id === start);
      expect([first?.kind, first?.text, first?.parent.id]).toEqual(["sticky", undefined, inside(frame)[n ? 1 : 0]?.id]);
      for (const s of shapes.slice(1)) {
        const p = shapes.find((x) => x.id === s.parent.id) as (typeof shapes)[number];
        expect(s.x >= 0 && s.y >= 0 && s.x + s.w <= p.w && s.y + s.h <= p.h, `${s.text} in ${p.text}`).toBe(true);
        for (const o of inside(p.id)) if (o.id !== s.id) expect(s.x + s.w <= o.x || o.x + o.w <= s.x || s.y + s.h <= o.y || o.y + o.h <= s.y).toBe(true);
      }
    }
  });
});

describe("where the board goes", () => {
  const make = (agenda: string[]) => { let n = 0; const doc: Doc = new Map(); return meetingOps({ title: "T", agenda }, { doc, tree: buildTree(doc), middle: { x: 0, y: 0 }, nextId: () => `a:${++n}` as ShapeId }); };
  const view = (agenda: string[], w: number, start = true) => {
    const m = make(agenda);
    const l = new Layout(new Map(m.ops.flatMap((o) => (o.op === "create" ? [[o.id, o.shape] as const] : []))));
    return { ...m, l, see: meetingView(l, m.frame, { w, h: 720, zoomMin: 0.1 }, start ? m.start : undefined) };
  };
  it("shows it whole where it reads, with the first note open", () => {
    const { l, frame, start, see } = view(["One"], 1280), b = l.bounds(frame) as { x: number; w: number };
    expect(see.type).toBe(start);
    expect(see.vp && see.vp.x < b.x && see.vp.x + 1280 / see.vp.zoom > b.x + b.w).toBe(true);
  });
  it("shows the left place in a narrow window, and types only into what is in view", () => {
    const some = view(["One"], 420), none = view([], 420);
    expect(some.see.vp?.zoom).toBeGreaterThan(0.7);
    expect([some.see.type, none.see.type]).toEqual([null, none.start]);
    expect(view([], 1280, false).see.type).toBeNull();
    expect(view([], 0).see).toEqual({ vp: null, type: null });
  });
});

const link = (over: object = {}) => ({ kind: "meeting", key: "e1", title: "Weekly planning", start: START, end: END, name: "Ben", state: "made", frame: "b:1", ...over }) as MeetingValue;
describe("the link", () => {
  it("is kept only whole, and under its own meeting", () => {
    const ok = (v: object, id = meetingLink("e1")) => meetingProblem(id, link(v)) === null;
    expect(ok({})).toBe(true);
    expect(ok({ state: "making", frame: undefined })).toBe(true);
    expect(ok({ key: "s@2027-01-14", series: "s" }, meetingLink("s@2027-01-14"))).toBe(true);
    for (const bad of [{ key: "e2" }, { kind: "task" }, { title: "" }, { title: "x".repeat(121) }, { start: "x" }, { end: START - 1 }, { frame: "" }, { frame: undefined }, { state: "gone" }, { name: undefined }, { series: "s" }]) expect(ok(bad), JSON.stringify(bad)).toBe(false);
  });
  it("leads to the last time before that still has its frame", () => {
    const one = (d: number, frame: string, series = "s"): MeetingEntry => ({ id: "", seq: 1, by: "u", at: 1, value: link({ key: `${series}@2027-01-0${d}`, series, start: at(d, 9), end: at(d, 10), frame }) });
    const all = framesOf([one(1, "a:1"), one(2, "a:2"), one(3, "x:3"), one(3, "b:3", "other"), one(5, "a:5"), one(8, "a:8")], (id) => id !== "x:3");
    const now = all.find((m) => m.frame === "a:5");
    expect(now && lastTime(all, now)?.frame).toBe("a:2");
    expect(all[0] && lastTime(all, all[0])).toBeUndefined();
    expect(lastTime(all, { key: "e1", title: "", start: at(9, 9), end: at(9, 9), frame: "x" as ShapeId })).toBeUndefined();
  });
});

// ------------------------------------------------------------------ two people

describe("opening one", () => {
  let net: ReturnType<typeof relay>, frames: Set<string>, made: string[], now: number;
  const ask: Meeting = { key: "e1", title: "Weekly planning", start: START, end: END };
  const rooms: CollabRoom<MeetingValue, never>[] = [];
  const person = async (id: string, name: string, over: Partial<OpenMeeting> = {}) => {
    const room = await fakeCollab(teamScope("member", { id, name }), net).collab.room<MeetingValue, never>(MEETINGS_ROOM, { validate: meetingProblem, presenceMs: 0, notifySetConfirmation: true });
    rooms.push(room);
    return (more: Partial<OpenMeeting> = {}) => openMeeting({
      room: room as MeetingRoom, ask, me: id, name, canEdit: true, has: (f) => frames.has(f), current: () => true, now: () => now, wait: () => new Promise((r) => setTimeout(r, 1)),
      make: async () => { await new Promise((r) => setTimeout(r, 5)); const frame = `${id}:${made.length + 1}` as ShapeId; made.push(frame); frames.add(frame); return { frame }; },
      unmake: (f) => { frames.delete(f); }, ...over, ...more,
    });
  };
  const kept = () => net.room(MEETINGS_ROOM).entries.get(meetingLink("e1")) as { value?: MeetingValue & { frame?: string }; tomb?: true } | undefined;
  beforeEach(() => { for (const r of rooms.splice(0)) r.close(); net = relay(); frames = new Set(); made = []; now = 2; });

  it("makes one frame when two people press at the same moment, and brings both to it", async () => {
    const [asha, ben] = [await person("asha", "Asha"), await person("ben", "Ben")];
    const both = await Promise.all([asha(), ben()]);
    expect(made).toHaveLength(1);
    expect(both.map((o) => o.is).sort()).toEqual(["made", "there"]);
    expect(new Set(both.map((o) => "frame" in o && o.frame))).toEqual(new Set(made));
    expect(kept()?.value).toMatchObject({ state: "made", frame: made[0], key: "e1" });
    // What everyone can read of it: no line of what to talk about, and nobody but who made it.
    expect(Object.keys(kept()?.value ?? {}).sort()).toEqual(["end", "frame", "key", "kind", "name", "start", "state", "title"]);
  });

  it("finds it again, and makes another only once it was deleted", async () => {
    const [asha, ben] = [await person("asha", "Asha"), await person("ben", "Ben")];
    await asha();
    expect(await ben()).toEqual({ is: "there", frame: made[0] });
    frames.clear();
    // Its maker knows at once; a teammate waits a moment, since a new frame can still be on its way.
    expect(await asha()).toEqual({ is: "made", frame: made[1] });
    frames.clear(); now += MAKING_MS;
    expect(await ben()).toEqual({ is: "made", frame: made[2] });
    expect(kept()?.value?.frame).toBe(made[2]);
  });

  it("takes its own frame off again when someone else was named first", async () => {
    const [asha, ben] = [await person("asha", "Asha"), await person("ben", "Ben")];
    // Asha's Mini stalls in the middle for longer than the meeting stays taken.
    const slow = asha({ make: async () => { now += MAKING_MS + 1; expect(await ben()).toMatchObject({ is: "made" }); frames.add("asha:9"); return { frame: "asha:9" as ShapeId }; } });
    expect(await slow).toEqual({ is: "there", frame: made[0] });
    expect([...frames]).toEqual(made);
  });

  it("says who is making it when that takes long, and takes over after a while", async () => {
    const [asha, ben] = [await person("asha", "Asha"), await person("ben", "Ben")];
    await rooms[0]?.update(meetingLink("e1"), { ...ask, kind: "meeting", name: "Asha", state: "making" });
    expect(await ben()).toEqual({ is: "busy", name: "Asha" });
    now += MAKING_MS;
    expect(await ben()).toMatchObject({ is: "made" });
    expect(await asha()).toMatchObject({ is: "there" });
  });

  it("frees the meeting when the board does not take the frame, or the person left", async () => {
    const asha = await person("asha", "Asha");
    expect(await asha({ make: async () => ({ why: "Full." }) })).toEqual({ is: "refused", why: "Full." });
    expect(kept()?.tomb).toBe(true);
    let looks = 0;
    expect(await asha({ current: () => ++looks < 2 })).toEqual({ is: "gone" });
    expect(kept()?.tomb).toBe(true);
    expect(await asha()).toMatchObject({ is: "made" });
  });

  it("makes nothing offline, or for someone who may only look, who is still brought to one that is there", async () => {
    const [asha, vic] = [await person("asha", "Asha"), await person("vic", "Vic", { canEdit: false })];
    expect(await vic()).toEqual({ is: "none" });
    net.room(MEETINGS_ROOM).status("offline");
    expect(await asha()).toEqual({ is: "refused", why: OFFLINE });
    net.room(MEETINGS_ROOM).status("live");
    await vi.waitFor(async () => expect(await asha()).toMatchObject({ is: "made" }));
    expect(await vic({ ask: { ...ask, title: "Other", start: START + 1, end: END } })).toMatchObject({ is: "there" });
    expect(kept()?.value).toMatchObject({ title: "Weekly planning", start: START });
  });

  it("keeps the time and title in step when the event was changed, and finds a time of a series from another time zone", async () => {
    const asha = await person("asha", "Asha"), series = { ...ask, key: "s@2027-01-14", series: "s" };
    await asha();
    await asha({ ask: { ...ask, title: "Planning", start: START + 3_600_000, end: END + 3_600_000 } });
    await vi.waitFor(() => expect(kept()?.value).toMatchObject({ title: "Planning", start: START + 3_600_000, frame: made[0] }));
    await asha({ ask: series });
    expect(await asha({ ask: { ...series, key: "s@2027-01-15" } })).toEqual({ is: "there", frame: made[1] });
    expect(await asha({ ask: { ...series, key: "s@2027-01-15", start: START + 86_400_000, end: END + 86_400_000 } })).toMatchObject({ is: "made" });
  });
});

describe("its time in Schedule", () => {
  const stamp = (d: number, h: number) => `2027-01-${d}T${String(h).padStart(2, "0")}:00`;
  const one: Meeting = { key: "e1", title: "T", start: START, end: END }, weekly: Meeting = { key: "s@2027-01-14", series: "s", title: "S", start: START, end: END };
  const event = (over: object = {}) => ({ id: "e1", title: "T", start: stamp(15, 9), end: stamp(15, 10), day: "2027-01-15", ...over });
  it("is taken from the same event only", () => {
    expect(freshTimes({ events: [event()] }, [one, weekly])).toEqual(new Map([["e1", { start: at(15, 9), end: at(15, 10), was: START }]]));
    expect(freshTimes({ events: [event({ id: "s", repeats: "weekly", start: stamp(14, 17), end: stamp(14, 18), day: "2027-01-14" })] }, [one, weekly]).get(weekly.key)?.start).toBe(at(14, 17));
    for (const bad of [{ id: undefined, busy: true }, { private: true }, { repeats: "weekly" }, { start: "soon" }, { end: stamp(14, 9) }, { id: "s", repeats: "weekly" }]) expect(freshTimes({ events: [event(bad)] }, [one, weekly]).size, JSON.stringify(bad)).toBe(0);
    for (const odd of [null, {}, { events: "x" }, { events: [null, 3] }]) expect(freshTimes(odd, [one]).size).toBe(0);
  });
  it("does not guess for someone whose day is another", () => {
    const abroad = { ...weekly, key: "s@2027-01-15" };
    expect(freshTimes({ events: [event({ id: "s", repeats: "daily" })] }, [abroad]).size).toBe(0);
  });
  it("follows a repeating meeting that keeps the clock of another place, whose day is another one here", () => {
    // Early on the 15th where it is held is the evening of the 14th here, and it was moved to an hour later since.
    const theirs: Meeting = { key: "s@2027-01-15", series: "s", title: "S", start: at(14, 18), end: at(14, 19) };
    const answer = { events: [event({ id: "s", repeats: "daily", start: stamp(14, 19), end: stamp(14, 20), day: "2027-01-15" })] };
    const now = freshTimes(answer, [theirs]).get(theirs.key);
    expect(now).toEqual({ start: at(14, 19), end: at(14, 20), was: at(14, 18), opens: "2027-01-15" });
    expect(eventParams({ ...theirs, start: at(14, 19), opens: "2027-01-15" })).toEqual({ eventId: "s", day: "2027-01-15" });
  });
  it("is asked for the days ahead, at most 31, and not for meetings that are over", () => {
    expect(spanFor([one], NOW)).toEqual({ from: "2027-01-10", to: "2027-02-09" });
    expect(spanFor([{ start: new Date(2027, 5, 1, 9).getTime() }], NOW)).toMatchObject({ from: "2027-06-01", to: "2027-07-01" });
    expect(spanFor([{ start: at(9, 9) }], NOW)).toBeNull();
    expect(spanFor([], NOW)).toBeNull();
  });
  it("opens the stored event on the day it is on for the person who presses", () => {
    expect(eventParams(weekly)).toEqual({ eventId: "s", day: "2027-01-14" });
    expect(eventParams({ ...one, key: "me:e1", start: at(15, 0) })).toEqual({ eventId: "e1", day: "2027-01-15" });
    expect(dayOf(at(3, 23))).toBe("2027-01-03");
  });
  it("is said with the day first, without a clock for whole days, and with the year when it is far", () => {
    expect(whenSaid(one, NOW)).toMatch(/^Thu, Jan 14, 3:00.PM$/);
    expect(whenSaid({ start: at(14, 0), end: at(15, 0) }, NOW)).toBe("Thu, Jan 14");
    expect(whenSaid(one, new Date(2028, 0, 1).getTime())).toMatch(/2027/);
  });
});

describe("when the connection goes just as it is pressed", () => {
  it("makes no frame, and leaves the one a teammate made meanwhile for the meeting", async () => {
    const portal = fakePortal(), h = fakeCollabHost(memberOf("member"), { request: portal.request }), id = meetingLink("e1");
    const open = () => createCollabRoom<MeetingValue>(h.host, MEETINGS_ROOM, { validate: meetingProblem, presenceMs: 0 });
    const mine = await open(), theirs = { kind: "meeting", key: "e1", title: "Weekly planning", start: START, end: END, name: "Ben", state: "made", frame: "ben:1" };
    const make = vi.fn();
    portal.up = false;
    expect(await openMeeting({ room: mine as unknown as MeetingRoom, ask: { key: "e1", title: "Weekly planning", start: START, end: END }, me: "usr_me", name: "Asha", canEdit: true, has: () => false, current: () => true, make, unmake: () => {} })).toEqual({ is: "refused", why: OFFLINE });
    expect(make).not.toHaveBeenCalled();
    portal.up = true;
    portal.set(id, theirs);
    mine.close();
    // The next look at the room sends what still waited here.
    const again = await open();
    await new Promise((r) => setTimeout(r, 30));
    expect(portal.entries[id]).toMatchObject({ value: theirs, by: "usr_other" });
    again.close();
  });
});

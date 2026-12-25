// What came of a meeting: what counts, which time of an event it stays with, what goes, and the words of it. Pure.
import { describe, expect, it } from "vitest";
import { MAKING_MS, abandoned, isEmpty, leftNews, leftProblem, lineProblem, looseOf, outcomeId, pointOf, readLeft, staleLeft, stepId, summaryText, taskId, type Outcome, type Step } from "../src/cameOfIt";
import { MINUTE, addDays, dayKey, type Person, type ScheduleEvent } from "../src/model";
import { makeTask, taskInput, taskSince, type StepRoom } from "../src/stepTask";
import { KEEP_DAYS, KEEP_LEFT_DAYS, homesOf, lastTime, linkId, pointId, readTalk, staleTalk, talkProblem, tickId, type Point, type TalkEntry } from "../src/talk";
import { dayToOpen } from "../src/sharedEvent";
import { createCollabRoom } from "../../../sdk/js/src/collab";
import { fakeCollabHost, fakePortal, teamScope as memberOf } from "../../../sdk/js/test/harness";

const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const asha: Person = { id: "u1", name: "Asha" }, ben: Person = { id: "u2", name: "Ben" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Planning", kind: "meeting", start: at(6, 10), end: at(6, 11), host: asha, attendees: [ben], ...o });
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
let seq = 0;
const entry = (id: string, value: unknown, by = "u1", o: Partial<TalkEntry> = {}): TalkEntry => ({ id, value, by, seq: ++seq, at: at(6, 10), ...o });
const place = { event: "e", start: at(6, 10), of: at(6, 10) };
const pid = (n: number, who = asha) => pointId(key(n), who.id);
const point = (n: number, o: Partial<Point> = {}, who = asha) => entry(pid(n, who), { text: `Point ${n}`, ...place, at: n * 1000, name: who.name, ...o }, who.id);
const outcome = (n: number, o: Partial<Outcome> = {}, by = "u1", start = o.start ?? place.start) =>
  entry(outcomeId(pid(n), start), { text: `Outcome ${n}`, ...place, at: n * 1000, name: "Asha", about: `Point ${n}`, ...o }, by);
const step = (n: number, o: Partial<Step> = {}, by = ben, id = ben.id) => entry(stepId(key(n), id), { text: `Step ${n}`, ...place, at: n * 1000, name: by.name, who: ben, ...o }, by.id);
const NOW = at(6, 12);
const left = (all: TalkEntry[], events = new Map([["e", event()]]), day = at(6, 10), id = "e", now = NOW) => readLeft(all, homesOf(all, events), new Map(), now)(id, dayKey(day));

describe("what counts", () => {
  it("an outcome is anyone's to put right, and says whose words it holds now", () => {
    const [d] = left([outcome(1, { name: "Ben" }, "u2")]).outcomes;
    expect(d).toMatchObject({ point: pid(1), text: "Outcome 1", about: "Point 1", by: "u2", name: "Ben" });
    expect(pointOf(outcomeId(pid(1), at(6, 10)))).toBe(pid(1));
  });
  it("a step is its author's: one written under another person's id is nobody's", () => {
    expect(left([step(1), step(2, {}, asha, ben.id)]).steps.map((s) => s.text)).toEqual(["Step 1"]);
  });
  it("drops what is malformed", () => {
    const good = outcome(1);
    for (const o of [{ text: "" }, { text: "x".repeat(201) }, { start: 1.5 }, { about: "" }, { name: 4 }]) expect(leftProblem(good.id, { ...good.value as object, ...o })).toBeTruthy();
    const s = step(1);
    for (const o of [{ who: null }, { who: { id: "", name: "x" } }, { due: "soon" }, { due: "2024-02-31" }]) expect(leftProblem(s.id, { ...s.value as object, ...o })).toBeTruthy();
    expect(leftProblem("o~nope", good.value)).toBeTruthy();
    expect(leftProblem(taskId(s.id), { state: "made", name: "Ben" })).toBeTruthy();
    expect(isEmpty(left([entry(good.id, null), entry(s.id, "x"), entry("o~x", {})]))).toBe(true);
  });
  it("means nothing to a Schedule from before, which leaves it alone", () => {
    const mine = [outcome(1), step(1, {}, asha, asha.id), entry(taskId(stepId(key(1), asha.id)), { state: "making", name: "Asha" })], events = new Map([["e", event()]]);
    for (const e of mine) expect(talkProblem(e.id, e.value)).toBeTruthy();
    expect(readTalk([point(1), ...mine], events).all.map((p) => p.text)).toEqual(["Point 1"]);
    expect(staleTalk(mine, "u1", at(6, 10) + 400 * 1440 * MINUTE, events, () => true)).toEqual([]);
  });
  it("a task that was started and never finished is free again", () => {
    const s = step(1), making = entry(taskId(s.id), { state: "making", name: "Asha" }, "u1", { at: NOW });
    const task = (now: number) => left([s, making], undefined, undefined, undefined, now).steps[0]?.task;
    expect(task(NOW + 1000)).toEqual({ state: "making", name: "Asha" });
    expect(task(NOW + MAKING_MS + 1)).toBeNull();
    expect(abandoned(entry("k~", { state: "made", task: "t", name: "" }), NOW + 1e9)).toBe(false);
    expect(left([s, entry(taskId(s.id), { state: "made", task: "t1", name: "Asha" })]).steps[0]?.task).toEqual({ state: "made", id: "t1" });
  });
});

describe("which time of the event", () => {
  const weekly = event({ repeat: "weekly" }), next = addDays(at(6, 0), 7) + 600 * MINUTE;
  it("each date keeps its own, also for a point that was brought on", () => {
    const all = [point(1), outcome(1), outcome(1, { text: "Later", start: next })], events = new Map([["e", weekly]]);
    expect(left(all, events).outcomes.map((o) => o.text)).toEqual(["Outcome 1"]);
    expect(left(all, events, next).outcomes.map((o) => o.text)).toEqual(["Later"]);
  });
  it("follows an event that moves and a date that was changed alone", () => {
    const moved = new Map([["e", event({ start: at(8, 15), end: at(8, 16) })]]);
    expect(left([outcome(1), step(1)], moved, at(8, 15))).toMatchObject({ outcomes: [{ text: "Outcome 1" }], steps: [{ text: "Step 1" }] });
    const events = new Map([["e", event({ repeat: "weekly", skipped: [dayKey(next)] })], ["n", event({ start: at(15, 16), end: at(15, 17) })]]);
    const all = [step(1, { start: next }), entry(linkId("n"), { event: "e", start: next, of: at(6, 10) })];
    expect(left(all, events, at(15, 16), "n").steps).toHaveLength(1);
  });
  it("goes with every later date when those became a series of their own, and stays for the ones before", () => {
    const after = addDays(at(6, 0), 14) + 600 * MINUTE, own = event({ repeat: "weekly", start: at(13, 16), end: at(13, 17) });
    const events = new Map([["e", event({ repeat: "weekly", count: 1 })], ["n", own]]);
    const all = [outcome(1), step(2, { start: next }), outcome(3, { start: after }), entry(linkId("n"), { event: "e", start: next, of: at(6, 10), onwards: true })];
    expect(left(all, events).outcomes.map((o) => o.text)).toEqual(["Outcome 1"]);
    expect(left(all, events, at(13, 16), "n").steps.map((s) => s.text)).toEqual(["Step 2"]);
    expect(left(all, events, at(20, 16), "n").outcomes.map((o) => o.text)).toEqual(["Outcome 3"]);
    // Before the split: whether there is anything to take along from a date on.
    const read = readLeft(all.slice(0, 3), homesOf(all.slice(0, 3), new Map([["e", weekly]])), new Map(), NOW);
    expect([at(6, 10), next, after, addDays(after, 7)].map((d) => read.from("e", dayKey(d)))).toEqual([true, true, true, false]);
    expect(read.from("other", dayKey(at(6, 10)))).toBe(false);
  });
  it("an outcome closes its point, so the next time is not asked to talk about it again", () => {
    const all = [point(1), entry(tickId(pid(1)), { done: true }), outcome(1), point(2)], events = new Map([["e", weekly]]);
    const m = { event: "e", day: dayKey(next), start: next, end: next + 60 * MINUTE };
    expect(lastTime(readTalk(all, events), m, events, at(8, 9))?.points.map((p) => p.text)).toEqual(["Point 2"]);
  });
});

describe("what goes", () => {
  const events = new Map([["e", event()]]), DAY = 1440 * MINUTE;
  const stale = (all: TalkEntry[], now: number, there = events, exists = (id: string) => there.has(id)) => staleLeft(all, "u1", now, homesOf(all, there), exists);
  it("outlives its point, then goes too, and only this person's", () => {
    const all = [point(1), outcome(1), outcome(2, {}, "u2"), step(1)];
    expect(staleTalk(all, "u1", at(6, 10) + (KEEP_DAYS + 1) * DAY, events, () => true)).toEqual([pid(1)]);
    expect(stale(all, at(6, 10) + (KEEP_DAYS + 1) * DAY)).toEqual([]);
    expect(stale(all, at(6, 10) + (KEEP_LEFT_DAYS + 1) * DAY)).toEqual([outcome(1).id]);
  });
  it("goes with its event, but not when this copy only cannot read it; and a task with its step", () => {
    expect(stale([outcome(1)], NOW, new Map())).toHaveLength(1);
    expect(stale([outcome(1)], NOW, new Map(), () => true)).toEqual([]);
    expect(stale([entry(taskId(stepId(key(9), "u2")), { state: "made", task: "t", name: "Asha" })], NOW)).toHaveLength(1);
  });
});

describe("the words", () => {
  it("reads as plain text in the order it is shown", () => {
    const all = [point(1), point(2), point(3), entry(tickId(pid(2)), { done: true }), outcome(1, { text: "Ship on Monday" }), outcome(7, { text: "Keep the name", about: undefined } as never), outcome(8, { text: "Two of them", about: "Rooms" }), step(1, { text: "Send the notes", due: "2024-02-09" }), step(2, { who: { id: "name:dana", name: "Dana" } })];
    // Undefined never comes out of the room.
    const here = all.map((e) => ({ ...e, value: JSON.parse(JSON.stringify(e.value)) }));
    const events = new Map([["e", event()]]), points = readTalk(here, events).of("e", dayKey(at(6, 10))), l = left(here);
    expect(looseOf(l.outcomes, points).map((d) => d.text)).toEqual(["Keep the name", "Two of them"]);
    const text = summaryText({ title: "Planning", when: "Tue, Feb 6", points, left: l, over: true });
    expect(text).toBe([
      "Planning\nTue, Feb 6",
      "What came of it\n- Point 1\n  Ship on Monday\n- Keep the name\n- Rooms\n  Two of them",
      "Next steps\n- Send the notes (Ben, by Fri, Feb 9)\n- Step 2 (Dana)",
      "Still open\n- Point 3",
    ].join("\n\n"));
    expect(summaryText({ title: "Planning", when: "Tue, Feb 6", points, left: l, over: false })).not.toContain("Still open");
  });
  it("says what someone else wrote, and nothing about yourself", () => {
    const before = left([outcome(1)]), all = [outcome(1, { text: "No, Tuesday" }, "u2"), step(1, { who: asha }), outcome(3)];
    expect(leftNews(before, left(all), "u1")).toBe("Asha wrote down: “No, Tuesday”. Ben added a next step for you: “Step 1”.");
    expect(leftNews(before, before, "u2")).toBe("");
    expect(lineProblem("x".repeat(201))).toBeTruthy();
    expect(lineProblem("x".repeat(200))).toBeNull();
  });
});

describe("a task from a step", () => {
  const meeting = { title: "Planning", when: "Tue, Feb 6" }, s = step(1);
  const input = taskInput({ text: "Step 1", who: ben, due: "2024-02-09" }, meeting);
  const room = (rows: TalkEntry[] = [s]) => {
    const all = new Map(rows.map((r) => [r.id, r]));
    const r = {
      status: "live", all,
      get: (id: string) => all.get(id),
      update: async (id: string, value: unknown, o?: { ifSeq?: number }) => {
        if (o?.ifSeq !== undefined && o.ifSeq !== (all.get(id)?.seq ?? 0)) throw Object.assign(new Error("x"), { collabCode: "collab_conflict" });
        const e = entry(id, value, "u1", { at: NOW });
        all.set(id, e);
        return e;
      },
      remove: async (id: string) => { all.delete(id); },
    };
    return r as typeof r & StepRoom;
  };
  const make = (r: StepRoom, o: Partial<Parameters<typeof makeTask>[0]> = {}) =>
    makeTask({ room: r, step: s, input, name: "Asha", create: async () => ({ task: { id: "t1" } }), list: async () => ({ tasks: [] }), current: () => true, now: () => NOW, ...o });
  const kept = (r: ReturnType<typeof room>) => r.all.get(taskId(s.id))?.value;

  it("gives the Board the words, who and when, and says who in the notes when the Board cannot know them", () => {
    expect(input).toEqual({ title: "Step 1", notes: "From “Planning”, Tue, Feb 6.", assignee: "user:u2", due: "2024-02-09" });
    expect(taskInput({ text: "A", who: { id: "name:dana", name: "Dana" }, due: null }, meeting)).toEqual({ title: "A", notes: "From “Planning”, Tue, Feb 6. For Dana." });
  });
  it("is made once, however many press", async () => {
    const r = room();
    let made = 0;
    const create = async () => ({ task: { id: `t${++made}` } });
    expect((await Promise.all([make(r, { create }), make(r, { create })])).map((x) => x.is).sort()).toEqual(["made", "taken"]);
    expect(await make(r, { create })).toEqual({ is: "taken" });
    expect(made).toBe(1);
    expect(kept(r)).toEqual({ state: "made", name: "Asha", task: "t1" });
  });
  it("frees the step again when the Board refuses, and says why", async () => {
    const r = room();
    expect(await make(r, { create: async () => { throw new Error("Priority is required"); } })).toEqual({ is: "refused", why: "No task was made. Priority is required." });
    expect(kept(r)).toBeUndefined();
  });
  it("looks on the Board when an answer was lost, and never takes an old task with the same words", async () => {
    const lost = async () => { throw Object.assign(new Error("late"), { code: "timeout" }); };
    const r = room();
    expect((await make(r, { create: lost, list: async () => ({ tasks: [{ id: "t9", title: "step  1", updatedAt: NOW + 5 }] }) })).is).toBe("made");
    expect(kept(r)).toMatchObject({ task: "t9" });
    expect(taskSince({ tasks: [{ id: "old", title: "Step 1", updatedAt: NOW - 1e8 }] }, "Step 1", NOW)).toBeNull();
    const none = room();
    expect(await make(none, { create: lost })).toEqual({ is: "refused", why: "Mini could not confirm the task. Look on the Board before you try again." });
    expect(kept(none)).toBeUndefined();
  });
  it("goes on where somebody stopped, with the task they made if there is one", async () => {
    const r = room([s, entry(taskId(s.id), { state: "making", name: "Ben" }, "u2", { at: NOW - MAKING_MS - 1000 })]);
    let made = 0;
    expect((await make(r, { create: async () => { made++; return { task: { id: "t2" } }; }, list: async () => ({ tasks: [{ id: "t7", title: "Step 1", updatedAt: NOW - MAKING_MS }] }) })).is).toBe("made");
    expect([made, kept(r)]).toMatchObject([0, { task: "t7" }]);
  });
  it("makes nothing offline, for a step that is gone, or once the page went elsewhere", async () => {
    const offline = Object.assign(room(), { status: "offline" });
    expect((await make(offline)).is).toBe("refused");
    expect(await make(room([]))).toMatchObject({ is: "refused", why: "That step was removed a moment ago." });
    const r = room();
    expect(await make(r, { current: () => false })).toEqual({ is: "gone" });
    expect(kept(r)).toBeUndefined();
  });
});

describe("the day a shared event opens on", () => {
  it("is its own, or for a series the time that is on, else the next, else the last", () => {
    expect(dayToOpen(event(), at(20, 9))).toBe("2024-02-06");
    const weekly = event({ repeat: "weekly" });
    expect(dayToOpen(weekly, at(1, 9))).toBe("2024-02-06");
    expect(dayToOpen(weekly, at(13, 10, 30))).toBe("2024-02-13");
    expect(dayToOpen(weekly, at(13, 11))).toBe("2024-02-20");
    expect(dayToOpen(event({ repeat: "weekly", skipped: ["2024-02-20"] }), at(14, 9))).toBe("2024-02-27");
    expect(dayToOpen(event({ repeat: "weekly", until: "2024-02-20" }), at(28, 9))).toBe("2024-02-20");
    expect(dayToOpen(event({ repeat: "weekly", count: 2, skipped: ["2024-02-13"] }), at(28, 9))).toBe("2024-02-06");
    // Past midnight, it is still the one from the evening before.
    expect(dayToOpen(event({ repeat: "daily", start: at(6, 22), end: at(7, 1) }), at(9, 0, 30))).toBe("2024-02-08");
    expect(dayToOpen(event({ repeat: "yearly" }), at(7, 9))).toBe("2025-02-06");
    expect(dayToOpen(event({ repeat: "weekly", count: 1, skipped: ["2024-02-06"] }), at(7, 9))).toBeNull();
  });
});

describe("a task from a step when the connection goes just as it is pressed", () => {
  it("makes none, and leaves the one a teammate made meanwhile", async () => {
    const portal = fakePortal(), h = fakeCollabHost(memberOf("member"), { request: portal.request }), s = step(1), id = taskId(s.id);
    portal.set(s.id, s.value);
    const open = () => createCollabRoom(h.host, "talk", { validate: leftProblem, presenceMs: 0 });
    const mine = await open(), theirs = { state: "made", name: "Ben", task: "t_ben" };
    portal.up = false;
    const create = async () => { throw new Error("no task should be made"); };
    expect(await makeTask({ room: mine as unknown as StepRoom, step: s, input: { title: "Step 1", notes: "" }, name: "Asha", create, list: async () => ({ tasks: [] }), current: () => true })).toMatchObject({ is: "refused", why: expect.stringContaining("offline") });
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

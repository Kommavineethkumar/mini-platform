// A point for a team event's shared list from beside it: who may ask, exactly which meeting, what is refused and in which words,
// and taking back only what was added. The room is a small stand-in; talk.test.ts has the rules of the list itself.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScheduleEvent } from "../src/model";
import { seesSaid } from "../src/nextMeetings";
import { POINT_ADD, POINT_UNDO, addPoint, bindSharer, runAddPoint, runTakePoint, takePoint, type PointDeps } from "../src/sharePoint";
import { AGENDA_MAX, POINT_MAX, readTalk, tickId, type TalkEntry, type TalkOp } from "../src/talk";

/** February 2024: the 5th is a Monday. */
const at = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const NOW = at(5, 9, 30), me = { id: "u1", name: "Rico Diaz" }, asha = { id: "u2", name: "Asha Rao" }, ben = { id: "u3", name: "Ben Ito" };
const review: ScheduleEvent = { title: "Design review", kind: "review", start: at(5, 15), end: at(5, 16), host: asha, attendees: [me, ben] };
const weekly: ScheduleEvent = { ...review, title: "Weekly", start: at(1, 10), end: at(1, 11), repeat: "weekly", skipped: ["2024-02-15"] };
const over: ScheduleEvent = { ...review, start: at(5, 8), end: at(5, 9) };

function desk(o: { readOnly?: boolean; offline?: boolean; fails?: Error; slow?: Promise<void> } = {}) {
  const rows = new Map<string, TalkEntry>(), events = new Map([["ev1", review], ["wk", weekly], ["over", over]]);
  let seq = 10, n = 0;
  const batch = vi.fn(async (ops: TalkOp[]) => {
    await o.slow;
    if (o.fails) throw o.fails;
    for (const op of ops) if (op.op === "del") rows.delete(op.id); else rows.set(op.id, { id: op.id, value: op.value, by: me.id, seq: ++seq, ...(o.offline ? { pending: true as const } : {}) });
  });
  const deps: PointDeps = { at: () => ({ mine: { readOnly: !!o.readOnly, entries: () => [...rows.values()], get: (id) => rows.get(id), batch }, self: me, events }), now: NOW, newKey: () => `point-${String(++n).padStart(4, "0")}`, problem: () => "The Portal did not answer." };
  return { rows, events, batch, deps, words: (event: string, day: string) => readTalk([...rows.values()], events).of(event, day).map((p) => `${p.name}: ${p.text}`) };
}
const ask = { key: "ev1", start: at(5, 15), text: "Write the launch post" };

describe("adding", () => {
  it("puts one line in the person's name on that time of that event, and on no other", async () => {
    const d = desk();
    expect(await addPoint({ ...ask, title: "x", from: { app: "dev.mini.teamboard", params: { task: "t1" } } }, d.deps)).toEqual({ added: true, id: "p~point-0001~u1", version: 11 });
    expect(d.words("ev1", "2024-02-05")).toEqual(["Rico Diaz: Write the launch post"]);
    // The list keeps no links: nothing of where it is from is stored.
    expect(JSON.stringify([...d.rows.values()])).not.toMatch(/t1|teamboard/);
    expect(await addPoint({ key: "wk@2024-02-08", series: "wk", start: at(8, 10), text: "Prices" }, d.deps)).toMatchObject({ added: true });
    expect([d.words("wk", "2024-02-08"), d.words("wk", "2024-02-01"), d.words("wk", "2024-02-22")]).toEqual([["Rico Diaz: Prices"], [], []]);
  });
  it("cuts the words to what a point holds, on one line", async () => {
    const d = desk();
    await addPoint({ ...ask, text: `One\n two ${"x".repeat(400)}` }, d.deps);
    const [said] = d.words("ev1", "2024-02-05");
    expect(said).toMatch(/^Rico Diaz: One two x+…$/);
    expect(said?.length).toBe("Rico Diaz: ".length + POINT_MAX);
  });
  it("adds the same words once: said again, and pressed twice at once", async () => {
    let go = () => {};
    const slow = desk({ slow: new Promise((r) => { go = r; }) }), two = [addPoint(ask, slow.deps), addPoint(ask, slow.deps)];
    go();
    expect((await Promise.all(two)).map((r) => r.added)).toEqual([true, false]);
    expect(slow.words("ev1", "2024-02-05")).toHaveLength(1);
    expect(await addPoint({ ...ask, text: "write the  launch post" }, slow.deps)).toEqual({ added: false, id: "p~point-0001~u1" });
  });
  it.each<[string, object, string]>([
    ["moved since", { start: at(5, 14) }, "That meeting was moved or deleted, so nothing was added. Choose it again."],
    ["gone", { key: "ev9" }, "That meeting was moved or deleted, so nothing was added. Choose it again."],
    ["a date that was deleted", { key: "wk@2024-02-15", series: "wk", start: at(15, 10) }, "That meeting was moved or deleted, so nothing was added. Choose it again."],
    ["over", { key: "over", start: at(5, 8) }, "That meeting is over, so nothing was added. Choose a later one."],
    ["an Only me event", { key: "me:ev1" }, "That event has no list that others see, so nothing was added."],
    ["no words", { text: " \n " }, "Say which meeting, and what to talk about."],
    ["no time", { start: "soon" }, "Say which meeting, and what to talk about."],
    ["a series without its day", { key: "wk", series: "wk" }, "Say which meeting, and what to talk about."],
  ])("refuses in plain words: %s", async (_what, o, message) => {
    const d = desk();
    expect(await addPoint({ ...ask, ...o }, d.deps)).toEqual({ added: false, message });
    expect(d.batch).not.toHaveBeenCalled();
  });
  it("refuses a role that only looks, and a list that is full", async () => {
    const looks = desk({ readOnly: true });
    expect(await addPoint(ask, looks.deps)).toEqual({ added: false, message: "Your role can see this list, but not add to it." });
    expect(looks.batch).not.toHaveBeenCalled();
    const d = desk();
    for (let i = 0; i < AGENDA_MAX; i++) await addPoint({ ...ask, text: `Point ${i}` }, d.deps);
    expect(await addPoint(ask, d.deps)).toEqual({ added: false, message: "That list is full, so nothing was added. Remove a point there first." });
    expect(d.words("ev1", "2024-02-05")).toHaveLength(AGENDA_MAX);
  });
  it("says that it waits while offline, and why when the write is refused", async () => {
    const d = desk({ offline: true }), r = await addPoint(ask, d.deps);
    expect(r).toEqual({ added: true, id: "p~point-0001~u1", waits: true, message: "You are offline. It is kept here and goes on the list when you are back online." });
    expect(await takePoint({ id: r.id }, d.deps)).toEqual({ removed: true });
    expect(await addPoint(ask, desk({ fails: new Error("x") }).deps)).toEqual({ added: false, message: "The Portal did not answer." });
  });
});

describe("taking it back", () => {
  it("takes exactly that line, once", async () => {
    const d = desk(), { id, version } = await addPoint(ask, d.deps);
    expect(await takePoint({ id, version }, d.deps)).toEqual({ removed: true });
    expect(d.rows.size).toBe(0);
    expect(await takePoint({ id, version }, d.deps)).toEqual({ removed: false, message: "That is not on the list any more." });
  });
  it("leaves one that was changed or ticked off since, and never touches another person's or what is no point", async () => {
    const d = desk(), { id = "", version } = await addPoint(ask, d.deps), stays = { removed: false, message: "Somebody did something with it since, so it stays on the list." };
    expect(await takePoint({ id, version: 3 }, d.deps)).toEqual(stays);
    d.rows.set(tickId(id), { id: tickId(id), value: { done: true }, by: "u2", seq: 40 });
    expect(await takePoint({ id, version }, d.deps)).toEqual(stays);
    d.rows.set("p~point-0099~u2", { id: "p~point-0099~u2", value: { text: "Theirs", at: 1, name: "Asha", event: "ev1", start: at(5, 15), of: at(5, 15) }, by: "u2", seq: 41 });
    d.rows.set("o~x", { id: "o~x", value: { text: "A decision" }, by: "u1", seq: 42 });
    for (const other of ["p~point-0099~u2", "o~x", tickId(id), 4, undefined]) expect(await takePoint({ id: other }, d.deps)).toMatchObject({ removed: false, message: "That is not on the list any more." });
    expect(d.rows.size).toBe(4);
  });
});

describe("as an action", () => {
  afterEach(() => bindSharer(null));
  const board = { kind: "app", appId: "dev.mini.teamboard" };
  it("answers Board, Check-ins and the person, and nobody else; nothing is looked at for the rest", async () => {
    const add = vi.fn(async () => ({ added: true, id: "p" })), undo = vi.fn(async () => ({ removed: true }));
    bindSharer({ add, undo, workspace: () => "ws1" });
    for (const actor of [board, { kind: "app", appId: "dev.mini.checkin" }, { kind: "user" }]) { expect(await runAddPoint(ask, actor)).toMatchObject({ added: true }); expect(await runTakePoint({ id: "p" }, actor)).toEqual({ removed: true }); }
    const calls = add.mock.calls.length;
    for (const [actor, task] of [[undefined], [{ kind: "agent" }], [{ kind: "external" }], [{ kind: "app", appId: "dev.mini.notes" }], [{ kind: "app", appId: "com.other.app" }], [board, "run_1"], [{ kind: "user" }, "run_1"]] as const) {
      expect(await runAddPoint(ask, actor, task)).toEqual({ added: false, message: "Only Board, Check-ins and you can add to a meeting's shared list." });
      expect((await runTakePoint({ id: "p" }, actor, task)).removed).toBe(false);
    }
    expect(add).toHaveBeenCalledTimes(calls);
  });
  it("changes nothing in another workspace, and says so when the screen does not open in time", async () => {
    const add = vi.fn(async () => ({ added: true }));
    bindSharer({ add, undo: async () => ({ removed: true }), workspace: () => "ws2" });
    expect(await runAddPoint({ ...ask, expectedWorkspace: "ws1" }, board)).toEqual({ added: false, message: "You are in another workspace now, so nothing was changed." });
    expect(add).not.toHaveBeenCalled();
    bindSharer(null);
    expect(await runAddPoint(ask, board, undefined, 60)).toEqual({ added: false, message: "Schedule is still opening. Try again in a moment." });
  });
  it("is in the manifest as something others see", () => {
    const { actions } = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string }[] };
    for (const id of [POINT_ADD, POINT_UNDO]) expect(actions.find((a) => a.id === id)).toMatchObject({ handler: "ui", sideEffect: "external" });
  });
});

describe("who will see it", () => {
  it("names the others who are here, by first name where that is enough", () => {
    expect(seesSaid(review, me)).toBe("Asha and Ben");
    expect(seesSaid({ host: me, attendees: [asha, ben, { id: "u4", name: "Ben Adler" }] }, me)).toBe("Asha, Ben Ito and Ben Adler");
    expect(seesSaid({ host: me, attendees: [asha, ben, { id: "u4", name: "Priya N" }, { id: "u5", name: "Lena O" }] }, me)).toBe("Asha, Ben and 2 others");
    // A name typed for somebody who is not here sees nothing.
    expect(seesSaid({ host: me, attendees: [{ id: "name:Lena", name: "Lena" }] }, me)).toBeNull();
    expect(seesSaid({ host: me, attendees: [] }, me)).toBeNull();
  });
});

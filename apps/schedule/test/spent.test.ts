// Time still to come that is not needed any more: which blocks, why, the words, and what Board may have freed and put back.
import { describe, expect, it, vi } from "vitest";
import { plannedFor } from "../src/about";
import { KEEP_MS, bindFreer, freeAsked, mayFree, readFreed, restoreAsked, runFree, runRestore, type FreeStore } from "../src/freeForApp";
import type { BlockRoom } from "../src/fitWrites";
import type { ScheduleEvent, Stored } from "../src/model";
import { canFree, leftKey, spentIn, spentPlain, whySaid, type Here } from "../src/spent";
import { blocksOf, boardTasks } from "../src/taskBlocks";
import { FakeRoom } from "./labsHarness";

const BOARD = "dev.mini.teamboard";
const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const now = at(7, 9);
const me = { id: "u1", name: "Rico" };
const ev = (o: Partial<ScheduleEvent> = {}, task = "t1", project?: string): ScheduleEvent =>
  ({ title: "Write the launch post", kind: "build", start: at(7, 15), end: at(7, 16), host: me, attendees: [], about: { app: BOARD, task, title: "Write the launch post", ...(project === undefined ? {} : { project }) }, ...o });
const kept = (id: string, value: ScheduleEvent, own = true): Stored => ({ id, value, private: own, readOnly: false });
const board = (...tasks: Record<string, unknown>[]) => ({ board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks });
const week = { start: at(5, 0), end: at(12, 0) };
const team = { team: true, project: "acc/p1" }, alone = { team: false, project: undefined };
const find = (events: Stored[], said: { tasks: NonNullable<ReturnType<typeof boardTasks>>; whole?: boolean }, here: Here = alone) =>
  spentIn(blocksOf(events, false, now), { whole: true, ...said }, here, now, week);

describe("which time is not needed", () => {
  const done = boardTasks(board({ id: "t1", title: "Write the launch post", columnId: "done", column: "Done" }, { id: "t2", title: "Call", columnId: "todo", column: "To do" }), null) ?? [];

  it("is still to come, in the days shown, the person's own, and for a task that is done", () => {
    const events = [kept("a", ev()), kept("past", ev({ start: at(6, 9), end: at(6, 10) })), kept("on", ev({ start: at(7, 8, 30), end: at(7, 10) })), kept("next", ev({ start: at(13, 9), end: at(13, 10) })),
      kept("open", ev({}, "t2")), kept("shared", ev(), false), kept("series", ev({ repeat: "daily", count: 3 })), kept("plain", (({ about: _, ...e }) => e)(ev()))];
    expect(find(events, { tasks: done }).map((s) => [s.block.id, s.why.is])).toEqual([["a", "done"]]);
  });

  it("says who has a task that was handed on, and nothing of one that nobody has", () => {
    const all = board({ id: "t1", title: "A", columnId: "todo", assignee: "Ben" }, { id: "t2", title: "B", columnId: "todo" }, { id: "t3", title: "C", columnId: "todo", assignee: "bot:u1/x" }, { id: "t4", title: "D", columnId: "todo", assignee: "Rico" });
    const tasks = boardTasks(all, board({ id: "t4", title: "D", columnId: "todo", assignee: "Rico" })) ?? [];
    expect(find(["t1", "t2", "t3", "t4"].map((t) => kept(t, ev({}, t))), { tasks }, team).map((s) => [s.block.id, whySaid(s.why)])).toEqual([["t1", "Ben has this task now."], ["t3", "An agent has this task now."]]);
  });

  it("calls a task gone only when the whole of its own board was read", () => {
    const gone = (o: { whole?: boolean; here?: typeof team | typeof alone; project?: string }) => find([kept("a", ev({}, "t9", o.project))], { tasks: done, whole: o.whole ?? true }, o.here ?? alone).map((s) => s.why.is);
    expect(gone({})).toEqual(["gone"]);
    expect(gone({ whole: false })).toEqual([]);
    expect(gone({ here: team, project: "p1" })).toEqual(["gone"]);
    expect(gone({ here: team, project: "p2" })).toEqual([]);
    expect(gone({ here: team })).toEqual([]);
  });

  it("frees no time that has begun or repeats", () => {
    expect([ev(), ev({ start: now }), ev({ repeat: "weekly" })].map((value) => canFree({ value }, now))).toEqual([true, false, false]);
  });
});

it("says it in plain words", () => {
  const block = (o: Partial<ScheduleEvent> = {}) => { const [b] = blocksOf([kept("a", ev(o))], false, now); if (!b) throw new Error("no block"); return b; };
  const said = (...spent: Parameters<typeof spentPlain>[0]) => spentPlain(spent, now, true);
  expect(said({ block: block(), why: { is: "done" } })).toBe("Write the launch post is done, and its time today at 3 PM is still taken.");
  expect(said({ block: block({ start: at(9, 15), end: at(9, 16) }), why: { is: "handed", who: "Ben" } })).toBe("Ben has Write the launch post now, and your time for it on Friday at 3 PM is still taken.");
  expect(said({ block: block(), why: { is: "gone" } })).toBe("Write the launch post is no longer on the board, and its time today at 3 PM is still taken.");
  const done = { block: block(), why: { is: "done" as const } }, handed = { block: block(), why: { is: "handed" as const, who: "Ben" } };
  expect(said(done, done)).toBe("2 blocks are for tasks that are done.");
  expect(said(handed, handed)).toBe("2 blocks are for tasks that others have now.");
  expect(said(done, handed)).toBe("2 blocks are for tasks you no longer have to do.");
  expect(leftKey(done.block)).toBe(`a@${at(7, 15)}`);
});

describe("Board frees time and has it put back", () => {
  const setUp = (...rows: [string, ScheduleEvent][]) => {
    const room = new FakeRoom({});
    room.rows = rows.map(([id, value], i) => ({ id, value, seq: i + 1 }));
    let held: unknown;
    const store: FreeStore = { get: async () => held, set: async (v) => { held = v; } };
    let n = 0;
    return { room, held: () => held as unknown[], d: { room: room as unknown as BlockRoom, place: "team", now, newKey: () => `k${++n}`, store } };
  };

  it("takes off exactly what was named, tells Board nothing of it, and puts the same back once", async () => {
    const first = ev({ notes: "Ask Asha for the numbers" }), w = setUp(["a", first], ["b", ev({ start: at(8, 9), end: at(8, 10) })], ["c", ev()]);
    const out = await freeAsked({ tasks: ["t1"], events: ["a", "b", "a"] }, w.d);
    expect(out).toEqual({ freed: 2, key: "k1" });
    expect(w.room.rows.map((r) => r.id)).toEqual(["c"]);
    expect(await restoreAsked({ key: "k1" }, w.d)).toEqual({ restored: 2 });
    expect(w.room.get("a")).toMatchObject({ value: first });
    expect(w.held()).toEqual([]);
    expect(await restoreAsked({ key: "k1" }, w.d)).toEqual({ restored: 0, message: "That time can no longer be put back from here." });
    expect(w.room.rows).toHaveLength(3);
  });

  it("leaves what has begun, repeats, is for another task or app, or is nobody's task, and says nothing about it", async () => {
    const w = setUp(["on", ev({ start: at(7, 8), end: at(7, 10) })], ["series", ev({ repeat: "daily" })], ["other", ev({}, "t2")],
      ["todo", ev({ about: { app: "dev.mini.notes", task: "t1", title: "Call the florist" } })], ["plain", (({ about: _, ...e }) => e)(ev())]);
    expect(await freeAsked({ tasks: ["t1"], events: ["on", "series", "other", "todo", "plain", "nope"] }, w.d)).toEqual({ freed: 0, message: "That time is no longer on your schedule, or it was changed." });
    expect(w.room.rows).toHaveLength(5);
    expect(await freeAsked(null, w.d)).toMatchObject({ freed: 0 });
    expect(await freeAsked({ tasks: ["t1"], events: ["on"] }, { ...w.d, room: null })).toMatchObject({ freed: 0 });
  });

  it("frees nothing that could not be kept, and puts nothing back late or on another schedule", async () => {
    const w = setUp(["a", ev()]);
    expect(await freeAsked({ tasks: ["t1"], events: ["a"] }, { ...w.d, store: { get: w.d.store.get, set: async () => { throw new Error("full"); } } })).toMatchObject({ freed: 0 });
    expect(w.room.rows).toHaveLength(1);
    await freeAsked({ tasks: ["t1"], events: ["a"] }, w.d);
    expect(await restoreAsked({ key: "k1" }, { ...w.d, place: "another" })).toMatchObject({ restored: 0 });
    expect(await restoreAsked({ key: "k1" }, { ...w.d, now: now + KEEP_MS })).toMatchObject({ restored: 0 });
    expect(w.room.rows).toEqual([]);
    expect(readFreed([{ key: "k", at: now, place: "p", events: [{ id: "a", value: { title: "?" } }] }, 7], now)).toEqual([]);
  });

  it("does not write over time that came back by itself", async () => {
    const w = setUp(["a", ev()]);
    await freeAsked({ tasks: ["t1"], events: ["a"] }, w.d);
    w.room.rows = [{ id: "a", value: ev({ title: "Back" }), seq: 9 }];
    expect(await restoreAsked({ key: "k1" }, w.d)).toEqual({ restored: 0 });
    expect(w.room.rows).toMatchObject([{ value: { title: "Back" } }]);
  });

  it("answers Board and the person alone", async () => {
    expect(mayFree({ kind: "app", appId: BOARD })).toBe(true);
    expect(mayFree({ kind: "user" })).toBe(true);
    for (const [who, task] of [[{ kind: "app", appId: "dev.mini.notes" }], [{ kind: "agent" }], [{ kind: "user" }, "run1"], [{ kind: "app", appId: BOARD }, "run1"], [undefined]] as const) expect(mayFree(who, task)).toBe(false);
    const asked = vi.fn(() => null);
    bindFreer(asked);
    expect(await runFree({}, { kind: "agent" })).toEqual({ freed: 0, message: "Only Board, or you, can free the time of a Board task." });
    expect(await runRestore({}, { kind: "app", appId: "dev.mini.notes" })).toMatchObject({ restored: 0 });
    expect(asked).not.toHaveBeenCalled();
    expect(await runFree({}, { kind: "user" }, undefined, 0)).toEqual({ freed: 0, message: "Schedule is still opening. Try again in a moment." });
    bindFreer(null);
  });

  it("is told which times repeat, so it offers to free none of them", () => {
    const list = plannedFor([kept("a", ev()), kept("s", ev({ repeat: "daily", count: 2 }))], { app: BOARD, tasks: ["t1"] }, now).events;
    expect(list.map((e) => [e.eventId, e.repeats])).toEqual([["a", undefined], ["s", true], ["s", true]]);
  });
});

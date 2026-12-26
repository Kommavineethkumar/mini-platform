// "On the board …" for Notes, Tables and Files: what Canvas answers is read strictly, nothing is asked of a Mini where nobody offers it, and
// a failed ask is no answer.
import { describe, expect, it, vi } from "vitest";
import { ON_BOARDS_ACTION, layOutParams, onBoardSub, onBoards, onBoardsWords, readOnBoards, watchOnBoards } from "../src/onBoards";

const PLAN = { title: "Launch plan", frame: "Ideas", back: { go: "f:1", ws: "ws_1" } };
const host = (answer: unknown, listed: unknown = { actions: [{ id: ON_BOARDS_ACTION }] }) => ({
  cap: vi.fn(async () => { if (listed instanceof Error) throw listed; return listed; }), call: vi.fn(async () => { if (answer instanceof Error) throw answer; return answer; }),
});

describe("the answer", () => {
  it("is read, each title on one line, and what is malformed is dropped", () => {
    const boards = [PLAN, { title: " A\nboard ", frame: 4, back: {}, extra: 1 }, null, "x", { title: "No way back" }, { title: "", back: {} }, { title: "Bad way back", back: { go: 4 } }, { title: "Bad way back", back: [] }, { title: "Bad way back", back: { board: "b".repeat(1001) } }];
    expect(readOnBoards({ on: true, boards })).toEqual([PLAN, { title: "A board", back: {} }]);
  });
  it("holds eight at most, and is none with the switch off or from something else", () => {
    expect(readOnBoards({ on: true, boards: Array(20).fill(PLAN) })).toHaveLength(8);
    for (const a of [null, "x", [], {}, { on: false, boards: [PLAN] }, { on: "true", boards: [PLAN] }, { on: true, boards: "x" }]) expect(readOnBoards(a)).toBeNull();
  });
});

describe("asking", () => {
  it("names the thing and nothing else", async () => {
    const h = host({ on: true, boards: [PLAN] });
    expect(await onBoards(h, "note", "n_1")).toEqual([PLAN]);
    expect(h.call).toHaveBeenCalledExactlyOnceWith(ON_BOARDS_ACTION, { kind: "note", ref: "n_1" }, { timeoutMs: 10_000 });
  });
  it("asks nobody where no app offers it, still asks when the list cannot be read, and never throws", async () => {
    const none = host({ on: true, boards: [] }, { actions: [{ id: "canvas.meeting.ready.v1" }] });
    expect(await onBoards(none, "note", "n_1")).toBeNull();
    expect(none.call).not.toHaveBeenCalled();
    expect(await onBoards(host({ on: true, boards: [] }, new Error("no")), "table", "a.csv")).toEqual([]);
    expect(await onBoards(host(new Error("forbidden")), "note", "n_1")).toBeNull();
  });
});

it("says one board by its name and several by how many, and where in it", () => {
  expect([[], [PLAN], [PLAN, PLAN]].map((l) => onBoardsWords(l))).toEqual(["", "On the board Launch plan", "On 2 boards"]);
  expect([PLAN, { ...PLAN, frame: "Launch plan" }, { title: "A", back: {} }].map(onBoardSub)).toEqual(["In the frame “Ideas”", undefined, undefined]);
  expect(layOutParams("table", "a.csv", 5)).toEqual({ layOut: { kind: "table", id: "a.csv", at: 5 } });
});

describe("watching", () => {
  const told: unknown[] = [];
  const settle = () => new Promise((r) => setTimeout(r, 0));
  it("asks when it starts and when the person is back, once each time, and drops an answer that comes after the stop", async () => {
    const focus = new Set<() => void>(), active = new Set<(on: boolean) => void>();
    vi.stubGlobal("window", { addEventListener: (_: string, f: () => void) => focus.add(f), removeEventListener: (_: string, f: () => void) => focus.delete(f) });
    let clock = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const h = { ...host({ on: true, boards: [PLAN] }), onActive: (cb: (on: boolean) => void) => { active.add(cb); cb(true); return () => active.delete(cb); } };
    const stop = watchOnBoards(h, "table", "a.csv", (on) => told.push(on));
    await settle();
    expect([h.call.mock.calls.length, told]).toEqual([1, [[PLAN]]]);
    for (const f of focus) f();
    clock += 5000;
    for (const f of active) { f(false); f(true); }
    for (const f of focus) f();
    await settle();
    expect(h.call.mock.calls.length).toBe(2);
    clock += 5000;
    for (const f of focus) f();
    stop();
    await settle();
    expect([told.length, focus.size, active.size]).toEqual([2, 0, 0]);
    vi.unstubAllGlobals(); vi.restoreAllMocks();
  });
});

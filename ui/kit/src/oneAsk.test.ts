import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actionsHere, oneAsk, oneRead, readAnew, type AskHost } from "./oneAsk";

const host = (workspace = "w1") => {
  let n = 0;
  return {
    context: { workspace }, on: undefined as AskHost["on"],
    cap: vi.fn(async (_cap: string, _op: string, _args: Record<string, unknown>): Promise<unknown> => ({ actions: [{ id: `list.${++n}` }] })),
    call: vi.fn(async (_action: string, _input: unknown): Promise<unknown> => ({ n: ++n })),
  };
};
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("one question asked once", () => {
  it("answers everyone who asks at the same moment with one request", async () => {
    const m = host();
    const [a, b, c] = await Promise.all([actionsHere(m), actionsHere(m), actionsHere(m)]);
    expect(m.cap).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ actions: [{ id: "list.1" }] });
    expect(b).toBe(a); expect(c).toBe(a);
  });

  it("asks anew once that moment has passed, so nobody is told something old", async () => {
    const m = host();
    await actionsHere(m);
    vi.advanceTimersByTime(400);
    await actionsHere(m);
    expect(m.cap).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    expect(await actionsHere(m)).toEqual({ actions: [{ id: "list.2" }] });
  });

  it("joins a request that is on its way, but not an old one", async () => {
    const m = host();
    let done = (_: unknown) => {};
    const slow = vi.fn(() => new Promise<unknown>((r) => { done = r; }));
    const first = oneAsk(m, "slow", slow);
    vi.advanceTimersByTime(300);
    const second = oneAsk(m, "slow", slow);
    await Promise.resolve();
    expect(slow).toHaveBeenCalledTimes(1);
    done("here"); expect([await first, await second]).toEqual(["here", "here"]);
    void oneAsk(m, "other", slow); vi.advanceTimersByTime(500); void oneAsk(m, "other", slow);
    await Promise.resolve();
    expect(slow).toHaveBeenCalledTimes(3);
  });

  it("does not keep a failure", async () => {
    const m = host();
    m.cap.mockRejectedValueOnce(new Error("no"));
    const both = await Promise.allSettled([actionsHere(m), actionsHere(m)]);
    expect(both.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(m.cap).toHaveBeenCalledTimes(1);
    expect(await actionsHere(m)).toEqual({ actions: [{ id: "list.1" }] });
  });

  it("keeps workspaces, questions and apps apart", async () => {
    const m = host(), other = host();
    await actionsHere(m); await actionsHere(other);
    m.context.workspace = "w2"; await actionsHere(m);
    expect(m.cap).toHaveBeenCalledTimes(2); expect(other.cap).toHaveBeenCalledTimes(1);
    await Promise.all([oneRead(m, "tasks", { limit: 5 }), oneRead(m, "tasks", { limit: 5 }), oneRead(m, "tasks", { assignee: "me" })]);
    expect(m.call.mock.calls).toEqual([["tasks", { limit: 5 }], ["tasks", { assignee: "me" }]]);
  });

  it("asks anew when the person leaves or comes back, whoever hears of it first", async () => {
    const heard: ((v: boolean) => void)[] = [];
    const m = { ...host(), on: (_: "visibility", fn: (v: boolean) => void) => { heard.push(fn); return () => {}; } };
    await actionsHere(m);
    for (const f of [...heard]) f(false);
    expect(await actionsHere(m)).toEqual({ actions: [{ id: "list.2" }] });
    for (const f of [...heard]) f(true);
    expect(await actionsHere(m)).toEqual({ actions: [{ id: "list.3" }] });
    expect(heard).toHaveLength(1);
  });

  it("asks once for a return, whether a part hears of it before this does or after", async () => {
    const heard: ((v: boolean) => void)[] = [];
    const m = { ...host(), on: (_: "visibility", fn: (v: boolean) => void) => { heard.push(fn); return () => {}; } };
    m.on("visibility", (v) => { if (v) void actionsHere(m); });
    await actionsHere(m);
    m.on("visibility", (v) => { if (v) void actionsHere(m); });
    for (const v of [false, true]) for (const f of [...heard]) f(v);
    expect(m.cap).toHaveBeenCalledTimes(2);
  });

  it("reads again at once after a change", async () => {
    const m = host();
    const before = await oneRead(m, "tasks", {}), after = await readAnew(m, "tasks", {});
    expect(after).not.toEqual(before);
    expect(await oneRead(m, "tasks", {})).toBe(after);
  });
});

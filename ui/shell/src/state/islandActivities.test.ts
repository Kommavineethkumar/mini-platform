import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyActivities } from "@mini/sdk/activities";
import { activityState, buildPresented, parseActivityEvent, receiveActivity, routeAct, sweepNow, type RouteEnv } from "./islandActivities";

const start = (id: string, extra: Record<string, unknown> = {}, appId = "a.one") => ({ v: 1, appId, op: "start", id, activity: { id, kind: "timer", title: id, priority: "normal", ...extra } });
const names = (id: string) => id;
const env = (): RouteEnv & { calls: unknown[][] } => {
  const calls: unknown[][] = [];
  return { calls, command: vi.fn(async (...a) => { calls.push(a); return null; }), openRequest: vi.fn(), openRequests: vi.fn(), openApp: vi.fn(), dropLegacy: vi.fn(), toast: vi.fn() };
};
beforeEach(() => { activityState.value = emptyActivities(); });

describe("island.activity events", () => {
  it("accepts start/update/end and rejects what the host would never send", () => {
    expect(parseActivityEvent({ v: 2, appId: "a", op: "start", id: "x", activity: {} })).toBeNull();
    expect(parseActivityEvent({ v: 1, appId: "a", op: "start", id: "x", activity: { title: 1 } })).toBeNull();
    expect(parseActivityEvent({ v: 1, appId: "", op: "end", id: "x" })).toBeNull();
    expect(parseActivityEvent({ v: 1, appId: "a", op: "frob", id: "x" })).toBeNull();
    expect(parseActivityEvent({ v: 1, appId: "a", op: "end", id: "x" })).toMatchObject({ body: { op: "end", dismissAfterMs: 5000 } });
  });
  it("keeps the order: priority first, then the one that started first", () => {
    receiveActivity(start("t1"), 1000);
    receiveActivity(start("t2", { priority: "high" }), 2000);
    receiveActivity(start("t3"), 3000);
    expect(buildPresented(activityState.value, [], names, 4000).map((a) => a.id)).toEqual(["t2", "t1", "t3"]);
  });
  it("ends with a final state that fades, and a dismissed one stays hidden until the app ends it", () => {
    receiveActivity(start("t1"), 1000);
    receiveActivity({ v: 1, appId: "a.one", op: "end", id: "t1", final: { title: "Done" }, dismissAfterMs: 2000 }, 2000);
    expect(buildPresented(activityState.value, [], names, 2500)[0]).toMatchObject({ title: "Done", endedAt: 2000 });
    expect(sweepNow(4001)).toBe(true);
    expect(buildPresented(activityState.value, [], names, 4001)).toHaveLength(0);
  });
  it("marks an out-of-date one as stale and shows old notify/island states as basic activities after the real ones", () => {
    receiveActivity(start("t1", { staleAt: 5000 }), 1000);
    const legacy = [{ appId: "a.two", kind: "working" as const, text: "Indexing", progress: 0.4, at: 900 }, { appId: "core.requests", kind: "needs" as const, text: "Allow?", at: 1, requestId: "r1" }];
    const list = buildPresented(activityState.value, legacy, names, 6000);
    expect(list.map((a) => [a.id, a.stale, !!a.legacy])).toEqual([["@island", false, true], ["@island", false, true], ["t1", true, false]]);
    expect(list[0]).toMatchObject({ appId: "core.requests", priority: "urgent" });
  });
});

describe("routing what the person does", () => {
  it("delivers a declared action to the owner and ignores an invented one", () => {
    const e = env();
    receiveActivity(start("t1", { actions: [{ id: "stop", label: "Stop" }] }), 1000);
    expect(routeAct(e, "action", "a.one/t1", "stop")).toBe("ok");
    expect(routeAct(e, "action", "a.one/t1", "format-disk")).toBe("ignored");
    expect(routeAct(e, "action", "a.one/nope", "stop")).toBe("ignored");
    expect(e.calls).toEqual([["a.one", "activity.action", { id: "t1", action: "stop" }, { open: false }]]);
  });
  it("tells the owner about a dismissal and hides it", () => {
    const e = env();
    receiveActivity(start("t1"), 1000);
    expect(routeAct(e, "dismiss", "a.one/t1")).toBe("ok");
    expect(e.calls[0]).toEqual(["a.one", "activity.dismissed", { id: "t1" }, { open: false }]);
    expect(buildPresented(activityState.value, [], names, 2000)).toHaveLength(0);
    receiveActivity({ v: 1, appId: "a.one", op: "update", id: "t1", patch: { title: "x" } }, 3000);
    expect(buildPresented(activityState.value, [], names, 3000)).toHaveLength(0);
  });
  it("opens the request, the requests page or the app for old-style entries", () => {
    const e = env();
    const legacy = [{ appId: "core.requests", kind: "needs" as const, text: "q", at: 1, requestId: "r9" }, { appId: "a.two", kind: "done" as const, text: "ok", at: 2 }];
    routeAct(e, "open", "core.requests/@island", undefined, activityState.value, legacy);
    routeAct(e, "open", "a.two/@island", undefined, activityState.value, legacy);
    routeAct(e, "dismiss", "a.two/@island", undefined, activityState.value, legacy);
    expect(e.openRequest).toHaveBeenCalledWith("r9");
    expect(e.openApp).toHaveBeenCalledWith("a.two");
    expect(e.dropLegacy).toHaveBeenCalledWith("a.two");
  });
});

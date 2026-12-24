import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyActivities } from "@mini/sdk/activities";
import { activityState, buildPresented, parseActivityEvent, receiveActivity, routeAct, sweepNow, type RouteEnv } from "./islandActivities";
import { appCommand } from "../frame/appCommand";

// The open frames and installed apps the real appCommand sees, for an action press that must reach its app.
const host = vi.hoisted(() => ({
  frames: [] as { itemId: string; appId: string; ready: boolean }[],
  apps: new Map<string, unknown>(),
  openView: vi.fn(),
  toast: vi.fn(),
  callFrame: vi.fn(),
}));
vi.mock("../frame/bridge", () => ({
  callFrame: host.callFrame,
  frameById: (id: string) => host.frames.find((f) => f.itemId === id),
  framesOf: (appId: string) => host.frames.filter((f) => f.appId === appId),
  post: vi.fn(),
  waitReady: async () => true,
}));
vi.mock("./store", () => ({
  appById: { get value() { return host.apps; } },
  focused: { value: null },
  focusedId: { value: null },
  hiddenFrames: { value: [] },
  layout: { get value() { return { items: host.frames.map((f) => ({ id: f.itemId, viewId: "main", slot: "pane" })) }; } },
  openView: host.openView,
  toast: host.toast,
}));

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
  it("marks a run that failed or was stopped as what it is, not with the tick of one that got to its end", () => {
    const run = (text: string) => buildPresented(activityState.value, [{ appId: "a.agent", kind: "done", text, at: 1000 }], names, 1500)[0];
    expect(run("Tidy the notes · failed")).toMatchObject({ icon: "warn", tint: "danger" });
    expect(run("Tidy the notes · stopped")).toMatchObject({ icon: "stop", tint: "accent" });
    expect(run("Tidy the notes · done")).toMatchObject({ tint: "ok" });
    expect(run("Tidy the notes · done")!.icon).toBeUndefined();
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
    expect(e.calls).toEqual([["a.one", "activity.action", { id: "t1", action: "stop" }, { open: true, sayIfUnheard: true }]]);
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

describe("a button that names one of the app's own actions", () => {
  const CALM = { locked: false, presenting: false };
  const PAUSE = { id: "pause", label: "Pause", action: "one.pause.v1", input: { n: 1 } };
  const begin = () => receiveActivity(start("t1", { actions: [PAUSE, { id: "more", label: "More" }] }), 1000);
  const able = (own: string[] = [PAUSE.action]) => ({ ...env(), invoke: vi.fn(async () => {}), declares: (app: string, a: string) => app === "a.one" && own.includes(a) });

  it("runs it with its input and opens nothing; one that names none goes to the app as before", () => {
    const e = able();
    begin();
    expect(routeAct(e, "action", "a.one/t1", "pause", activityState.value, [], CALM)).toBe("ok");
    expect(e.invoke).toHaveBeenCalledExactlyOnceWith("a.one", "one.pause.v1", { n: 1 });
    expect(e.command).not.toHaveBeenCalled();
    routeAct(e, "action", "a.one/t1", "more", activityState.value, [], CALM);
    expect(e.invoke).toHaveBeenCalledTimes(1);
    expect(e.calls).toEqual([["a.one", "activity.action", { id: "t1", action: "more" }, { open: true, sayIfUnheard: true }]]);
  });
  it("runs nothing while Mini is locked or Presenting, nor once the entry has ended", () => {
    const e = able();
    begin();
    for (const ctx of [{ locked: true, presenting: false }, { locked: false, presenting: true }]) expect(routeAct(e, "action", "a.one/t1", "pause", activityState.value, [], ctx)).toBe("ignored");
    receiveActivity({ v: 1, appId: "a.one", op: "end", id: "t1", final: {}, dismissAfterMs: 5000 }, 2000);
    expect(routeAct(e, "action", "a.one/t1", "pause", activityState.value, [], CALM)).toBe("ignored");
    expect(e.invoke).not.toHaveBeenCalled();
    expect(e.command).not.toHaveBeenCalled();
  });
  it("never runs an action the app does not declare: the press goes to the app itself", () => {
    const e = able([]);
    begin();
    expect(routeAct(e, "action", "a.one/t1", "pause", activityState.value, [], CALM)).toBe("ok");
    expect(e.invoke).not.toHaveBeenCalled();
    expect(e.calls[0]?.[1]).toBe("activity.action");
  });
  it("shows a presenter the button without what it runs, switched off where it would not", () => {
    begin();
    const shown = (ctx: { locked: boolean; presenting: boolean }) => buildPresented(activityState.value, [], names, 2000, ctx)[0]?.actions;
    expect(shown(CALM)).toEqual([{ id: "pause", label: "Pause" }, { id: "more", label: "More" }]);
    expect(shown({ locked: false, presenting: true })).toEqual([{ id: "pause", label: "Pause", disabled: true }, { id: "more", label: "More" }]);
  });
});

describe("an action press when the owning app has no open view", () => {
  const install = (ui: boolean) => host.apps.set("a.one", { enabled: true, manifest: { name: "Downloads", views: [{ id: "main" }], entry: ui ? { ui: "index.html" } : {} } });
  const press = async () => {
    let sent: Promise<unknown> = Promise.resolve();
    const e: RouteEnv = { ...env(), command: (...a: Parameters<RouteEnv["command"]>) => (sent = appCommand(...a)) };
    receiveActivity(start("t1", { actions: [{ id: "stop", label: "Stop" }] }), 1000);
    expect(routeAct(e, "action", "a.one/t1", "stop")).toBe("ok");
    await sent;
  };
  beforeEach(() => { host.frames.length = 0; host.apps.clear(); host.openView.mockReset(); host.toast.mockReset(); host.callFrame.mockReset(); });
  it("opens the app's main view and hands the press to it", async () => {
    install(true);
    host.openView.mockImplementation(() => { host.frames.push({ itemId: "v1", appId: "a.one", ready: true }); return "v1"; });
    host.callFrame.mockResolvedValue({ output: null });
    await press();
    expect(host.openView).toHaveBeenCalledWith({ appId: "a.one", viewId: "main" });
    expect(host.callFrame).toHaveBeenCalledWith(expect.objectContaining({ itemId: "v1" }), "activity.action", { id: "t1", action: "stop" }, 2500);
    expect(host.toast).not.toHaveBeenCalled();
  });
  it("tells the person when the app has no view to take it", async () => {
    install(false);
    await press();
    expect(host.openView).not.toHaveBeenCalled();
    expect(host.toast).toHaveBeenCalledWith("Downloads did not answer. Try again.", { icon: "warn" });
  });
});

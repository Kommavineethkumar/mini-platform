// @vitest-environment happy-dom
// A window that starts, or comes back, takes in the live entries the host kept (docs/CONTRACT.md § 3.11 "What is up now").
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyActivities } from "@mini/sdk/activities";
import { LOST_AFTER_MS } from "@mini/sdk/activities";
import { activityState, buildPresented, catchUp, closedElsewhere, endedLately, forgetApp, givenBack, receiveActivity, routeAct, showClosed, sweepNow, type RouteEnv } from "./islandActivities";

const T = Date.now();
const KEY = "a.focus/block";
let since = T - 1000;
const row = (id = "block", o: Record<string, unknown> = {}, activity: Record<string, unknown> = {}) => ({
  appId: "a.focus", id, at: T, firstAt: T, changedAt: T + 5, activity: { id, kind: "timer", title: "Focus", priority: "normal", endsAt: T + 1_500_000, ...activity }, ...o,
});
const answer = (...activities: unknown[]) => async () => ({ v: 1, since, activities });
const ev = (op: string, o: Record<string, unknown> = {}, at = T) => ({ type: "island.activity", v: 1, appId: "a.focus", id: "block", op, at, ...o });
const start = (at = T, o: Record<string, unknown> = {}) => ev("start", { activity: { id: "block", kind: "timer", title: "Focus", priority: "normal", ...o } }, at);
const keys = () => Object.keys(activityState.value.items);
const env = { command: vi.fn(async () => null) } as unknown as RouteEnv;

/** A reload: the page's memory goes, this device's stays. The old host's list is not known to the new page either. */
const reload = () => { for (const k of keys()) receiveActivity(ev("end", { id: k.slice(k.indexOf("/") + 1), dismissAfterMs: 0, at: undefined })); forgetApp("a.focus"); activityState.value = emptyActivities(); givenBack.value = new Set(); since += 1; };

beforeEach(() => { reload(); localStorage.clear(); });

describe("a window that starts", () => {
  it("shows what is up, takes its later updates, and announces nothing until its words change", async () => {
    expect(await catchUp(answer(row(), row("two", { at: T + 1 })))).toBe(true);
    expect(keys()).toEqual([KEY, "a.focus/two"]);
    expect(activityState.value.items[KEY]).toMatchObject({ endsAt: T + 1_500_000, startedSeenAt: T, updatedAt: T + 5, source: "api" });
    expect(givenBack.value.has(KEY)).toBe(true);
    receiveActivity(ev("update", { patch: { progress: 0.5 } }));
    expect(activityState.value.items[KEY]?.progress).toBe(0.5);
    expect(givenBack.value.has(KEY)).toBe(true);
    receiveActivity(ev("update", { patch: { title: "Focus is paused" } }));
    expect(givenBack.value.has(KEY)).toBe(false);
  });
  it("shows the last words of one that has just ended for the rest of their time", async () => {
    await catchUp(answer(row("block", { endedAt: T, dismissAt: T + 4000 }, { title: "Done" })));
    expect(activityState.value.items[KEY]).toMatchObject({ title: "Done", dismissAt: T + 4000 });
    sweepNow(T + 4000);
    expect(keys()).toEqual([]);
  });
  it("does not say a microphone, a call or a reading goes on: that ended with the page that held it", async () => {
    await catchUp(answer(row("v", {}, { kind: "recording" }), row("c", {}, { kind: "call" }), row("m", {}, { kind: "media" }), row("d", {}, { kind: "download" })));
    expect(keys()).toEqual(["a.focus/d"]);
  });
  it("never brings back one the person closed, also after a reload; its next start shows", async () => {
    receiveActivity(start());
    routeAct(env, "dismiss", KEY);
    await catchUp(answer(row()));
    expect(keys()).toEqual([]);
    reload();
    await catchUp(answer(row()));
    expect(keys()).toEqual([]);
    // The app began it again while this window was away: that is another one.
    reload();
    await catchUp(answer(row("block", { at: T + 50 })));
    expect(keys()).toEqual([KEY]);
    routeAct(env, "dismiss", KEY);
    receiveActivity(start(T + 90));
    expect(keys()).toEqual([KEY]);
    expect(localStorage.getItem("mini.island.closed.v1")).toBeNull();
  });
  it("keeps no words of an entry on this device", () => {
    receiveActivity(start(T, { title: "Secret title" }));
    routeAct(env, "dismiss", KEY);
    expect(JSON.stringify({ ...localStorage })).not.toContain("Secret");
    expect(localStorage.getItem("mini.island.closed.v1")).toContain(KEY);
  });
  it("shows nothing and breaks nothing on a host that cannot answer", async () => {
    receiveActivity(start());
    expect(await catchUp(async () => { throw new Error("404"); })).toBe(false);
    for (const bad of [null, {}, { v: 2, since: 1, activities: [] }, { v: 1, activities: [] }]) expect(await catchUp(async () => bad)).toBe(false);
    expect(await catchUp(answer(null, { appId: "a" }, row("x", {}, { title: 3 })))).toBe(true);
  });
  it("dims one that is out of date, lets it go when nobody brings it up to date, and leaves an alert until its own end", async () => {
    await catchUp(answer(row("dl", {}, { kind: "download", staleAt: T + 100 }), row("p.a", {}, { kind: "generic", staleAt: T + 100, expiresAt: T + 200 })));
    sweepNow(T + 100);
    expect(keys()).toEqual(["a.focus/dl", "a.focus/p.a"]);
    sweepNow(T + 200);
    expect(keys()).toEqual(["a.focus/dl"]);
    sweepNow(T + 100 + LOST_AFTER_MS);
    expect(keys()).toEqual([]);
  });
});

describe("another window of Mini", () => {
  it("closes here what the person closed there, that life of it only, and tells the app once", async () => {
    receiveActivity(start());
    const told = vi.mocked(env.command).mock.calls.length;
    closedElsewhere(JSON.stringify({ [KEY]: T - 5000, "a.focus/gone": T }));
    expect(keys()).toEqual([KEY]);
    closedElsewhere(JSON.stringify({ [KEY]: T }));
    expect(keys()).toEqual([]);
    receiveActivity(ev("update", { patch: { progress: 0.5 } }));
    expect(keys()).toEqual([]);
    expect(vi.mocked(env.command).mock.calls.length).toBe(told);
    receiveActivity(start(T + 10)); // its next start shows, in both windows
    expect(keys()).toEqual([KEY]);
    for (const raw of [null, "", "[1]", "{"]) closedElsewhere(raw);
    expect(keys()).toEqual([KEY]);
  });
});

describe("while the answer is on its way", () => {
  /** An answer that was made before `during` was heard. */
  const crossed = async (list: unknown[], during: () => void) => {
    let give: (v: unknown) => void = () => {};
    const p = catchUp(() => new Promise((r) => { give = r; }));
    during();
    give({ v: 1, since, activities: list });
    await p;
  };
  it("an end is not undone, a start is not replaced, and an update is not lost", async () => {
    await crossed([row()], () => receiveActivity(ev("end", { final: {}, dismissAfterMs: 5000 })));
    expect(keys()).toEqual([]);
    await crossed([row()], () => receiveActivity(start(T + 9, { title: "The next one" })));
    expect(activityState.value.items[KEY]?.title).toBe("The next one");
    reload();
    await crossed([row()], () => receiveActivity(ev("update", { patch: { title: "Focus is paused", endsAt: null } })));
    expect(activityState.value.items[KEY]).toMatchObject({ title: "Focus is paused" });
    expect(activityState.value.items[KEY]?.endsAt).toBeUndefined();
  });
  it("only the newest question counts", async () => {
    let give: (v: unknown) => void = () => {};
    const first = catchUp(() => new Promise((r) => { give = r; }));
    await catchUp(answer(row("two")));
    give({ v: 1, since, activities: [row()] });
    expect(await first).toBe(false);
    expect(keys()).toEqual(["a.focus/two"]);
  });
});

describe("a window that comes back", () => {
  it("is brought up to date, and what ended meanwhile goes; Mini's own entries stay", async () => {
    await catchUp(answer(row(), row("two")));
    receiveActivity({ v: 1, appId: "core.timer", op: "start", id: "t", activity: { id: "t", kind: "timer", title: "Tea", priority: "normal" } });
    receiveActivity(start(T + 7, { title: "Focus" }));
    await catchUp(answer(row("block", { at: T + 7 }, { title: "Focus is paused" })));
    expect(keys().sort()).toEqual([KEY, "core.timer/t"]);
    expect(activityState.value.items[KEY]?.title).toBe("Focus is paused");
    // One the same host no longer has is over, also when it was out of date.
    receiveActivity(ev("update", { patch: { staleAt: T - 1 } }));
    await catchUp(answer());
    expect(keys()).toEqual(["core.timer/t"]);
  });
  it("after Mini was started again, work nobody spoke of since is dimmed without buttons, until its app does", async () => {
    const stop = { id: "stop", label: "Stop", action: "focus.stop.v1" };
    await catchUp(answer(row("run", { resumedAt: T + 50 }, { kind: "progress", endsAt: undefined, actions: [stop] }), row("block", { resumedAt: T + 50 }, { actions: [stop] })));
    const shown = () => Object.fromEntries(buildPresented(activityState.value, [], (x) => x, T + 60).map((a) => [a.id, [a.stale, a.actions?.length ?? 0]]));
    expect(shown()).toEqual({ run: [true, 0], block: [false, 1] });
    expect(routeAct(env, "action", "a.focus/run", "stop")).toBe("ignored");
    receiveActivity(ev("update", { id: "run", patch: { progress: 0.5, actions: [stop] } }));
    expect(shown()).toEqual({ run: [false, 1], block: [false, 1] });
  });
  it("shows again what was put away, as the host has it now", async () => {
    await catchUp(answer(row()));
    routeAct(env, "dismiss", KEY);
    await catchUp(answer(row()));
    expect(keys()).toEqual([]);
    await showClosed(answer(row("block", {}, { title: "Focus, later" })), KEY);
    expect(activityState.value.items[KEY]?.title).toBe("Focus, later");
  });
  it("takes what ended lately, and only what it can read of it", async () => {
    const e = { appId: "a.focus", id: "run", kind: "progress", title: "Copied", startedAt: T, endedAt: T + 9, how: "cut", more: 1 };
    await catchUp(async () => ({ v: 1, since, activities: [], ended: [e, { appId: "a" }, null, { ...e, id: "x", how: "later" }] }));
    expect(endedLately.value).toEqual([{ key: "a.focus/run", appId: "a.focus", kind: "progress", title: "Copied", startedAt: T, endedAt: T + 9, how: "cut" }, expect.objectContaining({ key: "a.focus/x", how: "done" })]);
  });
  it("loses nothing when the host is another process, which has not heard of what is up", async () => {
    await catchUp(answer(row()));
    since += 1000;
    await catchUp(answer());
    expect(keys()).toEqual([KEY]);
  });
});

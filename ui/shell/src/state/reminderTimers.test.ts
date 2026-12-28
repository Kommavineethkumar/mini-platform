// @vitest-environment happy-dom
// A reminder that is close counts down in the top bar: which ones, what the entry says, and what its buttons do.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { emptyActivities } from "@mini/sdk/activities";
import { api } from "../api/client";
import { presenting } from "./audience";
import { activityState, buildPresented, routeAct, sweepNow, withoutShellActivities, type RouteEnv } from "./islandActivities";
import { canStartTimers, readReminderTimers, timerKeys, wireReminderTimers } from "./reminderTimers";
import { ADD_MS, NEAR_MS, TIMERS_MAX, TIMER_OWNER, nearTimers, nextLook, readTimers, remindersChanged, timerActivity, type Timer } from "./reminderTimersModel";
import { dealtWith, forgetAnswered, noteWentOff, waitsAgain, wentOff } from "./reminderWent";
import { startStopwatch, stopwatch } from "./stopwatch";
import { apps, contexts, eventTaps, layout, toasts } from "./store";

const MIN = 60_000, T0 = 1_800_000_000_000;
const t = (id: string, at: number, text = id): Timer => ({ id, at, text });

describe("which reminders count down", () => {
  it("reads one-time reminders, soonest first, and leaves out repeating or broken ones", () => {
    expect(readTimers({ reminders: [
      { id: "b", text: "Tea", when: "Once", nextAt: 20 }, { id: "a", text: "Eggs", when: "Once", nextAt: 10 },
      { id: "c", text: "Stretch", when: "Every 2 hours", nextAt: 5 }, { id: "d", text: "No time", when: "Once", nextAt: null }, null,
    ] })).toEqual([t("a", 10, "Eggs"), t("b", 20, "Tea")]);
    expect(readTimers(null)).toEqual([]);
    expect(readTimers({ reminders: "no" })).toEqual([]);
  });
  it("takes those in the next hour, a few at most, and not one put away until its time moves", () => {
    const all = [t("a", T0 + 5 * MIN), t("b", T0 + 10 * MIN), t("c", T0 + 20 * MIN), t("d", T0 + 30 * MIN), t("e", T0 + 61 * MIN)];
    expect(nearTimers(all, T0, new Map()).map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(TIMERS_MAX).toBe(3);
    expect(nearTimers(all, T0, new Map([["a", T0 + 5 * MIN]])).map((x) => x.id)).toEqual(["b", "c", "d"]);
    expect(nearTimers(all, T0, new Map([["a", T0 + 1]])).map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(nearTimers([t("late", T0 - MIN), t("gone", T0 - 5 * MIN)], T0, new Map()).map((x) => x.id)).toEqual(["late"]);
  });
  it("looks again when the next one comes within the hour", () => {
    expect(nextLook([t("a", T0 + NEAR_MS + 7 * MIN)], T0)).toBe(7 * MIN);
    expect(nextLook([], T0)).toBeNull();
  });
  it("says what it is for, and only that a timer runs when others may look", () => {
    expect(timerActivity(t("a", T0, "Tea\n is ready"), 1, false).activity).toMatchObject({ kind: "timer", title: "Tea is ready", endsAt: T0, startedAt: 1, actions: [{ label: "Add 5 min" }, { label: "Cancel" }] });
    expect(timerActivity(t("a", T0, "Call the clinic"), 1, true).activity).toMatchObject({ title: "Timer", actions: [] });
    expect([...String(timerActivity(t("a", T0, "x".repeat(300)), 1, false).activity.title)].length).toBeLessThanOrEqual(80);
  });
  it("an unnamed one is called after its length while it runs", () => {
    expect(timerActivity(t("a", T0, "5-minute timer is up"), 1, false).activity.title).toBe("5-minute timer");
  });
  it("knows the events that change them", () => {
    const ev = (action: string, kind = "action.invoke") => ({ type: "activity.appended", activity: { kind, action } }) as unknown as MiniEvent;
    expect(remindersChanged(ev("platform.reminder.set.v1"))).toBe(true);
    expect(remindersChanged(ev("platform.reminder.fire.v1"))).toBe(true);
    expect(remindersChanged(ev("platform.reminder.list.v1"))).toBe(false);
    expect(remindersChanged({ type: "apps.changed" } as MiniEvent)).toBe(false);
  });
});

describe("timers of their own", () => {
  const list = { reminders: [{ id: "p", text: "Pasta", when: "Once", nextAt: T0 + 90 * MIN, timer: 90 }, { id: "e", text: "Eggs", when: "Once", nextAt: null, timer: 6, leftMs: 2 * MIN }, { id: "m", text: "Call mum", when: "Once", nextAt: T0 + 90 * MIN }] };
  it("a timer shows from its start and while it is paused, a reminder in its last hour", () => {
    const all = readTimers(list);
    expect(nearTimers(all, T0, new Map()).map((x) => x.id)).toEqual(["p", "e"]);
    expect(timerActivity(all.find((x) => x.id === "p") as Timer, T0, false).activity).toMatchObject({ title: "Pasta", endsAt: T0 + 90 * MIN, actions: [{ label: "Pause" }, { label: "Add a minute" }, { label: "Stop" }] });
    const held = timerActivity(all.find((x) => x.id === "e") as Timer, T0, false).activity;
    expect(held).toMatchObject({ subtitle: "Paused", compact: { text: "2:00" }, actions: [{ label: "Resume" }, {}, {}] });
    expect(held).not.toHaveProperty("endsAt");
    // Nothing is waited for while all are paused.
    expect(nextLook(all.filter((x) => x.left !== undefined), T0)).toBeNull();
  });
});

describe("with a Platform tools that keeps timers", () => {
  const IDS = ["platform.reminder.done.v1", "platform.reminder.restore.v1", "platform.timer.start.v1", "platform.timer.change.v1", "platform.stopwatch.set.v1"];
  const calls: { action: string; input: unknown; context?: { workspace: string } }[] = [];
  const env = { command: vi.fn() } as unknown as RouteEnv;
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  let kept: Record<string, Record<string, unknown>>;
  const entry = (id: string) => activityState.value.items[`core.timer/${id}`];
  const go = (workspace: string) => { contexts.value = { active: { workspace } } as never; };
  const last = (action: string) => calls.filter((c) => c.action === action).at(-1);
  beforeEach(() => {
    vi.useFakeTimers(); vi.setSystemTime(T0); localStorage.clear();
    calls.length = 0; wentOff.value = []; forgetAnswered(); stopwatch.value = null;
    kept = { a: { reminders: [{ id: "p", text: "Pasta", when: "Once", nextAt: T0 + 9 * MIN, timer: 9 }] }, b: { reminders: [] } };
    apps.value = [{ id: "dev.mini.platform", enabled: true, scope: { kind: "local" }, manifest: { name: "Platform tools", capabilities: [], actions: IDS.map((id) => ({ id })) } }] as never;
    activityState.value = emptyActivities(); go("a");
    vi.spyOn(api, "invoke").mockImplementation(async (r) => {
      const c = r as unknown as (typeof calls)[number];
      calls.push(c);
      return { status: "ok", invocation: "i", output: c.action.includes(".list.") ? kept[c.context?.workspace ?? contexts.peek()?.active?.workspace ?? "a"] : {} } as never;
    });
    wireReminderTimers();
  });
  afterEach(async () => { kept = { a: {}, b: {} }; go("a"); localStorage.clear(); await readReminderTimers(); contexts.value = null as never; wentOff.value = []; stopwatch.value = null; toasts.value = []; vi.restoreAllMocks(); vi.useRealTimers(); });

  it("pauses, adds a minute and starts through the app's own actions", async () => {
    await readReminderTimers();
    routeAct(env, "action", "core.timer/p", "pause"); routeAct(env, "action", "core.timer/p", "minute"); routeAct(env, "action", "core.timer/@new", "25");
    await wait(0);
    expect(calls.filter((c) => /timer\./.test(c.action)).map((c) => c.input)).toEqual([{ id: "p", do: "pause" }, { id: "p", do: "add", minutes: 1 }, { minutes: 25 }]);
  });

  it("goes on counting when another workspace comes to the front, also after a reload, and is asked for where it is", async () => {
    await readReminderTimers();
    go("b"); await wait(200);
    expect(entry("p")).toMatchObject({ title: "Pasta" });
    routeAct(env, "action", "core.timer/p", "cancel"); await wait(0);
    expect(last("platform.reminder.remove.v1")).toMatchObject({ input: { id: "p" }, context: { workspace: "a" } });
    await wait(9 * MIN);
    expect(last("platform.reminder.fire.v1")).toMatchObject({ input: { id: "p", due: true }, context: { workspace: "a" } });
    kept.a = { reminders: [] };
    await readReminderTimers();
    expect(localStorage.getItem("mini.timers.where")).toBeNull();
  });

  it("a computer that slept past the end says so within a minute of waking", async () => {
    await readReminderTimers();
    vi.setSystemTime(T0 + 9 * MIN + 5_000); // the clock went on, the page's own timers did not
    await wait(60_000);
    expect(last("platform.reminder.fire.v1")).toMatchObject({ input: { id: "p" } });
  });

  it("one missed for longer than the host looks back is brought up, once", async () => {
    kept.a = { reminders: [{ id: "old", text: "Bins", when: "Every day", nextAt: T0 - 30 * 60 * MIN }, { id: "late", text: "Late", when: "Once", nextAt: T0 - 60 * MIN }] };
    await readReminderTimers(); await readReminderTimers();
    expect(calls.filter((c) => c.action.includes(".fire.")).map((c) => c.input)).toEqual([{ id: "old", due: true }]);
  });

  it("done in one place is done in all: the app's list and what this window waits with stay the same", async () => {
    const came = [{ id: "mum", text: "Call mum", at: T0 - MIN }];
    kept.a = { reminders: [], came };
    await readReminderTimers();
    expect(wentOff.value).toEqual([{ id: "mum", text: "Call mum", at: T0 - MIN }]); // as after a reload
    kept.a = { reminders: [] }; // ticked in the widget
    await readReminderTimers();
    expect(wentOff.value).toEqual([]);
    kept.a = { reminders: [], came };
    await readReminderTimers();
    const w = wentOff.value[0]; if (w) dealtWith(w);
    expect(last("platform.reminder.done.v1")?.input).toEqual({ id: "mum" });
    await readReminderTimers(); // the app has not said so yet
    expect(wentOff.value).toEqual([]);
    if (w) waitsAgain(w);
    expect(last("platform.reminder.restore.v1")?.input).toEqual({ id: "mum", came: came[0] });
    expect(wentOff.value).toHaveLength(1);
  });

  it("a notice read before the list came is told to the app, and a notice goes when its reminder is done elsewhere", async () => {
    const notices = signal<{ id: number }[]>([{ id: 7 }]), away = vi.fn();
    noteWentOff({ text: "Call mum" }, 7, notices, T0, away);
    notices.value = [];
    await wait(0);
    kept.a = { reminders: [], came: [{ id: "mum", text: "Call mum", at: T0 }] };
    await readReminderTimers();
    expect([last("platform.reminder.done.v1")?.input, wentOff.value]).toEqual([{ id: "mum" }, []]);
    kept.a = { reminders: [], came: [{ id: "tea", text: "Tea", at: T0 }] };
    const second = signal<{ id: number }[]>([{ id: 8 }]);
    noteWentOff({ text: "Tea" }, 8, second, T0, away);
    await readReminderTimers();
    expect(away).not.toHaveBeenCalled();
    kept.a = { reminders: [] };
    await readReminderTimers(); await wait(0);
    expect(away).toHaveBeenCalledExactlyOnceWith(8);
  });

  it("the stopwatch is the widget's too: the one changed last counts, and a new workspace gets it", async () => {
    startStopwatch();
    expect(last("platform.stopwatch.set.v1")?.input).toEqual({ state: { on: true, from: T0, kept: 0, laps: [], set: T0 } });
    kept.a = { reminders: [], stopwatch: { on: true, from: null, kept: 4_000, laps: [], set: T0 + 4_000 } }; // paused in the widget
    await readReminderTimers();
    expect(stopwatch.value).toEqual({ from: null, kept: 4_000, laps: [] });
    const before = calls.length;
    await readReminderTimers();
    expect(calls.slice(before).map((c) => c.action)).toEqual(["platform.reminder.list.v1"]);
    go("b"); await wait(200);
    expect(last("platform.stopwatch.set.v1")?.input).toMatchObject({ state: { kept: 4_000, set: T0 + 4_000 } });
    kept.b = { reminders: [], stopwatch: { on: false, from: null, kept: 0, laps: [], set: T0 + 9_000 } };
    await readReminderTimers();
    expect(stopwatch.value).toBeNull();
  });
});

describe("the entry in the top bar", () => {
  let list: Timer[];
  const calls: { action: string; input: any }[] = [];
  const env = { command: vi.fn() } as unknown as RouteEnv;
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const tell = (action: string) => { for (const tap of eventTaps) tap({ type: "activity.appended", activity: { kind: "action.invoke", action } } as unknown as MiniEvent); };
  const entry = (id: string) => activityState.value.items[`core.timer/${id}`];

  beforeEach(async () => {
    vi.useFakeTimers(); vi.setSystemTime(T0);
    calls.length = 0; list = [t("tea", T0 + 5 * MIN, "Tea")];
    apps.value = [{ id: "dev.mini.platform", enabled: true, scope: { kind: "local" }, manifest: { name: "Platform tools", capabilities: [] } }] as never;
    activityState.value = emptyActivities();
    vi.spyOn(api, "invoke").mockImplementation(async (r) => {
      calls.push({ action: r.action, input: r.input });
      const input = r.input as { id: string; text: string; at: string };
      if (r.action.includes(".set.")) list = [...list.filter((x) => x.id !== input.id), t(input.id, Date.parse(input.at), input.text)];
      if (r.action.includes(".remove.") || r.action.includes(".fire.")) list = list.filter((x) => x.id !== input.id);
      const output = r.action.includes(".list.") ? { reminders: list.map((x) => ({ id: x.id, text: x.text, when: "Once", nextAt: x.at })) } : {};
      if (!r.action.includes(".list.")) queueMicrotask(() => tell(r.action));
      return { status: "ok", invocation: "i", output } as never;
    });
    wireReminderTimers();
    await readReminderTimers();
  });
  afterEach(async () => { list = []; await readReminderTimers(); presenting.value = false; toasts.value = []; vi.restoreAllMocks(); vi.useRealTimers(); });

  it("is started from the island by its length, and by no other word", async () => {
    calls.length = 0;
    expect(routeAct(env, "action", "core.timer/@new", "10")).toBe("ok");
    await wait(0);
    expect(calls).toContainEqual({ action: "platform.reminder.set.v1", input: { text: "10-minute timer is up", at: new Date(T0 + 10 * MIN).toISOString() } });
    calls.length = 0;
    routeAct(env, "action", "core.timer/@new", "9000");
    routeAct(env, "action", "core.timer/@new", "rm");
    await wait(0);
    expect(calls.filter((c) => c.action.includes(".set."))).toEqual([]);
    expect(routeAct(env, "dismiss", "core.timer/@new")).toBe("ignored");
    expect(routeAct(env, "action", "dev.mini.notes/@new", "5")).toBe("ignored");
    expect(canStartTimers.peek()).toBe(true);
  });

  it("goes to a paired phone, and nothing else of the shell's own does", () => {
    expect(buildPresented(withoutShellActivities(activityState.value, [TIMER_OWNER]), [], () => "Timer", T0)).toMatchObject([{ key: "core.timer/tea", appName: "Timer", actions: [{ id: "more" }, { id: "cancel" }] }]);
    expect(buildPresented(withoutShellActivities(activityState.value, ["core.other"]), [], () => "Mini", T0)).toEqual([]);
  });

  it("counts down to it, in this window only", () => {
    expect(entry("tea")).toMatchObject({ title: "Tea", kind: "timer", endsAt: T0 + 5 * MIN });
    expect(buildPresented(activityState.value, [], () => "Mini", T0)).toHaveLength(1);
    expect(buildPresented(withoutShellActivities(activityState.value), [], () => "Mini", T0)).toEqual([]);
  });

  it("adds five minutes, and from now when its time is up", async () => {
    expect(routeAct(env, "action", "core.timer/tea", "more")).toBe("ok");
    await wait(500);
    expect(calls).toContainEqual({ action: "platform.reminder.set.v1", input: { id: "tea", text: "Tea", at: new Date(T0 + 5 * MIN + ADD_MS).toISOString() } });
    expect(entry("tea")?.endsAt).toBe(T0 + 5 * MIN + ADD_MS);
    expect(env.command).not.toHaveBeenCalled();
  });

  it("cancels it, with a way back", async () => {
    routeAct(env, "action", "core.timer/tea", "cancel");
    await wait(500);
    sweepNow(Date.now() + 1);
    expect(list).toEqual([]);
    expect(timerKeys()).toEqual([]);
    const said = toasts.value.find((x) => x.text === "Timer cancelled");
    said?.onAction?.();
    await wait(500);
    expect(list).toEqual([t("tea", T0 + 5 * MIN, "Tea")]);
    expect(entry("tea")?.title).toBe("Tea");
  });

  it("put away stays away and the reminder is kept", async () => {
    list = [t("wash", T0 + 9 * MIN, "Washing")]; // its own, since what was put away is remembered
    await readReminderTimers();
    sweepNow(Date.now() + 1);
    expect(timerKeys()).toEqual(["wash"]);
    routeAct(env, "dismiss", "core.timer/wash");
    sweepNow(Date.now() + 1);
    expect(timerKeys()).toEqual([]);
    await readReminderTimers();
    expect(timerKeys()).toEqual([]);
    expect(list).toHaveLength(1);
  });

  it("tells the reminder its time has come to the second, says so, then leaves", async () => {
    await wait(5 * MIN - 1_000);
    expect(calls.some((c) => c.action.includes(".fire."))).toBe(false);
    await wait(1_500);
    expect(calls).toContainEqual({ action: "platform.reminder.fire.v1", input: { id: "tea", due: true } });
    expect(entry("tea")).toMatchObject({ title: "Time is up: Tea" });
    expect(entry("tea")?.endedAt).toBeDefined();
    sweepNow(Date.now() + 10_000);
    expect(timerKeys()).toEqual([]);
  });

  it("says that a record is due without counting down to it", async () => {
    list = [t("due-abc", Date.now() + 1_000, "Acme, due today (Leads)")];
    await readReminderTimers();
    expect(timerKeys()).toEqual([]);
    await wait(1_500);
    expect(calls).toContainEqual({ action: "platform.reminder.fire.v1", input: { id: "due-abc", due: true } });
    expect(timerKeys()).toEqual([]);
  });

  it("one that ended just before this window opened comes at once, and an old one is left to Mini's own timer", async () => {
    list = [t("just", T0 - 20_000, "Tea"), t("old", T0 - 10 * MIN, "Old")];
    calls.length = 0;
    await readReminderTimers();
    await wait(10);
    expect(calls.filter((c) => c.action.includes(".fire.")).map((c) => c.input.id)).toEqual(["just"]);
  });

  it("one set for later starts to count down in its last hour, with nothing asked again", async () => {
    list = [t("call", T0 + 90 * MIN, "Call")];
    await readReminderTimers();
    const asked = calls.length;
    expect(entry("call")).toBeUndefined();
    await wait(30 * MIN + 100);
    expect(entry("call")?.title).toBe("Call");
    expect(calls.length).toBe(asked);
  });

  it("hides its words while presenting", () => {
    presenting.value = true;
    expect(entry("tea")).toMatchObject({ title: "Timer", actions: [] });
    presenting.value = false;
    expect(entry("tea")?.title).toBe("Tea");
  });

  it("opened, it goes to Reminders", () => {
    routeAct(env, "open", "core.timer/tea");
    expect(layout.value.items.some((i) => i.viewId === "reminders")).toBe(true);
  });
});

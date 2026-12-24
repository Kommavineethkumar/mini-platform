// @vitest-environment happy-dom
// The stopwatch in the top bar: what it counts across pauses, laps and a closed window, what its entry says, and what its buttons do.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyActivities } from "@mini/sdk/activities";
import { ISLAND_TIMER } from "@mini/sdk/island";
import { activityState, buildPresented, routeAct, sweepNow, withoutShellActivities, type RouteEnv } from "./islandActivities";
import { wireReminderTimers } from "./reminderTimers";
import { startStopwatch, stopwatch, wireStopwatch } from "./stopwatch";
import { LAPS_MAX, STOPWATCH_OWNER, begin, copied, lap, lapTimes, pause, readStopwatch, resume, stopwatchActivity, total } from "./stopwatchModel";
import { toasts } from "./store";

const S = 1000, T0 = 1_800_000_000_000;

describe("what it counts", () => {
  it("leaves pauses out, and goes on from where it was", () => {
    const paused = pause(begin(T0), T0 + 10 * S);
    expect(total(paused, T0 + 500 * S)).toBe(10 * S);
    const on = resume(paused, T0 + 500 * S);
    expect(total(on, T0 + 505 * S)).toBe(15 * S);
    // Already running: started again, it keeps its time.
    expect(resume(on, T0 + 600 * S)).toBe(on);
  });
  it("gives each lap its own length, and copies them with what was left after the last", () => {
    const s = lap(lap(begin(T0), T0 + 5 * S), T0 + 12 * S);
    expect(lapTimes(s.laps)).toEqual([5 * S, 7 * S]);
    expect(copied(s, T0 + 20 * S)).toBe("Total 0:20\nLap 1 0:05\nLap 2 0:07\nLap 3 0:08");
    expect(copied(begin(T0), T0 + 3725 * S)).toBe("1:02:05");
    // Paused there is nothing to mark, and a long one stops marking.
    expect(lap(pause(s, T0 + 20 * S), T0 + 30 * S).laps).toHaveLength(2);
    expect(Array.from({ length: 120 }).reduce<ReturnType<typeof begin>>((x) => lap(x, T0 + S), begin(T0)).laps).toHaveLength(LAPS_MAX);
  });
  it("reads only what it wrote", () => {
    const s = lap(begin(T0), T0 + S);
    expect(readStopwatch(JSON.parse(JSON.stringify(s)))).toEqual(s);
    for (const bad of [null, 4, {}, { from: "x", kept: 0 }, { from: 1, kept: -1 }]) expect(readStopwatch(bad)).toBeNull();
    expect(readStopwatch({ from: null, kept: 5, laps: ["no", 3] })).toEqual({ from: null, kept: 5, laps: [3] });
  });
  it("shows the last four laps, newest first", () => {
    let s = begin(T0);
    for (let i = 1; i <= 6; i++) s = lap(s, T0 + i * S);
    const a = stopwatchActivity(s, T0 + 7 * S).activity;
    expect(a.expanded?.rows?.map((r) => r.label)).toEqual(["Lap 6", "Lap 5", "Lap 4", "Lap 3"]);
    expect(a.subtitle).toBe("6 laps");
  });
});

describe("on the island", () => {
  const env = {} as RouteEnv;
  const entry = () => buildPresented(activityState.value, [], () => "Mini", Date.now(), { locked: false, presenting: false } as never).find((a) => a.appId === STOPWATCH_OWNER);
  const press = (label: string) => { const a = entry()!; return routeAct(env, "action", a.key, a.actions!.find((x) => x.label === label)!.id); };
  beforeEach(() => { vi.useFakeTimers({ now: T0 }); localStorage.clear(); activityState.value = emptyActivities(); stopwatch.value = null; toasts.value = []; wireStopwatch(); wireReminderTimers(); });
  afterEach(() => { stopwatch.value = null; vi.useRealTimers(); });

  it("starts from the resting island, pauses, goes on and stops with the time to copy", () => {
    routeAct(env, "action", ISLAND_TIMER.key, ISLAND_TIMER.stopwatch);
    vi.setSystemTime(T0 + 65 * S);
    expect(entry()).toMatchObject({ title: "Stopwatch", startedAt: T0 });
    press("Lap"); press("Pause");
    vi.setSystemTime(T0 + 900 * S);
    expect(entry()).toMatchObject({ compact: { text: "1:05" }, subtitle: "Paused · 1 lap" });
    expect(entry()?.actions?.map((a) => a.label)).toEqual(["Resume", "Stop"]);
    press("Resume");
    // What a paused entry said is gone, or it would stand still.
    expect(entry()?.compact).toBeUndefined();
    vi.setSystemTime(T0 + 905 * S);
    press("Stop"); sweepNow();
    expect(entry()).toBeUndefined();
    expect(toasts.value.at(-1)).toMatchObject({ text: "Stopwatch stopped at 1:10.", action: "Copy" });
  });
  it("goes on where it was after Mini was closed, and a second start keeps the time", () => {
    startStopwatch();
    expect(readStopwatch(JSON.parse(localStorage.getItem("mini.stopwatch")!))).toEqual(stopwatch.value);
    vi.setSystemTime(T0 + 30 * S);
    startStopwatch();
    expect(stopwatch.value?.from).toBe(T0);
  });
  it("put away it still counts, and another window's change shows here", () => {
    startStopwatch();
    routeAct(env, "dismiss", entry()!.key); sweepNow();
    expect(entry()).toBeUndefined();
    expect(stopwatch.value?.from).toBe(T0);
    startStopwatch();
    expect(entry()).toBeDefined();
    window.dispatchEvent(new StorageEvent("storage", { key: "mini.stopwatch", newValue: null })); sweepNow();
    expect(entry()).toBeUndefined();
  });
  it("leaves this window only for those who may have it", () => {
    startStopwatch();
    expect(Object.keys(withoutShellActivities(activityState.value).items)).toEqual([]);
    expect(Object.keys(withoutShellActivities(activityState.value, [STOPWATCH_OWNER]).items)).toHaveLength(1);
  });
});

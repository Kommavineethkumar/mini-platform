// The once-a-second sweep (islandWire.ts) moves `activityNow` only when what it feeds would show something different: an activity
// turning stale, or a countdown / elapsed-time text that ticks. Everything that reads it (remote sync, the glance, both presenters)
// otherwise re-ran every second for nothing.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { effect } from "@preact/signals";
import { compactText, emptyActivities, type LiveActivity } from "@mini/sdk/activities";
import { activityNow, activityState, buildPresented, receiveActivity, sweepEnded, sweepNow } from "./islandActivities";

const T0 = 1_000_000;
const start = (id: string, extra: Record<string, unknown> = {}) => ({ v: 1, appId: "a.one", op: "start", id, activity: { id, kind: "agent", title: id, priority: "normal", ...extra } });

/** Runs ten minutes of once-a-second sweeps; returns how often `activityNow` and a `buildPresented` consumer re-ran. */
function tenMinutes() {
  let nowWrites = -1, rebuilds = -1;
  const stopA = effect(() => { void activityNow.value; nowWrites++; });
  const stopB = effect(() => { buildPresented(activityState.value, [], (id) => id, activityNow.value); rebuilds++; });
  for (let s = 1; s <= 600; s++) sweepNow(T0 + s * 1000);
  stopA(); stopB();
  return { nowWrites, rebuilds };
}

beforeEach(() => { activityState.value = emptyActivities(); activityNow.value = T0; });

describe("activityNow churn", () => {
  it("an agent run with nothing time-based on show causes no per-second recompute", () => {
    receiveActivity(start("run"), T0);
    expect(tenMinutes()).toEqual({ nowWrites: 0, rebuilds: 0 });
  });

  it("moves once when an activity turns stale, and the presented list says so", () => {
    receiveActivity(start("run", { staleAt: T0 + 30_000 }), T0);
    expect(tenMinutes()).toEqual({ nowWrites: 1, rebuilds: 1 });
    expect(buildPresented(activityState.value, [], (id) => id, activityNow.value)[0]?.stale).toBe(true);
  });

  it("still ticks every second for a timer whose elapsed time is on show", () => {
    receiveActivity(start("t", { kind: "timer", startedAt: T0 }), T0);
    expect(tenMinutes().nowWrites).toBe(600);
    const a = activityState.value.items["a.one/t"] as LiveActivity | undefined;
    expect(a && compactText(a, activityNow.value)).toBe("10:00");
  });

  it("still ticks every second for a countdown", () => {
    receiveActivity(start("c", { kind: "progress", endsAt: T0 + 120_000 }), T0);
    let writes = -1;
    const stop = effect(() => { void activityNow.value; writes++; });
    for (let s = 1; s <= 10; s++) sweepNow(T0 + s * 1000);
    stop();
    expect(writes).toBe(10);
  });

  it("does not tick for an app's own compact text, a percentage, or an ended activity", () => {
    receiveActivity(start("a", { kind: "timer", startedAt: T0, compact: { text: "Live" } }), T0);
    receiveActivity(start("b", { kind: "download", progress: 0.5 }), T0);
    expect(tenMinutes().nowWrites).toBe(0);
  });

  it("moves when the sweep drops an ended activity", () => {
    receiveActivity(start("run"), T0);
    receiveActivity({ v: 1, appId: "a.one", op: "end", id: "run", final: {}, dismissAfterMs: 2000 }, T0);
    let writes = -1;
    const stop = effect(() => { void activityNow.value; writes++; });
    for (let s = 1; s <= 5; s++) sweepNow(T0 + s * 1000);
    stop();
    expect(Object.keys(activityState.value.items)).toHaveLength(0);
    expect(writes).toBe(1);
  });

  it("a new activity is drawn against the current time, in one update", () => {
    activityNow.value = T0 - 600_000; // the clock last moved ten minutes ago
    let runs = -1;
    const stop = effect(() => { void activityState.value; void activityNow.value; runs++; });
    receiveActivity(start("t", { kind: "timer", startedAt: T0 - 5000 }), T0);
    stop();
    expect(activityNow.value).toBe(T0);
    expect(runs).toBe(1);
  });
});

it("an ended entry goes in its time while the window is hidden too: the notch island and the menu bar show it from here", () => {
  vi.useFakeTimers({ now: T0 });
  const stop = sweepEnded();
  try {
    receiveActivity(start("run"), T0);
    expect(vi.getTimerCount()).toBe(0); // nothing to wait for while it runs
    receiveActivity({ v: 1, appId: "a.one", op: "end", id: "run", final: {}, dismissAfterMs: 2000 }, T0);
    vi.advanceTimersByTime(1500);
    expect(Object.keys(activityState.value.items)).toEqual(["a.one/run"]);
    vi.advanceTimersByTime(1000);
    expect(activityState.value.items).toEqual({});
    expect(vi.getTimerCount()).toBe(0);
  } finally { stop(); vi.useRealTimers(); }
});

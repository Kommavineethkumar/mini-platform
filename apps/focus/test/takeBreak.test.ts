// A break is kept by Focus's worker: it outlives the screen, and Mini says once when it is over.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { parseActivityCall } from "@mini/sdk/activities";
import { BREAK_KEY, breakNow, justEnded, readBreak } from "../src/takeBreak";
import worker from "../src/worker";

const MIN = 60_000, T0 = new Date(2026, 5, 3, 10).getTime();
type Args = Record<string, unknown>;
type Swap = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };
function fake(o: { noSchedule?: boolean; noIsland?: boolean } = {}) {
  const store = new Map<string, unknown>(), shown: Args[] = [], wakes = new Map<string, Args>();
  const cap = async (id: string, op: string, args: Args): Promise<unknown> => {
    if (id === "notify") { if (o.noIsland) throw new Error("no"); shown.push(args); return {}; }
    if (id === "schedule") { if (o.noSchedule) throw new Error("no"); if (op === "set") wakes.set(String(args.id), args); else wakes.delete(String(args.id)); return {}; }
    if (op === "get") return { value: store.get(String(args.key)) ?? null };
    if (op === "set" || op === "setGuarded") { store.set(String(args.key), structuredClone(args.value)); return {}; }
    const { key, expected, replacement } = args as unknown as Swap;
    if (expected.present !== store.has(key) || (expected.present && JSON.stringify(expected.value) !== JSON.stringify(store.get(key)))) return { swapped: false };
    if (replacement.present) store.set(key, structuredClone(replacement.value)); else store.delete(key);
    return { swapped: true };
  };
  const ctx = { actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => ({}), cap } as unknown as WorkerCtx;
  return { ctx, store, shown, wakes, wake: async () => worker["focus.session.alarm.v1"](wakes.get("focus.break.end")?.input as Args, ctx) };
}
const over = (shown: Args[]) => shown.filter((x) => (x.final as { title?: string } | undefined)?.title === "Break is over");

beforeEach(() => { vi.useFakeTimers({ now: T0 }); });
afterEach(() => { vi.useRealTimers(); });

it("shows the time left, wakes at the end, and says once that the break is over", async () => {
  const f = fake();
  expect(await worker["focus.break.start.v1"]({ minutes: 15 }, f.ctx)).toEqual({ until: T0 + 15 * MIN, minutes: 15 });
  expect(f.shown.at(-1)).toMatchObject({ op: "start", id: "break", kind: "timer", title: "Break", endsAt: T0 + 15 * MIN });
  expect(f.wakes.get("focus.break.end")).toMatchObject({ every: 15, action: "focus.session.alarm.v1", input: { breakUntil: T0 + 15 * MIN } });
  vi.advanceTimersByTime(5 * MIN);
  expect(await worker["focus.session.status.v1"]({}, f.ctx)).toMatchObject({ status: "idle", break: { until: T0 + 15 * MIN, minutes: 15 } });
  vi.advanceTimersByTime(10 * MIN);
  const wake = f.wakes.get("focus.break.end")?.input as Args;
  await worker["focus.break.end.v1"]({}, f.ctx); // the open screen notices first
  expect(await worker["focus.session.alarm.v1"](wake, f.ctx)).toEqual({ fired: false, completed: false });
  expect(over(f.shown)).toHaveLength(1);
  expect(f.wakes.size).toBe(0);
  expect(await worker["focus.session.status.v1"]({}, f.ctx)).toMatchObject({ break: null });
  for (const n of f.shown) expect(parseActivityCall(n)).toMatchObject({ ok: true, ignored: [] });
});

it("with Focus closed the wake-up says it; one that came early waits for the rest", async () => {
  const f = fake();
  await worker["focus.break.start.v1"]({ minutes: 5 }, f.ctx);
  vi.advanceTimersByTime(4 * MIN);
  expect(await f.wake()).toMatchObject({ fired: false });
  expect(over(f.shown)).toHaveLength(0);
  expect(f.wakes.get("focus.break.end")).toMatchObject({ every: 1 });
  vi.advanceTimersByTime(MIN);
  expect(await f.wake()).toMatchObject({ fired: true });
  expect(over(f.shown)).toHaveLength(1);
});

it("ended sooner it goes without a word, and an old wake-up never ends a newer break", async () => {
  const f = fake();
  await worker["focus.break.start.v1"]({ minutes: 5 }, f.ctx);
  const old = f.wakes.get("focus.break.end")?.input as Args;
  vi.advanceTimersByTime(MIN);
  expect(await worker["focus.break.end.v1"]({}, f.ctx)).toEqual({ ended: true });
  expect(f.shown.at(-1)).toEqual({ op: "end", id: "break", dismissAfterMs: 0 });
  await worker["focus.break.start.v1"]({ minutes: 15 }, f.ctx);
  vi.advanceTimersByTime(4 * MIN);
  await worker["focus.session.alarm.v1"](old, f.ctx);
  expect(readBreak(f.store.get(BREAK_KEY))).toMatchObject({ minutes: 15 });
  expect(over(f.shown)).toHaveLength(0);
});

it("starting a block ends the break, and a block that is on refuses one", async () => {
  const f = fake();
  await worker["focus.break.start.v1"]({}, f.ctx);
  await worker["focus.session.start.v1"]({ minutes: 25 }, f.ctx);
  expect(f.store.has(BREAK_KEY)).toBe(false);
  expect(f.shown.at(-1)).toMatchObject({ op: "start", id: "block" });
  await expect(worker["focus.break.start.v1"]({}, f.ctx)).rejects.toMatchObject({ code: "conflict", message: "A focus block is on. Finish it before you take a break." });
});

it("refuses a length a break cannot have and another workspace, and works without the island or the wake-up", async () => {
  const f = fake({ noSchedule: true, noIsland: true });
  for (const minutes of [0, 61, 2.5, "5"]) await expect(worker["focus.break.start.v1"]({ minutes }, f.ctx)).rejects.toMatchObject({ code: "invalid_input" });
  await expect(worker["focus.break.start.v1"]({ minutes: 5, expectedWorkspace: "other" }, f.ctx)).rejects.toThrow("Workspace changed");
  await worker["focus.break.start.v1"]({ minutes: 5 }, f.ctx);
  expect(await worker["focus.break.end.v1"]({}, f.ctx)).toEqual({ ended: true });
  expect(await worker["focus.break.end.v1"]({}, f.ctx)).toEqual({ ended: false });
});

it("reads only what is a break", () => {
  for (const raw of [null, "x", {}, { until: "1", minutes: 5 }, { until: 1, minutes: 500 }]) expect(readBreak(raw)).toBeNull();
  expect(breakNow({ until: T0, minutes: 5 }, T0)).toBeNull();
});

it("a block has just ended for a quarter of an hour, by when it ran out and not by when the computer woke to write it down", () => {
  const ago = (min: number) => new Date(T0 - min * MIN).toISOString();
  expect([0, 14, 15, 300].map((m) => justEnded({ completedAt: ago(m), endsAt: ago(m - 10) }, T0))).toEqual([true, true, false, false]);
  expect(justEnded({ completedAt: ago(0), endsAt: ago(600) }, T0)).toBe(false);
  // Finished from a pause: its first end passed long ago and says nothing.
  expect(justEnded({ completedAt: ago(1), endsAt: ago(60), remainingMs: 5 * MIN }, T0)).toBe(true);
  expect(justEnded({}, T0)).toBe(true);
});

it("gives way to a cancelled block that is brought back, and never says that it is over in the middle of it", async () => {
  const f = fake();
  await worker["focus.session.start.v1"]({ minutes: 50 }, f.ctx);
  await worker["focus.session.cancel.v1"]({}, f.ctx);
  await worker["focus.break.start.v1"]({ minutes: 5 }, f.ctx);
  await worker["focus.session.restore.v1"]({}, f.ctx);
  expect(f.store.has(BREAK_KEY)).toBe(false);
  expect(f.wakes.has("focus.break.end")).toBe(false);
  expect(f.shown).toContainEqual({ op: "end", id: "break", dismissAfterMs: 0 });
  expect(over(f.shown)).toHaveLength(0);
  expect(await worker["focus.session.status.v1"]({}, f.ctx)).toMatchObject({ status: "active", break: null });
});

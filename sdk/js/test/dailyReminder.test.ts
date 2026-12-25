import { afterEach, describe, expect, it, vi } from "vitest";
import { dailyReminder, isClock, type Said } from "../src/dailyReminder";
import { nextOffsetMinutes } from "../src/dates";
import type { WorkerCtx } from "../src/worker";

const daily = dailyReminder({ app: "dev.mini.test", action: "test.remind.v1", entry: "evening", label: "Evening reminder", at: "20:00" });
const SELF = { kind: "app", appId: "dev.mini.test" };

/** Mini's schedule, the app's storage and what was told, with nothing else behind them. */
function fake() {
  const entries = new Map<string, Record<string, unknown>>(), kv = new Map<string, unknown>(), told: unknown[] = [], calls: string[] = [];
  const cap = async (c: string, op: string, a: Record<string, unknown> = {}): Promise<unknown> => {
    calls.push(`${c} ${op}`);
    if (c === "schedule" && op === "list") return { schedules: [...entries.values()] };
    if (c === "schedule" && op === "remove") return entries.delete(String(a.id));
    if (c === "schedule") return entries.set(String(a.id), { id: a.id, enabled: true, tzOffsetMinutes: a.tzOffsetMinutes, spec: { at: a.daily }, was: a });
    if (c === "notify") return told.push(a);
    return op === "get" ? { value: kv.get(String(a.key)) } : kv.set(String(a.key), a.value);
  };
  const ctx = (settings: object, actor: object = SELF) => ({ cap, settings, actor }) as unknown as WorkerCtx;
  return { entries, told, calls, cap: cap as Parameters<typeof daily.keep>[0], fire: (say: Said | null, settings: object = { remind: true }, actor?: object) => daily.run(ctx(settings, actor), async () => say) };
}
const at = (day: number, hour: number) => vi.setSystemTime(new Date(2026, 11, day, hour));
afterEach(() => { vi.useRealTimers(); });

describe("the settings", () => {
  it("are off, at the app's usual time, until the person chooses", () => {
    expect(daily.read(undefined)).toEqual({ on: false, at: "20:00" });
    expect(daily.read({ remind: true, remindAt: "7:00" })).toEqual({ on: true, at: "20:00" });
    expect(daily.read({ remind: true, remindAt: "07:00" })).toEqual({ on: true, at: "07:00" });
    expect(["24:00", "9:00", 9, ""].some(isClock)).toBe(false);
  });
});

describe("the entry in Mini's schedule", () => {
  it("is set once, moved with the time or the clocks, and removed when it is off", async () => {
    const m = fake(), sets = () => m.calls.filter((c) => c === "schedule set").length;
    await daily.keep(m.cap, { on: true, at: "20:00" }); await daily.keep(m.cap, { on: true, at: "20:00" });
    expect(sets()).toBe(1);
    expect(m.entries.get("evening")?.was).toEqual({ id: "evening", action: "test.remind.v1", daily: "20:00", tzOffsetMinutes: nextOffsetMinutes("20:00"), catchUp: true, label: "Evening reminder" });
    await daily.keep(m.cap, { on: true, at: "21:00" });
    (m.entries.get("evening") as { tzOffsetMinutes: number }).tzOffsetMinutes += 60; await daily.keep(m.cap, { on: true, at: "21:00" });
    expect(sets()).toBe(3);
    await daily.keep(m.cap, { on: false, at: "21:00" }); await daily.keep(m.cap, { on: false, at: "21:00" });
    expect([m.entries.size, m.calls.filter((c) => c === "schedule remove").length]).toEqual([0, 1]);
  });
});

describe("a run", () => {
  it("says it once a day, at its time or later, and not on a day with nothing to say", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); const m = fake();
    at(24, 2); expect(await m.fire("Two left")).toEqual({ sent: false });
    at(24, 20); expect(await m.fire(null)).toEqual({ sent: false });
    expect(await m.fire("Two left")).toEqual({ sent: true });
    at(24, 21); expect(await m.fire("One left")).toEqual({ sent: false });
    at(25, 20); expect(await m.fire({ text: "Your turn", open: { side: "shared" } })).toEqual({ sent: true });
    expect(m.told).toEqual([
      { text: "Two left", action: "Open", view: { viewId: "main" }, deliver: true },
      { text: "Your turn", action: "Open", view: { viewId: "main", params: { side: "shared" } }, deliver: true },
    ]);
  });
  it("is the reminder's own: nobody else starts it, and one that was turned off takes its entry out", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); at(24, 20); const m = fake();
    for (const actor of [{ kind: "user" }, { kind: "agent" }, { kind: "app", appId: "dev.mini.other" }]) await expect(m.fire("Two left", undefined, actor)).rejects.toMatchObject({ code: "forbidden" });
    await daily.keep(m.cap, { on: true, at: "20:00" });
    expect(await m.fire("Two left", { remind: false })).toEqual({ sent: false });
    expect([m.entries.size, m.told.length]).toEqual([0, 0]);
  });
});

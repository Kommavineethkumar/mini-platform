// A block cut short, for the Dashboard's "Back to" (src/cutShort.ts), and who may be told of it.
import type { WorkerCtx } from "@mini/sdk/worker";
import { describe, expect, it } from "vitest";
import { againOf, cutOf, presetFor } from "../src/cutShort";
import worker from "../src/worker";

const NOW = new Date(2026, 11, 24, 15, 0).getTime(), MIN = 60_000, iso = (t: number) => new Date(t).toISOString();
const cancelled = (o = {}) => ({ title: "Poster text", status: "cancelled", completedAt: iso(NOW - 30 * MIN), endsAt: iso(NOW - 18 * MIN), ...o });

describe("a block cut short", () => {
  it("is one cancelled today with time left and words of its own", () => {
    expect(cutOf(cancelled(), NOW)).toEqual({ block: { title: "Poster text", minutesLeft: 12, at: NOW - 30 * MIN } });
    expect(cutOf(cancelled({ remainingMs: 7 * MIN }), NOW).block?.minutesLeft).toBe(7);
    for (const no of [undefined, cancelled({ status: "completed" }), cancelled({ title: " " }), cancelled({ endsAt: iso(NOW - 27 * MIN) }), cancelled({ completedAt: iso(NOW - 26 * 60 * MIN) }), cancelled({ completedAt: "x" })]) expect(cutOf(no, NOW)).toEqual({});
  });
  it("opens Focus with its words and the shortest length that covers what was left", () => {
    expect(againOf({ again: { title: " Poster\n text ", minutes: 12 } })).toEqual({ title: "Poster text", minutes: 12 });
    for (const no of [null, {}, { again: "x" }, { again: { title: 3 } }]) expect(againOf(no)).toBeNull();
    const presets = [{ minutes: 50 }, { minutes: 15 }, { minutes: 25 }];
    expect([12, 16, 90].map((m) => presetFor(presets, m)?.minutes)).toEqual([15, 25, 50]);
    expect(presetFor([], 5)).toBeUndefined();
  });
  it("tells the person and the Dashboard, and no one else", async () => {
    const ctx = (actor: unknown, task?: string) => ({ actor, task, context: { workspace: "w" }, settings: {}, log() {}, invoke: async () => null, cap: async () => ({ value: null }) }) as unknown as WorkerCtx;
    const ask = async (c: WorkerCtx) => worker["focus.session.cut.v1"]({}, c);
    expect(await ask(ctx({ kind: "user" }))).toEqual({});
    expect(await ask(ctx({ kind: "app", appId: "dev.mini.dashboard" }))).toEqual({});
    for (const c of [ctx({ kind: "app", appId: "com.other" }), ctx({ kind: "agent", runId: "r" }), ctx({ kind: "app", appId: "dev.mini.dashboard" }, "t1")]) await expect(ask(c)).rejects.toMatchObject({ code: "forbidden" });
  });
});

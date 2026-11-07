import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import { dayKey, goalOf, lastDays, requireMl, todayWidget } from "../src/core";

/** A fake ctx with an in-memory storage.kv: enough to test actions without the host. */
function fakeCtx(settings: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>();
  const ctx = {
    log: () => {}, settings, actor: { kind: "user" }, context: { workspace: "local:test" },
    cap: async (_c: string, op: string, a: any) => (op === "get" ? { value: kv.get(a.key) ?? null } : (kv.set(a.key, a.value), {})),
  } as unknown as WorkerCtx;
  return { ctx, kv };
}

describe("water actions", () => {
  it("adds up what is logged today", async () => {
    const { ctx } = fakeCtx();
    await worker["water.log.v1"]({ ml: 250 }, ctx);
    expect(await worker["water.log.v1"]({ ml: 500 }, ctx)).toEqual({ todayMl: 750, goalMl: 2000 });
    expect(await worker["water.today.v1"]({}, ctx)).toEqual({ todayMl: 750, goalMl: 2000 });
  });
  it("uses the goal from settings", async () => {
    const { ctx } = fakeCtx({ goalMl: 3000 });
    expect((await worker["water.today.v1"]({}, ctx)).goalMl).toBe(3000);
  });
  it("rejects amounts that make no sense", async () => {
    const { ctx } = fakeCtx();
    await expect(worker["water.log.v1"]({ ml: 0 }, ctx)).rejects.toThrow(/between 1 and 5000/);
    expect(() => requireMl(1.5)).toThrow();
  });
});

describe("widget data", () => {
  it("is a metric with a delta against yesterday", async () => {
    const { ctx, kv } = fakeCtx();
    kv.set(dayKey(Date.now() - 86_400_000), 1000);
    await worker["water.log.v1"]({ ml: 1500 }, ctx);
    const w = await worker["water.widget.today.v1"]({}, ctx);
    expect(w).toMatchObject({ kind: "metric", value: 1500, unit: "ml", delta: { value: 500, good: true }, caption: "500 ml to go of 2000 ml" });
  });
  it("says when the goal is reached", () => {
    expect(todayWidget(2100, 0, 2000).caption).toBe("Goal reached");
  });
  it("is a bar chart with one point per day, oldest first", async () => {
    const { ctx } = fakeCtx();
    await worker["water.log.v1"]({ ml: 400 }, ctx);
    const w = await worker["water.widget.week.v1"]({ days: 5 }, ctx);
    expect(w.kind).toBe("chart");
    expect(w.series[0]!.points).toHaveLength(5);
    expect(w.series[0]!.points[4]![1]).toBe(400);
  });
  it("passes the SDK's shape check (null means valid)", async () => {
    const { ctx } = fakeCtx();
    await worker["water.log.v1"]({ ml: 300 }, ctx);
    expect(checkWidgetData(await worker["water.widget.today.v1"]({}, ctx))).toBeNull();
    expect(checkWidgetData(await worker["water.widget.week.v1"]({ days: 7 }, ctx))).toBeNull();
    expect(checkWidgetData({ kind: "chart" })).toMatch(/series/);
  });
  it("lastDays ends today and goalOf ignores junk", () => {
    expect(lastDays(3, Date.UTC(2026, 10, 7)).map((d) => d.label)).toEqual(["Thu", "Fri", "Sat"]);
    expect(goalOf({ goalMl: "lots" })).toBe(2000);
  });
});

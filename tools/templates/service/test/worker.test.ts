import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fakeCtx";

describe("__NS__.run.v1", () => {
  it("counts its runs", async () => {
    const { ctx } = fakeCtx();
    expect((await worker["__NS__.run.v1"]({}, ctx)).runs).toBe(1);
    expect((await worker["__NS__.run.v1"]({}, ctx)).runs).toBe(2);
  });
});

describe("__NS__.schedule.v1", () => {
  it("schedules the job through the schedule capability", async () => {
    const { ctx, calls } = fakeCtx();
    expect(await worker["__NS__.schedule.v1"]({ every: "15m" }, ctx)).toEqual({ scheduled: "15m" });
    expect(calls[0]).toMatchObject({ capability: "schedule", op: "set", args: { action: "__NS__.run.v1", every: "15m" } });
  });
});

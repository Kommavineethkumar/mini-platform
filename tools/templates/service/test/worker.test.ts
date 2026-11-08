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

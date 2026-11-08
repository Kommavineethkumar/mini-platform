import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fakeCtx";

describe("__NS__.handle.v1", () => {
  it("answers the host's call", async () => {
    expect(await worker["__NS__.handle.v1"]({ value: "hi" }, fakeCtx().ctx)).toEqual({ value: "hi" });
  });
  it("copes with no input", async () => {
    expect(await worker["__NS__.handle.v1"]({}, fakeCtx().ctx)).toEqual({ value: "" });
  });
});

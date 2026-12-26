import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fakeCtx";

const run = (text?: string) => worker["__NS__.handle.v1"]({ text, scope: "file", name: "a.txt", language: "" }, fakeCtx().ctx);

describe("__NS__.handle.v1", () => {
  it("sends back the changed text", async () => {
    expect(await run("one  \ntwo\t\n")).toEqual({ text: "one\ntwo\n" });
  });
  it("says so when there is nothing to change", async () => {
    expect(await run("one\n")).toEqual({ message: "Nothing to change." });
    expect(await run(undefined)).toEqual({ message: "Nothing to change." });
  });
});

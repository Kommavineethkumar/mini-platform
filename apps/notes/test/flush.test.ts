import { expect, it } from "vitest";
import { flushPending } from "../src/core";

it("drains edits queued during a save and leaves failed edits pending", async () => {
  let pending = "first";
  const saved: string[] = [];
  const save = async () => {
    const text = pending;
    pending = "";
    saved.push(text);
    if (text === "first") pending = "second";
    return true;
  };
  expect(await flushPending(save, () => !!pending)).toBe(true);
  expect(saved).toEqual(["first", "second"]);
  pending = "unsaved";
  expect(await flushPending(async () => false, () => !!pending)).toBe(false);
  expect(pending).toBe("unsaved");
});

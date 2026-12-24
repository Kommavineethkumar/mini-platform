import { expect, it } from "vitest";
import { rowAfter } from "../src/rowAfter";

it("goes on with the next row, or the one before the last", () => {
  const rows = ["a", "b", "c"];
  expect([rowAfter(rows, "a"), rowAfter(rows, "c"), rowAfter(rows, "x"), rowAfter(["a"], "a")]).toEqual(["b", "b", undefined, undefined]);
});

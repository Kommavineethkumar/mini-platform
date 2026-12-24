import { expect, it } from "vitest";
import { leftParts, short } from "./found";

it("counts what is left out by reason, the most first", () => {
  const p = leftParts([{ line: 2, text: "a", reason: "amount" }, { line: 3, text: "b\n c", reason: "name" }, { text: "", reason: "name" }], { amount: ["has no amount", "have no amount"], name: ["has no name", "have no name"] });
  expect(p).toEqual({ leftOut: 3, leftReasons: ["2 rows have no name.", "1 row has no amount."], leftRows: [{ line: 2, text: "a", reason: "has no amount" }, { line: 3, text: "b c", reason: "has no name" }, { text: "", reason: "has no name" }] });
  expect(short("👍".repeat(100), 5)).toBe("👍👍👍👍…");
});

// @vitest-environment happy-dom
import { expect, it } from "vitest";
import sums from "../src/core/ready/pages/sums";
import { use } from "./readyHands";

// The way to 7 x 20 was "7 x 20 is 140, and 7 x 0 is 0", which helps nobody.
it("Sums practice: shows a way to a sum with a round number", { timeout: 60_000 }, () => use(sums, async (by) => {
  await by.press("Do not know yet");
  expect(by.text("#said")).toContain("7 × 2 is 14, and ten times that is 140.");
}, { "app:round": { plan: { mode: "mixed", tables: [], ops: ["×"], level: 2, also: false, timed: false }, what: "Times, hard", qs: [{ a: 7, b: 20, op: "×" }, { a: 3, b: 13, op: "×" }], at: 0, told: null, ms: 0 }, "app:view": "sums" }));

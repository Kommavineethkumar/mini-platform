import { expect, it } from "vitest";
import { isStill } from "../src/undo";

it("holds while the fields that a change left are as it left them", () => {
  const now = { name: "The flat", people: ["Asha"], rule: { times: 3, every: "week" }, note: "" };
  expect(isStill({ name: "The flat" }, now)).toBe(true);
  // Mini's host keeps the keys of an object in an order of its own.
  expect(isStill({ rule: { every: "week", times: 3 }, people: ["Asha"] }, now)).toBe(true);
  expect(isStill({ name: "Flat" }, now)).toBe(false);
  expect(isStill({ name: "The flat", people: ["Asha", "Ben"] }, now)).toBe(false);
  expect(isStill({}, now)).toBe(true);
});
it("takes what is not there as empty, and asks nothing when there is nothing to hold it to", () => {
  expect(isStill({ due: null }, {})).toBe(true);
  expect(isStill({ due: undefined }, { due: null })).toBe(true);
  expect(isStill({ due: "" }, {})).toBe(false);
  expect(isStill(undefined, { name: "Flat" })).toBe(true);
  expect(isStill("name", { name: "Flat" })).toBe(false);
});

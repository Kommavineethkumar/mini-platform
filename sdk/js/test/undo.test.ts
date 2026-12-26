import { expect, it } from "vitest";
import { isStill, leftAs } from "../src/undo";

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
it("keeps a long text or a list as a short mark, which still tells whether it was changed", () => {
  const now = { name: "Legs", note: "A long note. ".repeat(300), exercises: [{ id: "squat", sets: [{ reps: 5, weight: 60 }] }] }, left = leftAs(now);
  expect(left.name).toBe("Legs");
  expect(JSON.stringify(left).length).toBeLessThan(120);
  expect(isStill(JSON.parse(JSON.stringify(left)), now)).toBe(true);
  expect(isStill(left, { ...now, note: `${now.note}!` })).toBe(false);
  expect(isStill(left, { ...now, exercises: [{ id: "squat", sets: [{ reps: 6, weight: 60 }] }] })).toBe(false);
});

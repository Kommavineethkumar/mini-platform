import { expect, it } from "vitest";
import { shortLength, startsIn } from "../src/lengths";

const min = 60_000;

it("says how long an event lasts in short plain words", () => {
  expect(shortLength(15 * min)).toBe("15 min");
  expect(shortLength(60 * min)).toBe("1 hr");
  expect(shortLength(90 * min)).toBe("1 hr 30 min");
  expect(shortLength(0)).toBe("1 min");
});

it("counts down to the next event, rounding up", () => {
  expect(startsIn(25 * min)).toBe("In 25 min");
  expect(startsIn(10_000)).toBe("In 1 min");
  expect(startsIn(125 * min - 30_000)).toBe("In 2 hr 5 min");
});

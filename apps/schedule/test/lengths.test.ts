import { expect, it } from "vitest";
import { shortLength, startsIn, timeLeft } from "../src/lengths";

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

it("says how much of a live event is left, rounding up", () => {
  expect(timeLeft(20 * min)).toBe("20 min left");
  expect(timeLeft(5_000)).toBe("1 min left");
  expect(timeLeft(65 * min - 10_000)).toBe("1 hr 5 min left");
});

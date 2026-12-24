import { describe, expect, it } from "vitest";
import { freeLeft, shortLength, startsIn, timeLeft, isoWeek } from "../src/lengths";
import { USUAL } from "../src/workHours";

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

it("counts the free working time left today, from now until 6 PM", () => {
  const day = new Date(2024, 1, 5).getTime();
  const at = (h: number, m = 0) => day + (h * 60 + m) * min;
  expect(freeLeft([], day, at(9, 30), USUAL)).toBe((8 * 60 + 30) * min);
  expect(freeLeft([{ start: at(10), end: at(11) }, { start: at(10, 30), end: at(12) }], day, at(9, 30), USUAL)).toBe((6 * 60 + 30) * min);
  expect(freeLeft([{ start: at(7), end: at(19) }], day, at(9), USUAL)).toBe(0);
  expect(freeLeft([], day, at(19), USUAL)).toBe(0);
});

describe("isoWeek", () => {
  it("numbers weeks the ISO way, across year ends", () => {
    expect(isoWeek(new Date(2026, 11, 17).getTime())).toBe(51);
    expect(isoWeek(new Date(2027, 0, 1).getTime())).toBe(53);
    expect(isoWeek(new Date(2026, 0, 1).getTime())).toBe(1);
    expect(isoWeek(new Date(2024, 11, 30).getTime())).toBe(1);
  });
});

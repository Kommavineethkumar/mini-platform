import { expect, it } from "vitest";
import { foldShift } from "./inboxFold";

it("moves the list as far as an unfolded group needs, and never past its first line", () => {
  const list = { top: 100, bottom: 500 };
  expect(foldShift(list, { top: 200, bottom: 300 })).toBe(0); // all of it shows
  expect(foldShift(list, { top: 440, bottom: 560 })).toBe(88);
  expect(foldShift(list, { top: 300, bottom: 1400 })).toBe(172); // taller than the list: from its first line on
  expect(foldShift(list, { top: 90, bottom: 1400 })).toBe(0);
});

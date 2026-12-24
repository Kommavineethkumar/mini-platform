import { expect, it } from "vitest";
import { peakOf } from "../src/core/peak";

it("finds the highest reading and when it last was", () => {
  expect(peakOf([{ t: 1, value: 3 }, { t: 2, value: 9 }, { t: 3, value: 9 }, { t: 4, value: 1 }])).toEqual({ value: 9, t: 3 });
});
it("says nothing with one reading, no use, or readings that are not numbers", () => {
  expect(peakOf([{ t: 1, value: 3 }])).toBeNull();
  expect(peakOf([{ t: 1, value: 0 }, { t: 2, value: 0 }])).toBeNull();
  expect(peakOf([{ t: 1, value: Number.NaN }, { t: 2, value: 2 }])).toEqual({ value: 2, t: 2 });
});

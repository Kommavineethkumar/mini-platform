import { expect, it } from "vitest";
import { IN_SIGHT_MS, cardInSight, noteCardInSight } from "./cardInSight";

it("counts a tab's page as in use for a while after its card was last asked for, one tab at a time", () => {
  expect(cardInSight("a", 0)).toBe(false);
  noteCardInSight("a", 1_000);
  expect(cardInSight("a", 1_000 + IN_SIGHT_MS - 1)).toBe(true);
  expect(cardInSight("b", 1_000)).toBe(false);
  expect(cardInSight("a", 1_000 + IN_SIGHT_MS)).toBe(false);
  noteCardInSight("b", 2_000);
  expect(cardInSight("a", 2_000)).toBe(false);
});

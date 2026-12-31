// @vitest-environment happy-dom
// Apps a team shares at a desk (Front desk, Access desk, Field jobs, Guest rooms): what was written down before is not lost by the next step.
import { expect, it } from "vitest";
import hotel from "../src/core/ready/pages/hotel";
import { day } from "./readyDesk";
import { drawn, type Kept, use } from "./readyHands";

it("Guest rooms: rooms from one to another of which none is there are said to be wrong, not left out without a word", { timeout: 30_000 }, () => use(hotel, async (by) => {
  await by.press("Add rooms");
  await by.fill({ list: "101-104" });
  await by.press("Plan today");
  await by.fill({ out: "301-305" });
  expect(by.text("#say-error")).toBe("There is no room 301-305.");
  // Of a floor with gaps in it, the ones that are there.
  await by.fill({ out: "103-120" });
  expect(by.kept.rooms?.all().filter((r) => !r.demo && r.plan === "Leaves").map((r) => r.room)).toEqual(["103", "104"]);
}));

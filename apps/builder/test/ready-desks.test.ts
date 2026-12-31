// @vitest-environment happy-dom
// Apps a team shares at a desk (Front desk, Access desk, Field jobs, Guest rooms): what was written down before is not lost by the next step.
import { expect, it } from "vitest";
import hotel from "../src/core/ready/pages/hotel";
import jobs from "../src/core/ready/pages/jobs";
import { day } from "./readyDesk";
import { drawn, type Kept, use } from "./readyHands";

it("Field jobs: two jobs that have no day yet are not at the same time", { timeout: 30_000 }, () => use(jobs, async (by) => {
  const add = (what: string, v: object) => by.kept.jobs?.add({ what, at: "09:00", who: "Ben Hall", ...v });
  add("Fit a lamp", {}); add("Fix a tap", {});
  await by.press("Next days");
  expect(by.text("#plan")).toContain("No day yet");
  expect(by.text("#plan")).not.toContain("another job at this time");
  add("Paint a door", { day: day(1) }); add("Oil a gate", { day: day(1) });
  await drawn();
  expect(by.text("#plan").match(/another job at this time/g)).toHaveLength(2);
}));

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

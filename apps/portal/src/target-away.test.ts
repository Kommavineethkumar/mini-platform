import { expect, it } from "vitest";
import { targetAway } from "./projects";

const at = (target: string, closed = false) => targetAway(target, "2026-12-26", closed);

it("says how far off a target date is once it is near or past", () => {
  expect(at("2026-12-23")).toEqual({ words: "3 days ago", past: true });
  expect(at("2026-12-25")).toEqual({ words: "yesterday", past: true });
  expect(at("2026-12-26")).toEqual({ words: "today", past: false });
  expect(at("2026-12-27")).toEqual({ words: "tomorrow", past: false });
  expect(at("2027-01-05")).toEqual({ words: "in 10 days", past: false });
});

it("says nothing for one further off, for a closed project, or for no date at all", () => {
  expect(at("2027-01-10")).toBeUndefined();
  expect(at("2026-12-23", true)).toBeUndefined();
  expect(at("soon")).toBeUndefined();
});

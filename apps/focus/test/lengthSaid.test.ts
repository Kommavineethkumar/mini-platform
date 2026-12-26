import { expect, it } from "vitest";
import { lengthSaid } from "../src/lengthSaid";

it("reads a length at the end of a line, in the ways people write one", () => {
  const said = (line: string) => { const s = lengthSaid(line); return s && [s.title, s.minutes]; };
  expect(said("Write the report for 45 min")).toEqual(["Write the report", 45]);
  expect(said("Email 20m")).toEqual(["Email", 20]);
  expect(said("Review, 90 minutes")).toEqual(["Review", 90]);
  expect(said("Read 1.5 h")).toEqual(["Read", 90]);
  expect(said("Read 1h30")).toEqual(["Read", 90]);
  expect(said("Read for an hour and a half")).toEqual(["Read", 90]);
  expect(said("Read for half an hour")).toEqual(["Read", 30]);
  expect(said("Piano one hour")).toEqual(["Piano", 60]);
});
it("leaves a line alone that says none, or one that no block can have", () => {
  for (const line of ["Write the report", "45 min", "Chapter 12", "Fix 5 min bug", "Stretch 5 min", "Plan 300 minutes", "Half an hour", "1 h 30 min", ""]) expect(lengthSaid(line)).toBeNull();
});

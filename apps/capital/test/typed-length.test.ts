import { expect, it } from "vitest";
import { typedLength } from "../src/typedLength";

it("takes a length off the end of a title", () => {
  const of = (t: string) => { const m = typedLength(t); return m && [m.words, m.minutes]; };
  expect(of("Call the bank 15 min")).toEqual(["Call the bank", 15]);
  expect(of("Read the paper for 45 minutes")).toEqual(["Read the paper", 45]);
  expect(of("Write tests, 1.5 hours")).toEqual(["Write tests", 90]);
  expect(of("Write tests 2h")).toEqual(["Write tests", 120]);
  expect(of("Write tests 1h 30min")).toEqual(["Write tests", 90]);
  expect(of("Write tests 1 hour and 15 minutes")).toEqual(["Write tests", 75]);
  expect(of("Tidy up half an hour")).toEqual(["Tidy up", 30]);
  expect(of("Tidy up for an hour")).toEqual(["Tidy up", 60]);
});

it("leaves words alone whose number is about something else", () => {
  for (const t of ["Call the bank", "15 min", "Reply in 10 min", "Cut the talk by 5 minutes", "Record the first 5 minutes", "Stretch every 2 hours", "Plan 10-15 min", "Run 5 to 10 min",
    "Run 5 m", "Keep it under 30 min", "Open 24 hours", "Do 0 min", "Chapter 15", "Fix the 5 min"]) expect(typedLength(t), t).toBeNull();
});

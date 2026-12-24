// The one line above the days: which part of Schedule has it.
import { expect, it } from "vitest";
import { LINES, pickLine } from "../src/dayLine";

it("is nobody's when nothing has something to say", () => expect(pickLine({})).toBeNull());

it("goes to the first in the order that has something to say, whatever else does", () => {
  for (const [i, line] of LINES.entries()) {
    expect(pickLine(Object.fromEntries(LINES.slice(i).map((l) => [l, true])))).toBe(line);
    expect(pickLine({ [line]: true })).toBe(line);
  }
});

it("puts what the person began and who waits for them before a plan that changed, and that before any new plan", () => {
  expect(pickLine({ draft: true, covered: true, fit: true })).toBe("draft");
  expect(pickLine({ question: true, covered: true })).toBe("question");
  expect(pickLine({ covered: true, late: true, missed: true, plan: true, fit: true, hold: true })).toBe("covered");
  expect(pickLine({ missed: true, plan: true, fit: true })).toBe("missed");
  expect(pickLine({ plan: true, fit: true, hold: true })).toBe("plan");
  expect(pickLine({ covered: false, fit: true, hold: true })).toBe("fit");
});

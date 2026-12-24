// Steps are lines of a task's notes with a box in front, read and written without touching the rest.
import { describe, expect, it } from "vitest";
import { addSteps, openSteps, stepLines, stepsIn, tickStep } from "../src/steps";

const NOTES = "For the open day.\n\n- [ ] Book the hall\n* [x] Ask Priya\n- not a step\n```\n- [ ] in code\n```\nThe end";

describe("steps", () => {
  it("are the lines with a box, whatever the mark, and not the ones in code", () => {
    expect(stepsIn(NOTES)).toEqual([{ line: 2, text: "Book the hall", done: false }, { line: 3, text: "Ask Priya", done: true }]);
    expect(stepsIn("Nothing [here]\n- [ ]\n- [?] what")).toEqual([]);
  });
  it("tick and open again, leaving everything else as it was", () => {
    const [hall] = stepsIn(NOTES);
    if (!hall) throw new Error("no step");
    const ticked = tickStep(NOTES, hall, true);
    expect(ticked).toBe(NOTES.replace("- [ ] Book", "- [x] Book"));
    expect(tickStep(ticked, { ...hall, done: true }, false)).toBe(NOTES);
  });
  it("tick the step that was meant when lines moved, and nothing when it has gone", () => {
    const [hall] = stepsIn(NOTES);
    if (!hall) throw new Error("no step");
    expect(tickStep(`One more line\n${NOTES}`, hall, true)).toContain("- [x] Book the hall");
    expect(tickStep("- [ ] Another", { ...hall, line: 0 }, true)).toBe("- [ ] Another");
  });
  it("are added after the last one, or at the end, and never past what a board takes", () => {
    expect(addSteps(NOTES, ["Print flyers"])?.split("\n").slice(2, 5)).toEqual(["- [ ] Book the hall", "* [x] Ask Priya", "- [ ] Print flyers"]);
    expect(addSteps("Some words\n", ["A", "B"])).toBe("Some words\n\n- [ ] A\n- [ ] B");
    expect(addSteps("", ["A"])).toBe("- [ ] A");
    expect(addSteps("x".repeat(9_995), ["A"])).toBeNull();
  });
  it("come from a pasted list without its marks", () => {
    expect(stepLines("1. Book\r\n2) Pay\n\n- [x] Go\n• Rest\n  ")).toEqual(["Book", "Pay", "Go", "Rest"]);
    expect(stepLines("2 vans")).toEqual(["2 vans"]);
  });
  it("are all open in a copy", () => { expect(openSteps(NOTES)).toBe(NOTES.replace("[x]", "[ ]")); });
});

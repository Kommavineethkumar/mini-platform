import { describe, expect, it } from "vitest";
import { nearestIndex } from "../src/keys";
import { addLabel, labelChoices } from "../src/labelPick";

const tasks = [["Docs", "bug"], ["bug"], ["Bug", "Decision"], ["Launch", "blocked"], []].map((labels) => ({ labels }));

describe("labels used on the board", () => {
  it("offers the most used first, once each, without those the task has or those with their own control", () => {
    expect(labelChoices(tasks, "")).toEqual(["bug", "Docs", "Launch"]);
    expect(labelChoices(tasks, "BUG")).toEqual(["Docs", "Launch"]);
    expect(labelChoices(tasks, "", 1)).toEqual(["bug"]);
  });
  it("follows what is being typed, and offers the rest when nothing starts that way", () => {
    expect(labelChoices(tasks, "bug, la")).toEqual(["Launch"]);
    expect(labelChoices(tasks, "zz")).toEqual(["bug", "Docs", "Launch"]);
  });
  it("completes a half-typed word and keeps a whole one", () => {
    expect(addLabel("", "Docs")).toBe("Docs");
    expect(addLabel("bug, la", "Launch")).toBe("bug, Launch");
    expect(addLabel("bug, customer", "Launch")).toBe("bug, customer, Launch");
    expect(addLabel("bug, ", "Launch")).toBe("bug, Launch");
  });
});

it("goes to the card level with this one in the next column", () => {
  expect(nearestIndex([10, 60, 200], 70)).toBe(1);
  expect(nearestIndex([10, 60, 200], 900)).toBe(2);
  expect(nearestIndex([], 5)).toBe(-1);
});

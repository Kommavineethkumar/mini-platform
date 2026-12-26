import { describe, expect, it } from "vitest";
import { waitingColumns } from "../src/waiting";

const cols = (...names: string[]) => names.map((name) => ({ id: name.toLowerCase(), name }));
const waits = (...names: string[]) => [...waitingColumns(cols(...names), names[names.length - 1]?.toLowerCase())];

describe("columns work waits in", () => {
  it("knows the four boards a team can start from", () => {
    expect(waits("To do", "Doing", "Review", "Done")).toEqual(["to do"]);
    expect(waits("Backlog", "To do", "In progress", "In review", "Done")).toEqual(["backlog", "to do"]);
    expect(waits("Ideas", "Planned", "In progress", "In review", "Published")).toEqual(["ideas", "planned"]);
    expect(waits("New", "Open", "Waiting on customer", "Resolved")).toEqual(["new"]);
  });
  it("stops at the first column that is under way, and never takes the done one", () => {
    expect(waits("Anything", "Building", "Next", "Done")).toEqual(["anything"]);
    expect(waits("Backlog", "Later")).toEqual(["backlog"]);
    expect([...waitingColumns(cols("Done"), "done")]).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { TOP_LINES, topLine } from "../src/topLine";

describe("the one line above the board", () => {
  it("is nothing when nothing has something to say", () => {
    expect(topLine({})).toBeNull();
    expect(topLine({ draft: false, start: false })).toBeNull();
  });
  it("is always one, and the one that matters most", () => {
    expect(topLine(Object.fromEntries(TOP_LINES.map((l) => [l, true])))).toBe("error");
    expect(topLine({ failed: true, draft: true })).toBe("failed");
    expect(topLine({ draft: true, offline: true, notice: true })).toBe("draft");
    expect(topLine({ offline: true, notice: true, start: true })).toBe("offline");
    expect(topLine({ start: true, doneOnBoard: true })).toBe("doneOnBoard");
    expect(topLine({ start: true })).toBe("start");
  });
});

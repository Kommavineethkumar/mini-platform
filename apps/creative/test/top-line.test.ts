import { describe, expect, it } from "vitest";
import { TOP_LINES, topLine } from "../src/topLine";

describe("the one line above the board", () => {
  it("is nothing when nothing has something to say", () => {
    expect(topLine({})).toBeNull();
    expect(topLine({ undo: false, start: false })).toBeNull();
  });
  it("is always one, and the one that matters most", () => {
    expect(topLine(Object.fromEntries(TOP_LINES.map((l) => [l, true])))).toBe("error");
    expect(topLine({ start: true, lastTime: true, undo: true })).toBe("undo");
    expect(topLine({ failed: true, undo: true, draft: true })).toBe("failed");
    // A draft waits for as long as the person likes: it never takes Undo away.
    expect(topLine({ undo: true, draft: true, offline: true })).toBe("undo");
    expect(topLine({ draft: true, offline: true, notice: true })).toBe("draft");
    expect(topLine({ offline: true, notice: true, start: true })).toBe("offline");
    expect(topLine({ start: true, doneOnBoard: true })).toBe("doneOnBoard");
    expect(topLine({ start: true })).toBe("start");
  });
});

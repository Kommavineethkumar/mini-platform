import { describe, expect, it } from "vitest";
import { SLEEP_MARK, SLEEP_TITLE, wakeNote, worthRestoring } from "./sleepWake";

describe("sleep and wake (BRW-29)", () => {
  it("restores only a real scroll position", () => {
    expect(worthRestoring({ x: 0, y: 420 })).toBe(true);
    expect(worthRestoring({ x: 12, y: 0 })).toBe(true);
    expect(worthRestoring({ x: 0, y: 0 })).toBe(false);
    expect(worthRestoring(undefined)).toBe(false);
    expect(worthRestoring(null)).toBe(false);
    expect(worthRestoring({ x: Number.NaN, y: 4 })).toBe(false);
  });

  it("says the tab woke, and where, only for the tab in front", () => {
    expect(wakeNote({ scrolled: true, inFront: true })).toBe("Woke up · back where you left it");
    expect(wakeNote({ scrolled: false, inFront: true })).toBe("Woke up · the page loaded again");
    expect(wakeNote({ scrolled: true, inFront: false })).toBeNull();
  });

  it("names the mark plainly", () => {
    expect(SLEEP_MARK).toBe("Asleep");
    expect(SLEEP_TITLE).toContain("Click to wake it");
  });
});

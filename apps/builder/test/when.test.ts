// When something happened, in the middle of a sentence ("shown yesterday", "shown Dec 3").
import { describe, expect, it } from "vitest";
import { agoInside } from "../src/ui/when";

describe("agoInside", () => {
  it("starts small, and a date keeps its capital", () => {
    const now = new Date(2026, 11, 24, 12).getTime(), hour = 3_600_000;
    expect(agoInside(now, now)).toBe("just now");
    expect(agoInside(now - 2 * hour, now)).toBe("2 h ago");
    expect(agoInside(now - 30 * hour, now)).toBe("yesterday");
    expect(agoInside(now - 24 * 7 * hour, now)).toMatch(/Dec/);
  });
});

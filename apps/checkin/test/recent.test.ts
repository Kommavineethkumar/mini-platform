import { describe, expect, it } from "vitest";
import { healthCounts, matches, streak, timeAgo } from "../src/recent";

const now = new Date(2026, 11, 17, 15, 0).getTime();
const at = (daysBack: number, hour = 10) => new Date(2026, 11, 17 - daysBack, hour).getTime();

describe("recent check-ins", () => {
  it("says how long ago in plain words", () => {
    expect(timeAgo(now - 20_000, now)).toBe("Just now");
    expect(timeAgo(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(timeAgo(now - 3_600_000, now)).toBe("1 hour ago");
    expect(timeAgo(now - 3 * 3_600_000, now)).toBe("3 hours ago");
    expect(timeAgo(at(1), now)).toBe("Yesterday");
    expect(timeAgo(at(3), now)).toBe("3 days ago");
  });
  it("counts days in a row, holding until today's check-in", () => {
    expect(streak([], now)).toBe(0);
    expect(streak([{ createdAt: at(0) }, { createdAt: at(0, 9) }, { createdAt: at(1) }, { createdAt: at(2) }, { createdAt: at(4) }], now)).toBe(3);
    expect(streak([{ createdAt: at(1) }, { createdAt: at(2) }], now)).toBe(2);
    expect(streak([{ createdAt: at(2) }], now)).toBe(0);
  });
  it("matches every word against text and author", () => {
    const u = { id: "1", health: "on_track" as const, body: "Shipped the login page", createdAt: now, author: { name: "Sam" } };
    expect(matches(u, "")).toBe(true);
    expect(matches(u, "login sam")).toBe(true);
    expect(matches(u, "logout")).toBe(false);
  });
});

describe("healthCounts", () => {
  it("counts each health worst first, and offers nothing when every check-in says the same", () => {
    expect(healthCounts([{ health: "on_track" }, { health: "at_risk" }, { health: "on_track" }])).toEqual([{ health: "at_risk", count: 1 }, { health: "on_track", count: 2 }]);
    expect(healthCounts([{ health: "on_track" }, { health: "on_track" }])).toEqual([]);
    expect(healthCounts([])).toEqual([]);
  });
});

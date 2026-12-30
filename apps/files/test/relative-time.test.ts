import { expect, it } from "vitest";
import { relativeTime, rowTime } from "../src/core";

const now = Date.UTC(2026, 11, 17, 14, 0, 0);
const ago = (ms: number) => relativeTime(now - ms, now);

it("says how long ago a file changed in plain words", () => {
  expect(ago(10_000)).toBe("just now");
  expect(ago(60_000)).toBe("1 minute ago");
  expect(ago(5 * 60_000)).toBe("5 minutes ago");
  expect(ago(2 * 3_600_000)).toBe("2 hours ago");
  expect(ago(30 * 3_600_000)).toBe("yesterday");
  expect(ago(3 * 86_400_000)).toBe("3 days ago");
  expect(ago(-5_000)).toBe("just now");
});

it("shows a short date for older files and nothing when the time is unknown", () => {
  expect(ago(30 * 86_400_000)).toMatch(/Nov|11/);
  expect(relativeTime(null, now)).toBe("");
  expect(relativeTime(0, now)).toBe("");
});

it("says it shorter in a row, where the name needs the room", () => {
  expect(rowTime(now - 5 * 60_000, now)).toBe("5 min ago");
  expect(rowTime(now - 2 * 3_600_000, now)).toBe("2 h ago");
  expect(rowTime(now - 30 * 3_600_000, now)).toBe("yesterday");
});

it("says yesterday only for the day before", () => {
  const at = (day: number, hour: number) => new Date(2026, 5, day, hour).getTime(), wednesday = at(10, 20);
  expect([at(9, 19), at(8, 23), at(8, 9), at(4, 23)].map((time) => relativeTime(time, wednesday))).toEqual(["yesterday", "2 days ago", "2 days ago", "6 days ago"]);
});

it("gives the date of a file from the future, as a camera with a wrong clock makes one, and never calls it new", () => {
  expect(relativeTime(now + 3 * 86_400_000, now)).toMatch(/20/);
  expect(relativeTime(Date.UTC(2037, 5, 15), now)).toMatch(/2037/);
  expect(rowTime(Date.UTC(2037, 5, 15), now)).toMatch(/2037/);
  // Two clocks a little apart.
  expect(relativeTime(now + 60_000, now)).toBe("just now");
});

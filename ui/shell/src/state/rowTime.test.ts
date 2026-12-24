import { describe, expect, it } from "vitest";
import { rowSubtitle, rowWhen, SOON_MS, timesOf } from "./rowTime";

const now = new Date(2026, 11, 24, 10, 0).getTime(), MIN = 60_000;
const at = (start: number, end: number) => rowWhen({ time: { start: now + start * MIN, end: now + end * MIN } }, now);

describe("when a row takes place", () => {
  it("says nothing for a row without a time, or with one that makes no sense", () => {
    expect(rowWhen({}, now)).toBeNull();
    expect(timesOf({ time: { start: 5, end: 5 } })).toBeNull();
    expect(timesOf({ time: { start: Number.NaN, end: 5 } })).toBeNull();
  });
  it("says it is on, and how long it has left", () => {
    expect(at(-5, 12)).toEqual({ phase: "now", words: "On now", left: "12 min left" });
    expect(at(0, 65)).toEqual({ phase: "now", words: "On now", left: "1 hr 5 min left" });
    expect(at(-5, 60)?.left).toBe("1 hr left");
  });
  it("counts the minutes in the last hour before it, and is soon near the end of it", () => {
    expect(at(SOON_MS / MIN, 90)).toEqual({ phase: "soon", words: "In 15 min" });
    expect(at(16, 90)).toEqual({ phase: "next", words: "In 16 min" });
  });
  it("names the day before that", () => {
    expect(at(24 * 60, 25 * 60)?.words).toMatch(/^Tomorrow at /);
  });
  it("is over from its last moment on", () => {
    expect(at(-30, 0)).toEqual({ phase: "over", words: "" });
  });
});

describe("a row's second line", () => {
  const line = (start: number, end: number, subtitle?: string) => rowSubtitle({ subtitle, time: { start: now + start * MIN, end: now + end * MIN } }, { value: now });
  it("says when first, then the app's words, and only those once it is over", () => {
    expect(line(-5, 12, "Meeting")).toBe("On now · 12 min left · Meeting");
    expect(line(5, 60, "Meeting")).toBe("In 5 min · Meeting");
    expect(line(23.5 * 60, 25 * 60, "Meeting")).toMatch(/^Tomorrow at \S.* · Meeting$/);
    expect(line(-30, -1, "Meeting")).toBe("Meeting");
    expect(line(-30, -1)).toBe("");
    expect(line(5, 60)).toBe("In 5 min");
  });
  it("does not look at the clock for a row without a time, nor for a placeholder", () => {
    const clock = { get value(): number { throw new Error("read"); } };
    expect(rowSubtitle({ subtitle: "Meeting" }, clock)).toBe("Meeting");
    expect(rowSubtitle({ time: { start: 1, end: 2 }, redacted: true }, clock)).toBe("");
  });
});

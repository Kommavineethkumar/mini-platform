import { describe, expect, it } from "vitest";
import { formatDuration, slaCountdown, waitingWords } from "./sla";

const MIN = 60_000;
describe("slaCountdown", () => {
  const created = 1_000_000;
  it("counts down in the ok range", () => {
    const s = slaCountdown(created, created + 60 * MIN, created + 10 * MIN);
    expect(s.level).toBe("ok");
    expect(s.label).toBe("50 min left");
  });
  it("warns in the last fifth of the window, minimum five minutes", () => {
    expect(slaCountdown(created, created + 60 * MIN, created + 49 * MIN).level).toBe("warn");
    expect(slaCountdown(created, created + 60 * MIN, created + 47 * MIN).level).toBe("ok");
    // short window: the 5 min floor applies
    expect(slaCountdown(created, created + 10 * MIN, created + 6 * MIN).level).toBe("warn")
    expect(slaCountdown(created, created + 10 * MIN, created + 4 * MIN).level).toBe("ok");
  });
  it("goes overdue and counts the overdue time", () => {
    const s = slaCountdown(created, created + 30 * MIN, created + 45 * MIN);
    expect(s.level).toBe("overdue");
    expect(s.label).toBe("Overdue 15 min");
    expect(slaCountdown(created, created + 30 * MIN, created + 30 * MIN).level).toBe("overdue");
  });
  it("handles an inverted window without throwing", () => {
    expect(slaCountdown(500, 100, 50).level).toBe("warn");
  });
});

describe("formatDuration", () => {
  it("is plain", () => {
    expect(formatDuration(20_000)).toBe("under 1 min");
    expect(formatDuration(6 * MIN)).toBe("6 min");
    expect(formatDuration(60 * MIN)).toBe("1 h");
    expect(formatDuration(95 * MIN)).toBe("1 h 35 min");
    expect(formatDuration(72 * 60 * MIN)).toBe("3 d");
    expect(formatDuration(-3 * MIN)).toBe("3 min");
  });
});

describe("waitingWords", () => {
  const now = 1_800_000_000_000;
  it.each([[20_000, "Just asked"], [MIN, "Waiting 1 minute"], [35 * MIN, "Waiting 35 minutes"], [90 * MIN, "Waiting 1 hour"], [26 * 60 * MIN, "Waiting 1 day"], [3 * 24 * 60 * MIN, "Waiting 3 days"]])("says %i ms in words", (ms, words) => {
    expect(waitingWords(now - ms, now)).toBe(words);
  });
  it("says nothing without a date", () => {
    expect(waitingWords(null, now)).toBe("");
  });
  it("never counts a clock that runs ahead as a wait", () => {
    expect(waitingWords(now + 5 * MIN, now)).toBe("Just asked");
  });
});

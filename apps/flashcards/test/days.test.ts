import { afterEach, describe, expect, it } from "vitest";
import { counted, dayOf, inDays, nextMidnight, onDay } from "../src/days";

const zone = process.env.TZ;
afterEach(() => { process.env.TZ = zone; });
const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe("calendar days", () => {
  it.each(["UTC", "Europe/Berlin", "America/Los_Angeles", "Asia/Kolkata", "Pacific/Auckland", "America/Sao_Paulo"])("follow each other without a gap in %s, over clock changes, month ends and a leap day", (tz) => {
    process.env.TZ = tz;
    let before = dayOf(local(2027, 12, 30, 12));
    for (let i = 1; i < 500; i++) {
      const noon = local(2027, 12, 30 + i, 12);
      expect(dayOf(noon)).toBe(before + 1);
      expect(dayOf(local(2027, 12, 30 + i, 0, 1))).toBe(before + 1);
      expect(dayOf(local(2027, 12, 30 + i, 23, 59))).toBe(before + 1);
      before++;
    }
  });
  it("turn at the person's own midnight, not at that of London", () => {
    process.env.TZ = "America/Los_Angeles";
    expect(dayOf(local(2026, 3, 8, 23, 59)) + 1).toBe(dayOf(local(2026, 3, 9)));
    expect(nextMidnight(local(2026, 3, 7, 18))).toBe(local(2026, 3, 8));
    // The 23 hour day.
    expect(nextMidnight(local(2026, 3, 8, 1)) - local(2026, 3, 8)).toBe(23 * 3_600_000);
  });
});

describe("words", () => {
  it("say how far off a day is", () => {
    expect([0, 1, 2, 99, 100, 365, 800, 1825].map(inDays)).toEqual(["now", "tomorrow", "in 2 days", "in 99 days", "in 3 months", "in 12 months", "in 2 years", "in 5 years"]);
  });
  it("name the days of the coming week", () => {
    const thursday = dayOf(new Date(2026, 11, 24, 9).getTime());
    expect([1, 2, 6, 7].map((n) => onDay(thursday + n, thursday))).toEqual(["tomorrow", "on Saturday", "on Wednesday", "in 7 days"]);
  });
  it("count", () => {
    expect([counted(0, "card"), counted(1, "card"), counted(1204, "card"), counted(1234567, "card")]).toEqual(["0 cards", "1 card", "1,204 cards", "1,234,567 cards"]);
  });
});

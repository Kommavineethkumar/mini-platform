// When to start cooking, counted back from when they want to eat.
import { expect, it } from "vitest";
import { clockOf, firstOffer, minutesUntil, nextAt, startsFor } from "../src/startTimes";

const at = (h: number, m = 0, day = 24): number => new Date(2026, 11, day, h, m).getTime();
it("takes the next time it is that late", () => { expect(nextAt("19:30", at(10))).toBe(at(19, 30)); expect(nextAt("09:00", at(10))).toBe(at(9, 0, 25)); expect(nextAt("", at(10))).toBeNull(); });
it("offers seven, or the first quarter hour that can be reached", () => { expect(firstOffer(45, at(10))).toBe("19:00"); expect(firstOffer(45, at(18, 40))).toBe("19:30"); expect(firstOffer(60, at(23, 30))).toBe("00:30"); });
it("begins the longest first, and says when it is too late for it", () => {
  const dishes = [{ id: "r", name: "Rice", minutes: 25 }, { id: "d", name: "Dal", minutes: 90 }], s = startsFor(dishes, at(19), at(10));
  expect(s.rows.map((r) => `${r.name} ${clockOf(r.at)}`)).toEqual(["Dal 17:30", "Rice 18:35"]); expect(s.soonest).toBeNull();
  expect(startsFor(dishes, at(19), at(18)).soonest).toBe(at(19, 30)); expect(startsFor([], at(19), at(18))).toEqual({ rows: [], soonest: null }); expect(minutesUntil(at(17, 30), at(17, 30))).toBe(1); expect(minutesUntil(at(17, 30), at(17))).toBe(30);
});

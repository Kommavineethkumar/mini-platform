import { expect, it } from "vitest";
import type { Row } from "../src/core";
import { firstWeekday, slotOn, weekOf, weekWords } from "../src/weekPlan";

const row = (id: string, date: string, startTime: string, status = "planned"): Row => ({ id, date, startTime, status, intention: id });
const THU = "2026-12-24", at = (h: number, m = 0) => new Date(2026, 11, 24, h, m);

it("is the seven days today is in, from the day the week starts on, each in clock order", () => {
  const hours = [row("late", THU, "15:00"), row("early", THU, "09:00", "completed"), row("other", "2026-12-28", "09:00")];
  const week = weekOf(hours, THU, 1);
  expect(week.map(d => d.date)).toEqual(["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"]);
  expect(week[3]?.hours.map(h => h.id)).toEqual(["early", "late"]);
  expect(weekOf([], THU, 7)[0]?.date).toBe("2026-12-20");
  expect(weekOf([], "2026-12-27", 1)[0]?.date).toBe("2026-12-21");
  expect(weekWords(week)).toBe("1 planned, 1 closed.");
  expect(weekWords(weekOf([], THU, 1))).toContain("Pick a day");
});

it("keeps an hour's own time on another day where that is free, else takes the first free one", () => {
  const h = row("a", THU, "14:00");
  expect(slotOn([h], h, "2026-12-25", at(10))).toBe("14:00");
  expect(slotOn([h, row("b", "2026-12-25", "14:30")], h, "2026-12-25", at(10))).toBe("09:00");
  const old = row("c", "2026-12-22", "08:00");
  expect(slotOn([old], old, THU, at(10, 13))).toBe("11:00");
  expect(slotOn([old], old, THU, at(23, 13))).toBeNull();
  expect(slotOn([h], h, "2026-12-23", at(10))).toBeNull();
});

it("starts the week on Monday where the device does not say", () => {
  expect(firstWeekday("not a language!")).toBe(1);
});

// "Second clock": another zone's times beside the hours and in an event, right on each day whichever side changes its clocks.
import { describe, expect, it } from "vitest";
import { labsOf } from "../src/labs";
import { addDays, weekDays } from "../src/model";
import { NAME_MAX, allZones, clockIn, findZones, hoursOf, isZone, oftenChosen, parseClock, planColumn, spanIn, zoneOf } from "../src/secondClock";

const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
};
const day = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const INDIA = isZone("Asia/Kolkata") ? "Asia/Kolkata" : "Asia/Calcutta";
const at = (labels: { hour: number; text: string; day?: string }[], hour: number) => { const l = labels.find((x) => x.hour === hour); return l && [l.text, l.day].filter(Boolean).join(", "); };

describe("the hours of a day in another zone", () => {
  it("reads a half-hour zone, and says where the date changes", () => inZone("America/New_York", () => {
    const hours = hoursOf(day(2024, 2, 5), INDIA, true);
    expect(hours).toHaveLength(23);
    expect(at(hours, 1)).toBe("11:30 AM");
    expect(at(hours, 9)).toBe("7:30 PM");
    expect(at(hours, 13)).toBe("11:30 PM");
    expect(at(hours, 14)).toBe("12:30 AM, next day");
    expect(at(hours, 15)).toBe("1:30 AM");
  }));

  it("reads the other way round, from the day before into the same day", () => inZone("Asia/Kolkata", () => {
    const hours = hoursOf(day(2024, 2, 5), "America/New_York", false);
    expect(at(hours, 1)).toBe("14:30, day before");
    expect(at(hours, 10)).toBe("23:30");
    expect(at(hours, 11)).toBe("00:30, same day");
  }));
});

describe("weeks in which clocks change", () => {
  it("one column serves an ordinary week", () => inZone("America/New_York", () => {
    const plan = planColumn(weekDays(day(2024, 2, 7), 1), "Europe/London", true);
    expect(plan.own).toEqual([]);
    expect(at(plan.gutter, 9)).toBe("2 PM");
  }));

  it("the other place changes: the day it does carries its own times from that hour", () => inZone("Asia/Kolkata", () => {
    // New York goes forward on Sunday 10 March 2024 at 2 AM there: 12:30 PM here.
    const days = weekDays(day(2024, 3, 6), 1);
    const plan = planColumn(days, "America/New_York", true);
    expect(at(plan.gutter, 13)).toBe("2:30 AM");
    expect(plan.own.map((o) => o.day)).toEqual([days[6]]);
    expect(plan.own[0]?.labels[0]).toMatchObject({ hour: 13, text: "3:30 AM" });
    const after = planColumn(weekDays(day(2024, 3, 13), 1), "America/New_York", true);
    expect(after.own).toEqual([]);
    expect(at(after.gutter, 13)).toBe("3:30 AM");
  }));

  it("the clocks here change: the days after read otherwise, and most days share the column", () => inZone("America/New_York", () => {
    const days = weekDays(day(2024, 3, 13), 0); // Sunday 10 March to Saturday 16 March
    const plan = planColumn(days, "Europe/London", true);
    expect(at(plan.gutter, 9)).toBe("1 PM");
    expect(plan.own.map((o) => o.day)).toEqual([days[0]]);
    expect(plan.own[0]?.labels.every((l) => l.hour < 3)).toBe(true);
    // London follows on 31 March, and it is five hours again.
    expect(at(planColumn([day(2024, 4, 1)], "Europe/London", true).gutter, 9)).toBe("2 PM");
  }));

  it("agrees with the clock there on every hour of a year of days, in zones on both sides of the equator", () => {
    for (const here of ["America/New_York", "Australia/Sydney", "Asia/Kolkata"]) inZone(here, () => {
      for (const there of ["Europe/London", INDIA, "Australia/Lord_Howe", "America/St_Johns"]) {
        const format = new Intl.DateTimeFormat("en-GB", { timeZone: there, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
        for (let i = 0; i < 366; i += 5) {
          const d = addDays(day(2024, 1, 1), i);
          for (const l of hoursOf(d, there, false)) expect(l.text).toBe(format.format(new Date(d).setHours(l.hour)));
        }
      }
    });
  });
});

describe("an event's time there", () => {
  const ny = { zone: "America/New_York", name: "New York" };
  it("says the time, with the day only when it is another one", () => inZone("Europe/London", () => {
    expect(spanIn({ start: day(2024, 2, 5, 14, 30), end: day(2024, 2, 5, 15) }, ny, true)).toBe("9:30 AM to 10 AM in New York");
    expect(spanIn({ start: day(2024, 2, 5, 14, 30), end: day(2024, 2, 5, 15) }, { zone: INDIA, name: "Pune" }, false)).toBe("20:00 to 20:30 in Pune");
    const late = spanIn({ start: day(2024, 2, 5, 2), end: day(2024, 2, 5, 3) }, ny, true);
    expect(late).toMatch(/4.*, 9 PM to 10 PM in New York$/);
    const across = spanIn({ start: day(2024, 2, 5, 4, 30), end: day(2024, 2, 5, 5, 30) }, ny, true);
    expect(across).toMatch(/4.*, 11:30 PM to .*5.*, 12:30 AM in New York$/);
  }));
  it("uses the difference of that day, not of today", () => inZone("Europe/London", () => {
    expect(spanIn({ start: day(2024, 3, 20, 14), end: day(2024, 3, 20, 15) }, ny, true)).toBe("10 AM to 11 AM in New York");
    expect(spanIn({ start: day(2024, 4, 3, 14), end: day(2024, 4, 3, 15) }, ny, true)).toBe("9 AM to 10 AM in New York");
  }));
  it("reads a clock now", () => { expect(clockIn(Date.UTC(2024, 1, 5, 12), INDIA, true)).toBe("5:30 PM"); });
});

describe("choosing a zone", () => {
  const zones = allZones((Intl as { supportedValuesOf?: (k: "timeZone") => string[] }).supportedValuesOf?.("timeZone"));
  const first = (q: string) => findZones(zones, q)[0]?.city;
  it("finds a zone by its city, a bigger city in it, its country or its letters", () => {
    expect(first("new y")).toBe("New York");
    expect(first("India")).toBe("Kolkata");
    expect(first("mumbai")).toBe("Kolkata");
    expect(first("San Francisco")).toBe("Los Angeles");
    expect(first("são")).toBe("Sao Paulo");
    expect(first("germany")).toBe("Berlin");
    expect(first("utc")).toBe("UTC");
    expect(first("America/New_York")).toBe("New York");
    expect(findZones(zones, "zzzz")).toEqual([]);
    expect(findZones(zones, "  ")).toEqual([]);
  });
  it("names old zone ids by the name in use now, and a place inside a region with it", () => {
    expect(zoneOf("Asia/Calcutta")).toMatchObject({ city: "Kolkata", region: "Asia" });
    expect(zoneOf("Europe/Kiev").city).toBe("Kyiv");
    expect(zoneOf("America/Indiana/Knox").city).toBe("Knox, Indiana");
    expect(zoneOf("America/Argentina/Buenos_Aires").city).toBe("Buenos Aires");
  });
  it("still has a list where the browser keeps none", () => {
    const few = allZones(undefined);
    expect(few.length).toBeGreaterThan(50);
    expect(few.every((z) => isZone(z.id))).toBe(true);
    expect(findZones(few, "india")[0]?.city).toBe("Kolkata");
    expect(allZones([]).length).toBe(few.length);
  });
  it("offers a few often chosen ones without this device's own", () => {
    expect(oftenChosen(zones, "Asia/Kolkata").map((z) => z.city)).toEqual(["Los Angeles", "New York", "London", "Berlin", "Dubai", "Singapore", "Tokyo"]);
  });
  it("reads back only what makes sense", () => {
    expect(parseClock({ zone: "Europe/London", name: " HQ " })).toEqual({ zone: "Europe/London", name: "HQ" });
    expect(parseClock({ zone: "Europe/London" })).toEqual({ zone: "Europe/London", name: "London" });
    expect(parseClock({ zone: "Europe/London", name: "x".repeat(99) })?.name).toHaveLength(NAME_MAX);
    for (const bad of [undefined, null, "Europe/London", {}, { zone: "Mars/Olympus" }, { zone: 5, name: "x" }, { zone: "" }]) expect(parseClock(bad)).toBeNull();
  });
  it("only a plain true turns the lab on", () => {
    expect(labsOf({ labsSecondClock: true }).secondClock).toBe(true);
    expect(labsOf({ labsSecondClock: 1 }).secondClock).toBe(false);
  });
});

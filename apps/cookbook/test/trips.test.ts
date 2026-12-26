// Who goes shopping and when: what is let into the room, whose word counts, and the sentences.
import { describe, expect, it } from "vitest";
import { isOver, readTrip, readTrips, tripDays, tripKey, type TripEntry, tripProblem, tripText, tripTimes } from "../src/trips";

const TODAY = "2026-12-24";
const trip = (person: string, date: string, time?: string, by = person): TripEntry => ({ id: tripKey(person), value: { name: person, date, ...(time ? { time } : {}) }, by, at: 1 });

describe("what is let into the room", () => {
  it.each([["t:asha", { name: "Asha", date: TODAY }], ["t:asha", { name: "Asha", date: TODAY, time: "18:00" }]])("takes %s %j", (id, v) => expect(tripProblem(id, v)).toBeNull());
  it.each([["x:asha", { name: "Asha", date: TODAY }, "id"], ["t:asha", null, "name"], ["t:asha", { name: 3, date: TODAY }, "name"], ["t:asha", { name: "x".repeat(201), date: TODAY }, "name"], ["t:asha", { name: "Asha", date: "2026-02-30" }, "time"], ["t:asha", { name: "Asha", date: TODAY, time: "25:00" }, "time"]])("refuses %s %j", (id, v, why) => expect(tripProblem(id, v)).toBe(why));
});

describe("who goes", () => {
  it("names the first to go first, a day without a time after those with one, and leaves out days that are over", () => {
    expect(readTrips([trip("Vic", "2026-12-26"), trip("Cara", TODAY), trip("Asha", TODAY, "18:00"), trip("Ben", TODAY, "09:00"), trip("Dan", "2026-12-23", "18:00")], TODAY).map((t) => t.who.name)).toEqual(["Ben", "Asha", "Cara", "Vic"]);
  });
  it("counts only what a person said of themselves", () => expect(readTrips([trip("Asha", TODAY, "18:00", "Ben")], TODAY)).toEqual([]));
  it("cleans a name that would turn the text about", () => expect(readTrips([{ ...trip("a", TODAY), value: { name: "Asha\u202E", date: TODAY } }], TODAY)[0]?.who.name).toBe("Asha"));
});

describe("the sentence", () => {
  const t = { who: { id: "asha", name: "Asha" }, date: TODAY, time: "18:00" };
  it("says who and when", () => {
    expect(tripText(t, "ben", TODAY, "10:00")).toMatch(/^Asha goes shopping today at 6:00\sPM$/);
    expect(tripText({ ...t, date: "2026-12-26", time: undefined }, "asha", TODAY, "10:00")).toBe("You go shopping on Saturday");
  });
  it("does not say that someone went once the time is there", () => {
    expect(tripText(t, "ben", TODAY, "18:00")).toMatch(/^Asha was going shopping today at/);
    expect(tripText(t, "asha", TODAY, "19:00")).toMatch(/^You were going shopping today at/);
    expect(isOver({ date: TODAY }, TODAY, "23:59")).toBe(false);
  });
});

describe("what one can say", () => {
  it("is a day of the coming week, with a time or without", () => {
    expect(tripDays(TODAY)).toHaveLength(7);
    expect(readTrip("2026-12-30", "", TODAY, "10:00")).toEqual({ date: "2026-12-30" });
    expect(readTrip(TODAY, "10:30", TODAY, "10:00")).toEqual({ date: TODAY, time: "10:30" });
    expect(readTrip("2026-12-25", "08:00", TODAY, "10:00")).toEqual({ date: "2026-12-25", time: "08:00" });
  });
  it("offers each half hour, today only those to come, and keeps one said before", () => {
    expect(tripTimes("2026-12-25", TODAY, "20:45").slice(0, 3)).toEqual(["07:00", "07:30", "08:00"]);
    expect(tripTimes(TODAY, TODAY, "20:45")).toEqual(["21:00", "21:30", "22:00"]);
    expect(tripTimes(TODAY, TODAY, "20:45", "21:10")).toEqual(["21:00", "21:10", "21:30", "22:00"]);
    expect(tripTimes(TODAY, TODAY, "23:00", "21:10")).toEqual([]);
  });
  it("is not in the past or further off", () => {
    for (const day of ["2026-12-23", "2026-12-31", ""]) expect(() => readTrip(day, "", TODAY, "10:00")).toThrow("Choose a day in the coming week.");
    expect(() => readTrip(TODAY, "09:00", TODAY, "10:00")).toThrow(/^9:00\sAM is over for today\. Choose a later one\.$/);
    expect(() => readTrip(TODAY, "9", TODAY, "10:00")).toThrow("Choose one of the times.");
  });
});

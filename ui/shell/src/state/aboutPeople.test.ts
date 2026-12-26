import { describe, expect, it } from "vitest";
import { LINE_MAX, aboutId, aboutValue, awayTimes, cleanSaid, clockOf, fieldOf, findMates, hoursSaid, minuteOf, nowSaid, parseAbout, sameSaid, saysNothing, teammates, zoneName, type About, type Hours } from "./aboutPeople";

const entry = (by: string, value: unknown, id = aboutId(by)) => ({ id, value, seq: 3, by, at: 5 });
const said = (who: string, name: string, more: object = {}): About => ({ who, name, at: 1, seq: 1, value: null, ...more });

describe("what somebody writes about themselves", () => {
  it("is read only when they wrote it, cut and cleaned", () => {
    const ok = parseAbout(entry("u1", { v: 1, name: "Asha", does: "  Billing\nand invoices ", note: "One\r\n\n\n\ntwo\u0007", reach: "x".repeat(400) }));
    expect([ok?.does, ok?.note, ok?.reach?.length]).toEqual(["Billing and invoices", "One\n\ntwo", LINE_MAX]);
    expect(parseAbout(entry("u2", { v: 1, name: "Asha", does: "Not me" }, aboutId("u1")))).toBeNull();
    expect(parseAbout(entry("u1", { v: 1, name: "Asha", does: "  " }))).toBeNull();
    expect(parseAbout(entry("u1", "text"))).toBeNull();
  });
  it("keeps hours only when they can be told", () => {
    const h = (hours: unknown) => cleanSaid({ hours }).hours;
    expect(h({ from: 540, to: 1020, zone: "Europe/Berlin" })).toEqual({ from: 540, to: 1020, zone: "Europe/Berlin" });
    for (const bad of [{ from: 540, to: 540, zone: "UTC" }, { from: -1, to: 60, zone: "UTC" }, { from: 0, to: 1440, zone: "UTC" }, { from: 0, to: 60, zone: "Moon/Base" }, { from: 0.5, to: 60, zone: "UTC" }, 9]) expect(h(bad)).toBeUndefined();
    expect([saysNothing({ does: " " }), saysNothing({ reach: "Mail" })]).toEqual([true, false]);
    expect(sameSaid({ does: "A ", note: "" }, { does: "A" })).toBe(true);
    expect(aboutValue({ does: "A", note: "" }, "Asha")).toEqual({ v: 1, name: "Asha", does: "A" });
  });
});

describe("somebody's hours in the reader's time", () => {
  const berlin: Hours = { from: 9 * 60, to: 17 * 60, zone: "Europe/Berlin" };
  const winter = Date.UTC(2026, 11, 24, 11, 0), summer = Date.UTC(2026, 6, 1, 11, 0);
  it("goes by the two clocks as they are now, also where only one of them changes for summer", () => {
    expect(hoursSaid(berlin, winter, "Asia/Kolkata")).toEqual({ yours: `${clockOf(13 * 60 + 30)} to ${clockOf(21 * 60 + 30)}`, theirs: `${clockOf(540)} to ${clockOf(1020)} in Berlin`, clock: clockOf(12 * 60), inside: true });
    expect(hoursSaid(berlin, summer, "Asia/Kolkata")).toMatchObject({ yours: `${clockOf(12 * 60 + 30)} to ${clockOf(20 * 60 + 30)}`, clock: clockOf(13 * 60) });
  });
  it("says nothing a reader on the same clock knows, except that it is outside their hours", () => {
    expect(hoursSaid(berlin, winter, "Europe/Paris")).toEqual({ yours: `${clockOf(540)} to ${clockOf(1020)}`, inside: true });
    expect(nowSaid(berlin, winter, "Europe/Paris")).toBe("");
    expect(nowSaid(berlin, winter + 8 * 3_600_000, "Europe/Paris")).toBe("Outside their usual hours now");
    expect(nowSaid(berlin, winter, "Asia/Kolkata")).toBe(`It is ${clockOf(720)} for them`);
    expect(nowSaid(berlin, winter + 8 * 3_600_000, "Asia/Kolkata")).toBe(`It is ${clockOf(1200)} for them, outside their usual hours`);
    expect(nowSaid(undefined, winter)).toBe("");
  });
  it("runs past midnight, theirs and the reader's", () => {
    const night: Hours = { from: 22 * 60, to: 6 * 60, zone: "UTC" };
    expect([hoursSaid(night, Date.UTC(2026, 0, 1, 23), "UTC")?.inside, hoursSaid(night, Date.UTC(2026, 0, 1, 5, 59), "UTC")?.inside, hoursSaid(night, Date.UTC(2026, 0, 1, 6), "UTC")?.inside]).toEqual([true, true, false]);
    expect(hoursSaid(berlin, winter, "Pacific/Auckland")?.yours).toBe(`${clockOf(21 * 60)} to ${clockOf(5 * 60)}`);
  });
  it("reads and writes what a time field holds", () => {
    expect([fieldOf(545), minuteOf("09:05"), minuteOf("09:05:00"), minuteOf(""), minuteOf("24:00")]).toEqual(["09:05", 545, 545, null, null]);
    expect([zoneName("America/Argentina/Buenos_Aires"), zoneName("UTC")]).toEqual(["Buenos Aires", "UTC"]);
  });
});

describe("the list of teammates", () => {
  const people = [{ userId: "me", name: "Me" }, { userId: "b", name: "Ben" }, { userId: "c", name: "Çelik" }, { userId: "a", name: "Asha" }, { userId: "x", name: " " }];
  it("has whoever is here first, then who wrote something, then by name, and never the reader", () => {
    const all = teammates(people, [said("c", "Çelik", { does: "Design" })], "me", new Set(["b"]));
    expect(all.map((t) => t.id)).toEqual(["b", "c", "a"]);
    expect(findMates(all, "celik").map((t) => t.id)).toEqual(["c"]);
    expect(findMates(all, "design ce").map((t) => t.id)).toEqual(["c"]);
    expect(findMates(all, "billing", (id) => (id === "a" ? "Billing" : "")).map((t) => t.id)).toEqual(["a"]);
    expect(findMates(all, " ")).toHaveLength(3);
  });
});

describe("when somebody is usually not here", () => {
  const at = (day: number, h: number, month = 0) => Date.UTC(2027, month, day, h);
  it("is the nights and the weekend, by their own clock", () => {
    // Friday 8 January to Monday 11 January. 9 to 17 in India is 3:30 to 11:30 UTC.
    const half = 30 * 60_000;
    expect(awayTimes({ from: 540, to: 1020, zone: "Asia/Kolkata" }, at(8, 0), at(11, 12))).toEqual([
      { start: at(8, 0), end: at(8, 3) + half }, { start: at(8, 11) + half, end: at(11, 3) + half }, { start: at(11, 11) + half, end: at(11, 12) },
    ]);
  });
  it("goes past midnight, and starts in the middle of a day that is on", () => {
    expect(awayTimes({ from: 22 * 60, to: 6 * 60, zone: "UTC" }, at(5, 2), at(6, 0))).toEqual([{ start: at(5, 6), end: at(5, 22) }]);
  });
  it("moves with their clock when it changes", () => {
    // Berlin is an hour later from Sunday 28 March: 9 o'clock is 8 UTC on Friday and 7 UTC on Monday.
    const a = awayTimes({ from: 540, to: 1020, zone: "Europe/Berlin" }, at(26, 0, 2), at(29, 12, 2));
    expect(a).toEqual([{ start: at(26, 0, 2), end: at(26, 8, 2) }, { start: at(26, 16, 2), end: at(29, 7, 2) }]);
  });
});

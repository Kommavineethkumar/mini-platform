// What time it is for a teammate: whose entry counts, what may stand in it, how far apart two clocks must be, and the odd hours.
import { describe, expect, it } from "vitest";
import { ZONE_MAX, knownZone, parseZone, zoneEntryId, zoneValue } from "@mini/types/teamZone";
import { oddSays, thereNow } from "./teamZoneLogic";
import { parseStatus } from "./teamStatusLogic";

/** A time as this computer writes it. */
const clock = (h: number, m: number) => new Intl.DateTimeFormat(undefined, { timeZone: "UTC", hour: "numeric", minute: "2-digit" }).format(Date.UTC(2026, 0, 1, h, m));
const at = (iso: string) => Date.parse(iso);
const KOLKATA = "Asia/Kolkata", BERLIN = "Europe/Berlin", NEW_YORK = "America/New_York";

describe("an entry", () => {
  const entry = (o: object = {}) => ({ id: zoneEntryId("u_priya"), value: zoneValue(KOLKATA), seq: 7, by: "u_priya", ...o });
  it("counts when the person it names wrote it", () => {
    expect(parseZone(entry())).toEqual({ who: "u_priya", zone: knownZone(KOLKATA), id: "zone:u_priya", seq: 7 });
    expect(parseZone(entry({ by: "u_leo" }))).toBeNull();
    expect(parseZone(entry({ value: { ...zoneValue(KOLKATA), who: "u_priya", by: "u_priya" }, by: "u_leo" }))).toBeNull();
    expect(parseZone(entry({ id: "status:u_priya" }))).toBeNull();
    expect(parseZone(entry({ id: "zone:", by: "" }))).toBeNull();
  });
  it("is passed over by a Mini that only knows statuses", () => { expect(parseStatus(entry(), 0)).toBeNull(); });
  it("holds a zone this computer knows, and nothing else does", () => {
    const zone = (v: unknown) => parseZone(entry({ value: { v: 1, zone: v } }));
    for (const v of ["Mars/Olympus", "", " ", "+05:30", "<b>UTC</b>", "Asia/Kolkata\n23:40", "../../etc/passwd", "Asia//Kolkata", `Asia/${"x".repeat(ZONE_MAX)}`, "A".repeat(1_000_000), 5.5, null, undefined, {}, ["Asia/Kolkata"], { toString: () => KOLKATA }]) expect(zone(v), String(v).slice(0, 40)).toBeNull();
    for (const v of [KOLKATA, BERLIN, "America/Argentina/Buenos_Aires", "America/Port-au-Prince", "UTC"]) expect(zone(v)?.zone, v).toBeTruthy();
    for (const value of [null, "Asia/Kolkata", [], { zone: KOLKATA }, { v: 2, zone: KOLKATA }]) expect(parseZone(entry({ value }))).toBeNull();
  });
});

describe("the time there", () => {
  const now = at("2026-12-23T18:10:00Z"); // a Wednesday
  it("is said when the clocks are an hour or more apart", () => {
    expect(thereNow(KOLKATA, now, BERLIN)).toEqual({ time: clock(23, 40), when: clock(23, 40), odd: true });
    expect(thereNow("Europe/London", now, BERLIN)?.time).toBe(clock(18, 10));
    expect(thereNow("Europe/Paris", now, BERLIN)).toBeNull();
    // A quarter and half an hour are not worth a word, an hour and a half is.
    expect(thereNow("Asia/Kathmandu", now, KOLKATA)).toBeNull();
    expect(thereNow("Asia/Yangon", now, "Asia/Kathmandu")).toBeNull();
    expect(thereNow("Asia/Dubai", now, KOLKATA)?.time).toBe(clock(22, 10));
    expect(thereNow("Mars/Olympus", now, BERLIN)).toBeNull();
  });
  it("follows summer time on the day it changes there and not here", () => {
    // New York went forward on 8 March 2026 at 07:00 UTC, Berlin on 29 March: six hours apart, then five.
    expect(thereNow(NEW_YORK, at("2026-03-06T17:00:00Z"), BERLIN)?.time).toBe(clock(12, 0));
    expect(thereNow(NEW_YORK, at("2026-03-08T06:59:00Z"), BERLIN)?.time).toBe(clock(1, 59));
    expect(thereNow(NEW_YORK, at("2026-03-08T07:00:00Z"), BERLIN)?.time).toBe(clock(3, 0));
    // London is an hour from UTC in summer only, and Kolkata four and a half hours from it then.
    expect(thereNow("Europe/London", at("2026-03-29T00:59:00Z"), "UTC")).toBeNull();
    expect(thereNow("Europe/London", at("2026-03-29T01:00:00Z"), "UTC")?.time).toBe(clock(2, 0));
    expect(thereNow(KOLKATA, at("2026-07-01T05:30:00Z"), "Europe/London")?.time).toBe(clock(11, 0));
  });
  it("is odd before eight, from seven in the evening, and on a weekend, there", () => {
    const odd = (iso: string) => thereNow(KOLKATA, at(iso), NEW_YORK)?.odd;
    expect(odd("2026-12-23T02:29:00Z")).toBe(true); // 07:59
    expect(odd("2026-12-23T02:30:00Z")).toBe(false); // 08:00
    expect(odd("2026-12-23T13:29:00Z")).toBe(false); // 18:59
    expect(odd("2026-12-23T13:30:00Z")).toBe(true); // 19:00
    // Friday morning in New York is Friday evening there; Friday evening here is Saturday there.
    expect(odd("2026-12-25T10:00:00Z")).toBe(false);
    expect(thereNow(KOLKATA, at("2026-12-26T05:50:00Z"), NEW_YORK)).toEqual({ time: clock(11, 20), odd: true, when: expect.stringContaining(`${clock(11, 20)} on `) });
    // Sunday evening in New York is Monday morning there, an ordinary day.
    expect(odd("2026-12-28T04:00:00Z")).toBe(false);
    expect(odd("2026-12-27T04:00:00Z")).toBe(true);
  });
  it("goes by the hours they wrote about themselves", () => {
    const odd = (iso: string, from: number, to: number) => thereNow(KOLKATA, at(iso), BERLIN, { from: from * 60, to: to * 60, zone: KOLKATA })?.odd;
    expect(odd("2026-12-23T18:10:00Z", 14, 24 - 0.25)).toBe(false); // 23:40, and they are here until 23:45
    expect(odd("2026-12-23T06:30:00Z", 14, 23)).toBe(true); // noon, before they begin
    expect(odd("2026-12-23T18:10:00Z", 22, 6)).toBe(false);
    expect(odd("2026-12-26T09:30:00Z", 14, 23)).toBe(true); // 15:00 on a Saturday
  });
});

describe("beside a choice", () => {
  const priya = { name: "Priya", there: { time: "23:40", when: "23:40", odd: true } }, leo = { name: "Leo", there: { time: "14:00", when: "14:00", odd: false } };
  it("is one sentence, and only for an odd hour", () => {
    expect(oddSays([])).toBe("");
    expect(oddSays([leo, { name: "Bo", there: undefined }])).toBe("");
    expect(oddSays([leo, priya])).toBe("It is 23:40 for Priya.");
    expect(oddSays([priya, { ...priya, name: "Ana" }, { name: "Zed", there: { time: "20:10", when: "20:10", odd: true } }])).toBe("It is 23:40 for Priya and Ana.");
  });
});

// Zone maths, pinned at the edges with fixed zones. The rules a reader can rely on:
//  - a clock time skipped when clocks go forward is read the same distance after the change;
//  - a clock time that happens twice when clocks go back is the first of the two.
import { describe, expect, it } from "vitest";
import { instantOf, knownZone, offsetAt, offsetSaid, wallOf, zoneChanges, zoneOfTzid, zoneShape } from "../src/zones";

const H = 3_600_000;
const utc = (y: number, mo: number, d: number, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi);

describe("offsets", () => {
  it("knows the four zones at both sides of a change", () => {
    expect(offsetAt(utc(2025, 1, 15), "America/New_York")).toBe(-5 * H);
    expect(offsetAt(utc(2025, 7, 15), "America/New_York")).toBe(-4 * H);
    expect(offsetAt(utc(2025, 1, 15), "Europe/Berlin")).toBe(1 * H);
    expect(offsetAt(utc(2025, 7, 15), "Europe/Berlin")).toBe(2 * H);
    expect(offsetAt(utc(2025, 1, 15), "Asia/Kolkata")).toBe(5.5 * H);
    expect(offsetAt(utc(2025, 7, 15), "Asia/Kolkata")).toBe(5.5 * H);
    expect(offsetAt(utc(2025, 7, 15), "Australia/Lord_Howe")).toBe(10.5 * H);
    expect(offsetAt(utc(2025, 1, 15), "Australia/Lord_Howe")).toBe(11 * H);
  });
  it("says an offset in words", () => {
    expect(offsetSaid(5.5 * H)).toBe("GMT+5:30");
    expect(offsetSaid(-4 * H)).toBe("GMT-4");
    expect(offsetSaid(0)).toBe("GMT");
  });
  it("tells a zone it knows from a name it does not, and from what is not a name", () => {
    expect(knownZone("Europe/Berlin")).toBe(true);
    expect(knownZone("Mars/Olympus")).toBe(false);
    expect(zoneShape("Mars/Olympus")).toBe(true);
    expect(zoneShape("Europe/Berlin\nX")).toBe(false);
    expect(zoneShape(7)).toBe(false);
    expect(zoneShape("a".repeat(65))).toBe(false);
  });
});

describe("a clock time in a zone", () => {
  it("is one instant on an ordinary day, and reads back the same", () => {
    const at = instantOf(utc(2025, 6, 10, 9, 0), "Europe/Berlin");
    expect(at).toBe(utc(2025, 6, 10, 7, 0));
    expect(wallOf(at, "Europe/Berlin")).toBe(utc(2025, 6, 10, 9, 0));
    expect(instantOf(utc(2025, 6, 10, 9, 0), "Asia/Kolkata")).toBe(utc(2025, 6, 10, 3, 30));
  });
  it("skipped when clocks go forward is read an hour later (New York, 9 March 2025, 02:30 is 03:30)", () => {
    expect(instantOf(utc(2025, 3, 9, 1, 59), "America/New_York")).toBe(utc(2025, 3, 9, 6, 59));
    expect(instantOf(utc(2025, 3, 9, 2, 30), "America/New_York")).toBe(utc(2025, 3, 9, 7, 30));
    expect(instantOf(utc(2025, 3, 9, 3, 0), "America/New_York")).toBe(utc(2025, 3, 9, 7, 0));
  });
  it("that happens twice when clocks go back is the first one (New York, 2 November 2025, 01:30)", () => {
    expect(instantOf(utc(2025, 11, 2, 1, 30), "America/New_York")).toBe(utc(2025, 11, 2, 5, 30));
    expect(instantOf(utc(2025, 11, 2, 2, 0), "America/New_York")).toBe(utc(2025, 11, 2, 7, 0));
  });
  it("follows Berlin's change on 30 March and 26 October 2025", () => {
    expect(instantOf(utc(2025, 3, 30, 2, 30), "Europe/Berlin")).toBe(utc(2025, 3, 30, 1, 30));
    expect(instantOf(utc(2025, 10, 26, 2, 30), "Europe/Berlin")).toBe(utc(2025, 10, 26, 0, 30));
    expect(instantOf(utc(2025, 10, 26, 3, 0), "Europe/Berlin")).toBe(utc(2025, 10, 26, 2, 0));
  });
  it("follows Lord Howe's 30-minute change (5 October 2025: 02:15 is skipped and read as 02:45)", () => {
    expect(instantOf(utc(2025, 10, 5, 1, 45), "Australia/Lord_Howe")).toBe(utc(2025, 10, 4, 15, 15));
    expect(instantOf(utc(2025, 10, 5, 2, 15), "Australia/Lord_Howe")).toBe(utc(2025, 10, 4, 15, 45));
    expect(wallOf(utc(2025, 10, 4, 15, 45), "Australia/Lord_Howe")).toBe(utc(2025, 10, 5, 2, 45));
    // 6 April 2025: 01:45 happens twice; the first is still on summer time (+11).
    expect(instantOf(utc(2025, 4, 6, 1, 45), "Australia/Lord_Howe")).toBe(utc(2025, 4, 5, 14, 45));
  });
});

describe("when a zone's clocks change", () => {
  it("finds both changes of a year to the minute", () => {
    expect(zoneChanges("America/New_York", utc(2025, 1, 1), utc(2026, 1, 1))).toEqual([
      { at: utc(2025, 3, 9, 7), from: -5 * H, to: -4 * H }, { at: utc(2025, 11, 2, 6), from: -4 * H, to: -5 * H },
    ]);
    expect(zoneChanges("Australia/Lord_Howe", utc(2025, 1, 1), utc(2026, 1, 1))).toEqual([
      { at: utc(2025, 4, 5, 15), from: 11 * H, to: 10.5 * H }, { at: utc(2025, 10, 4, 15, 30), from: 10.5 * H, to: 11 * H },
    ]);
    expect(zoneChanges("Asia/Kolkata", utc(2025, 1, 1), utc(2026, 1, 1))).toEqual([]);
  });
});

describe("the zone a calendar file names", () => {
  it("takes an IANA name, also inside a longer id", () => {
    expect(zoneOfTzid("Europe/Berlin")).toBe("Europe/Berlin");
    expect(zoneOfTzid("/mozilla.org/20050126_1/America/New_York")).toBe("America/New_York");
    expect(zoneOfTzid("America/Argentina/Buenos_Aires")).toBe("America/Argentina/Buenos_Aires");
  });
  it("knows the names Windows and Outlook use", () => {
    expect(zoneOfTzid("Eastern Standard Time")).toBe("America/New_York");
    expect(zoneOfTzid("W. Europe Standard Time")).toBe("Europe/Berlin");
    expect(zoneOfTzid("india standard time")).toBe("Asia/Kolkata");
    expect(zoneOfTzid("Lord Howe Standard Time")).toBe("Australia/Lord_Howe");
    expect(zoneOfTzid("UTC")).toBe("UTC");
  });
  it("takes a zone named by one word, as it is or at the end of a longer id", () => {
    expect(zoneOfTzid("Japan")).toBe("Japan");
    expect(zoneOfTzid("CET")).toBe("CET");
    expect(zoneOfTzid("Singapore")).toBe("Singapore");
    expect(zoneOfTzid("/freeassociation.sourceforge.net/Tzfile/Singapore")).toBe("Singapore");
    expect(zoneOfTzid("UTC")).toBe("UTC");
    expect(zoneOfTzid("Etc/UTC")).toBe("Etc/UTC");
    // the longer name wins when both are zones
    expect(zoneOfTzid("/mozilla.org/20050126_1/Asia/Singapore")).toBe("Asia/Singapore");
  });
  it("does not guess", () => {
    expect(zoneOfTzid("Customized Time Zone")).toBeUndefined();
    // IANA's EST, MST and HST never change their clocks; a file that says "EST" nearly always means a place that does
    // (and describes it in its own VTIMEZONE, which is read instead)
    expect(zoneOfTzid("EST")).toBeUndefined();
    expect(zoneOfTzid("MST")).toBeUndefined();
    expect(zoneOfTzid("HST")).toBeUndefined();
    expect(zoneOfTzid("Z")).toBeUndefined();
    expect(zoneOfTzid("Europe/Atlantis")).toBeUndefined();
    expect(zoneOfTzid("")).toBeUndefined();
  });
});

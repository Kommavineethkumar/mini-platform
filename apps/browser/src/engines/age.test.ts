import { describe, expect, it } from "vitest";
import { ageNotice, daysTo } from "./age";
import { parseEngines, type EngineInfo } from "./model";

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const chr: EngineInfo = { id: "cr", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: true, available: true, version: "159.0.8154.112", startsUntil: "2027-01-28" };

describe("an engine's last day", () => {
  it("counts days by the calendar, whatever the hour", () => {
    expect([daysTo("2027-01-28", at(2027, 1, 28, 0)), daysTo("2027-01-28", at(2027, 1, 28, 23)), daysTo("2027-01-28", at(2027, 1, 27, 23)), daysTo("2027-01-28", at(2027, 1, 29, 1))]).toEqual([0, 0, 1, -1]);
    expect([daysTo(undefined, 0), daysTo("soon", 0), daysTo("2027-1-28", 0)]).toEqual([undefined, undefined, undefined]);
  });
  it("is said with three weeks to go and again in the last week, each until it is closed", () => {
    const say = (now: number, closed: string[] = []) => ageNotice(chr, now, closed, "en-US");
    expect(say(at(2027, 1, 7))).toBeUndefined();
    const soon = say(at(2027, 1, 8));
    expect(soon?.text).toBe("Chromium needs an update by January 28. This version is behind on security fixes, so Mini will not start it after that. Look for a newer one in Settings › Browser engine.");
    const closed = [soon?.key ?? ""];
    expect([say(at(2027, 1, 8), closed), say(at(2027, 1, 21), closed)]).toEqual([undefined, undefined]);
    const last = say(at(2027, 1, 22), closed);
    expect(last?.key).not.toBe(soon?.key);
    expect(say(at(2027, 1, 22), [...closed, last?.key ?? ""])).toBeUndefined();
    expect(say(at(2027, 1, 27))?.text).toContain("by the end of tomorrow.");
    expect(say(at(2027, 1, 28))?.text).toContain("by the end of today.");
    // After the day the page itself says why it did not open.
    expect(say(at(2027, 1, 29))).toBeUndefined();
  });
  it("starts over with a new version, and is never said of Built-in or of an engine whose host names no day", () => {
    const now = at(2027, 1, 10), closed = [ageNotice(chr, now, [])?.key ?? ""];
    expect(ageNotice({ ...chr, version: "160.0.1.0" }, now, closed)).toBeDefined();
    expect(ageNotice({ ...chr, builtIn: true }, now, [])).toBeUndefined();
    expect(ageNotice({ ...chr, startsUntil: undefined }, now, [])).toBeUndefined();
    expect(ageNotice(undefined, now, [])).toBeUndefined();
  });
  it("comes from the host's row", () => {
    const row = { id: "cr", family: "chromium", startsUntil: "2027-01-28" };
    expect(parseEngines([row, { ...row, id: "x", startsUntil: 5 }]).map((e) => e.startsUntil)).toEqual(["2027-01-28", undefined]);
  });
});

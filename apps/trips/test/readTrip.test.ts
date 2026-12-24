import { describe, expect, it } from "vitest";
import { daysText, readTripLine, tripStarters } from "../src/readTrip";

const TODAY = "2026-12-24"; // a Thursday
const read = (line: string) => { const r = readTripLine(line, TODAY); return r.ok ? [r.name, r.from, r.to] : r.help; };

describe("a trip in one line", () => {
  it.each([
    ["Lisbon 3 to 7 May", ["Lisbon", "2027-05-03", "2027-05-07"]],
    ["lisbon 3-7 may", ["Lisbon", "2027-05-03", "2027-05-07"]],
    ["Lisbon May 3-7", ["Lisbon", "2027-05-03", "2027-05-07"]],
    ["Lisbon May 3rd to 7th, 2028", ["Lisbon", "2028-05-03", "2028-05-07"]],
    ["Oslo from 28 Feb - 3 March", ["Oslo", "2027-02-28", "2027-03-03"]],
    ["Ski week, 28 December to 3 January", ["Ski week", "2026-12-28", "2027-01-03"]],
    ["Japan Sept 28 to October 12", ["Japan", "2027-09-28", "2027-10-12"]],
    ["Rome 3 May for 4 nights", ["Rome", "2027-05-03", "2027-05-07"]],
    ["Rome May 3 for a week", ["Rome", "2027-05-03", "2027-05-10"]],
    ["Berlin 9 Jan", ["Berlin", "2027-01-09", "2027-01-09"]],
    ["Visit to Ana next weekend", ["Visit to Ana", "2027-01-02", "2027-01-03"]],
    ["2027-05-03 to 2027-05-07 Tuscany", ["Tuscany", "2027-05-03", "2027-05-07"]],
    ["Route 66", ["Route 66", undefined, undefined]],
    ["Summer in May", ["Summer in May", undefined, undefined]],
    ["Marchfield 24 to 26 dec", ["Marchfield", "2026-12-24", "2026-12-26"]],
  ])("%s", (line, want) => { expect(read(line)).toEqual(want); });

  it("says what is not clear", () => {
    expect(read("Lisbon 3/5")).toBe("Write the days with their month in words, like 3 to 7 May.");
    expect(read("3 to 7 May")).toBe("Say where to, like Lisbon 3 to 7 May.");
    expect(read("Lisbon 7 to 3 May")).toContain("Look at the two days again");
  });
  it("says how it was read", () => {
    const say = (line: string) => { const r = readTripLine(line, TODAY); return r.ok && daysText(r, TODAY); };
    expect(say("Lisbon 3 to 7 May")).toBe("3 to 7 May, 4 nights");
    expect(say("Berlin 9 Jan")).toBe("9 January, 1 day");
    expect(say("Lisbon")).toContain("without its days yet");
  });
  it("starts from lines that read as they are written", () => {
    const [weekend, week] = tripStarters(TODAY);
    expect(weekend?.line).toBe("Weekend away 1 to 3 January");
    expect(read(week?.line ?? "")).toEqual(["A week away", "2027-01-01", "2027-01-08"]);
    for (const t of ["2026-02-27", "2028-02-23", "2026-06-01", "2026-12-18"]) for (const s of tripStarters(t)) expect(readTripLine(s.line, t)).toMatchObject({ ok: true, name: s.name });
  });
});

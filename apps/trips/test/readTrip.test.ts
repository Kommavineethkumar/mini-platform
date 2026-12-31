import { describe, expect, it } from "vitest";
import { daysText, readTripLine, tripStarters } from "../src/readTrip";

const TODAY = "2026-12-24"; // a Thursday
const read = (line: string, today = TODAY) => { const r = readTripLine(line, today); return r.ok ? [r.name, r.from, r.to] : r.help; };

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
    ["Rome for 4 nights from 3 May", ["Rome", "2027-05-03", "2027-05-07"]],
    ["Rome, 4 nights from 3 May", ["Rome", "2027-05-03", "2027-05-07"]],
    ["Rome for a week from May 3", ["Rome", "2027-05-03", "2027-05-10"]],
    ["Rome for 2 nights 3 to 7 May", ["Rome for 2 nights", "2027-05-03", "2027-05-07"]],
    ["First 100 days 3 May", ["First 100 days", "2027-05-03", "2027-05-03"]],
    ["Rome May 3 for a week", ["Rome", "2027-05-03", "2027-05-10"]],
    ["Berlin 9 Jan", ["Berlin", "2027-01-09", "2027-01-09"]],
    ["Visit to Ana next weekend", ["Visit to Ana", "2027-01-02", "2027-01-03"]],
    ["2027-05-03 to 2027-05-07 Tuscany", ["Tuscany", "2027-05-03", "2027-05-07"]],
    ["Route 66", ["Route 66", undefined, undefined]],
    ["Summer in May", ["Summer in May", undefined, undefined]],
    ["Marchfield 24 to 26 dec", ["Marchfield", "2026-12-24", "2026-12-26"]],
    ["Lisbon 3 May to May 7", ["Lisbon", "2027-05-03", "2027-05-07"]],
    ["Lisbon 3 May to 7", ["Lisbon", "2027-05-03", "2027-05-07"]],
    ["3 May - 7, Lisbon", ["Lisbon", "2027-05-03", "2027-05-07"]],
    ["Lisbon Mon 3 May to Fri 7 2028", ["Lisbon", "2028-05-03", "2028-05-07"]],
    ["Lisbon 3 May - 4 people", ["Lisbon - 4 people", "2027-05-03", "2027-05-03"]],
    ["Lisbon May 3 - 4 people", ["Lisbon - 4 people", "2027-05-03", "2027-05-03"]],
    ["Lisbon May 3 - 14 friends", ["Lisbon - 14 friends", "2027-05-03", "2027-05-03"]],
    ["May 3-7 Rome", ["Rome", "2027-05-03", "2027-05-07"]],
    ["Lisbon between 3 May and 7 May", ["Lisbon", "2027-05-03", "2027-05-07"]],
    ["Lisbon between 3 and 7 May", ["Lisbon", "2027-05-03", "2027-05-07"]],
    ["Lisbon, between May 3 & 7", ["Lisbon", "2027-05-03", "2027-05-07"]],
    ["Between 28 Dec and 3 Jan Oslo", ["Oslo", "2026-12-28", "2027-01-03"]],
    ["Between two lakes 3 May", ["Between two lakes", "2027-05-03", "2027-05-03"]],
    ["Good Friday 26 March", ["Good Friday", "2027-03-26", "2027-03-26"]],
    ["Good Friday 26 to 29 March", ["Good Friday", "2027-03-26", "2027-03-29"]],
    ["Oslo Dec 28 - 3 Jan", ["Oslo", "2026-12-28", "2027-01-03"]],
    ["Lisbon Mon 3 May to Fri 7 May", ["Lisbon", "2027-05-03", "2027-05-07"]],
    ["Lisbon from Monday, 3 to Friday 7 May", ["Lisbon", "2027-05-03", "2027-05-07"]],
    ["Lisbon Mon May 3 to 7", ["Lisbon", "2027-05-03", "2027-05-07"]],
    ["İstanbul 3 to 7 May", ["İstanbul", "2027-05-03", "2027-05-07"]],
    ["İSTANBUL 3 MAY FOR A WEEK", ["İSTANBUL", "2027-05-03", "2027-05-10"]],
    ["24/7 Fitness camp 3 to 7 May", ["24/7 Fitness camp", "2027-05-03", "2027-05-07"]],
    ["Lisbon v2.0 3 May", ["Lisbon v2.0", "2027-05-03", "2027-05-03"]],
    ["Hiking 29 Feb to 3 March", ["Hiking", "2028-02-29", "2028-03-03"]],
    ["March for climate", ["March for climate", undefined, undefined]],
    ["Lisbon May 2027", ["Lisbon May 2027", undefined, undefined]],
    ["Area 51 May 3 to 7", ["Area 51", "2027-05-03", "2027-05-07"]],
    ["Area 51 - 3 May", ["Area 51", "2027-05-03", "2027-05-03"]],
    ["Route 31 June 3", ["Route 31", "2027-06-03", "2027-06-03"]],
    ["Goa friday to sunday", ["Goa", "2026-12-25", "2026-12-27"]],
    ["Goa from Thu to Sun", ["Goa", "2026-12-24", "2026-12-27"]],
    ["Goa Wed-Mon", ["Goa", "2026-12-30", "2027-01-04"]],
    ["Goa from Friday for 3 nights", ["Goa", "2026-12-25", "2026-12-28"]],
    ["Goa, 3 nights from Friday", ["Goa", "2026-12-25", "2026-12-28"]],
    ["Goa on Saturday", ["Goa", "2026-12-26", "2026-12-26"]],
    ["Sunday lunch", ["Sunday lunch", undefined, undefined]],
    ["Good Friday to Easter Monday", ["Good Friday to Easter Monday", undefined, undefined]],
    ["Monday club to Oslo", ["Monday club to Oslo", undefined, undefined]],
    ["June and Mark 3 to 7 May", ["June and Mark", "2027-05-03", "2027-05-07"]],
  ])("%s", (line, want) => { expect(read(line)).toEqual(want); });

  it.each([
    ["2026-05-05", "Lisbon 3 to 7 May", "2026-05-03", "2026-05-07"],
    ["2026-05-07", "Lisbon May 3 to 7", "2026-05-03", "2026-05-07"],
    ["2026-05-08", "Lisbon 3 to 7 May", "2027-05-03", "2027-05-07"],
    ["2026-05-05", "Lisbon 3 May for a week", "2026-05-03", "2026-05-10"],
    ["2026-05-05", "Lisbon 3 May", "2027-05-03", "2027-05-03"],
    ["2027-01-02", "Oslo 28 Dec to 3 Jan", "2026-12-28", "2027-01-03"],
    ["2027-01-02", "Oslo 28 Dec for 10 nights", "2026-12-28", "2027-01-07"],
    ["2027-01-02", "Oslo 28 Dec to 3 Jan 2027", "2026-12-28", "2027-01-03"],
    [TODAY, "Oslo 28 Dec to 3 Jan 2028", "2027-12-28", "2028-01-03"],
    [TODAY, "Oslo 28 Dec 2027 to 3 Jan", "2027-12-28", "2028-01-03"],
    [TODAY, "Oslo 28 Dec 2027 to 3 Jan 2028", "2027-12-28", "2028-01-03"],
    [TODAY, "Oslo 3 to 7 May 2025", "2025-05-03", "2025-05-07"],
  ])("on %s, %s", (today, line, from, to) => { expect(read(line, today).slice(1)).toEqual([from, to]); });

  it.each([
    ["Monday", "2026-12-21", "2026-12-26", "2027-01-02"],
    ["Friday", "2026-12-25", "2026-12-26", "2027-01-02"],
    ["Saturday", "2026-12-26", "2026-12-26", "2027-01-02"],
    ["Sunday", "2026-12-27", "2026-12-26", "2027-01-02"],
  ])("knows which weekend is meant on a %s", (_, today, here, next) => {
    expect(read("Ana this weekend", today)[1]).toBe(here);
    expect(read("Ana Next Weekend", today)[1]).toBe(next);
  });

  it.each([
    ["Paris 28 to 31 April", "April has 30 days."],
    ["Paris April 28 to 31", "April has 30 days."],
    ["Paris 31 April to 3 May", "April has 30 days."],
    ["Paris 3 May to 45 May", "May has 31 days."],
    ["Paris 31 April", "April has 30 days."],
    ["Paris 28 to 30 Feb", "February has 28 or 29 days."],
    ["Paris 25 to 29 Feb 2027", "February 2027 has 28 days."],
    ["Paris 2027-04-28 to 2027-04-31", "April 2027 has 30 days."],
  ])("says that a day is not there: %s", (line, help) => { expect(read(line)).toBe(help); });

  it("asks for a month in words when a day is in numbers", () => {
    for (const line of ["Lisbon 3/5 to 7/5", "Lisbon 3.5.2027", "Lisbon 3/7 May", "Lisbon 28/4 to 3 May", "Lisbon 3 May to 7/5"]) expect(read(line)).toBe("Write the days with their month in words, like 3 to 7 May.");
  });
  it("reads long odd text quickly", () => {
    const from = performance.now();
    for (const bit of [",", ", ", "from ", "on, ", "mon ", "3 ", "3 may ", "may 3 to ", "3 to ", "3/", "- "]) readTripLine(`x${bit.repeat(1000)}x`, TODAY);
    expect(performance.now() - from).toBeLessThan(2000);
  });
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

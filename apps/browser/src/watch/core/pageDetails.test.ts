import { hintFor } from "./ask";
import { describe, expect, it } from "vitest";
import { detailsChanged } from "./pageDetails";
import { judge, ruleOf } from "./rule";

const to = (before: string[], now: string[]) => detailsChanged(before, now).map((d) => `${d.was} > ${d.now}`);
/** Pages as their lines are read: a status page with the value under its label, a table, a venue, a train. */
const FLIGHT = ["AZ 1234", "Rome to Pisa", "Status", "On time", "Departure", "10:15", "Terminal", "1", "Gate", "B12", "Arrival", "11:20", "Local time", "08:31", "Last updated 3 minutes ago", "Flights from Rome", "Compare fares from €39"];
const put = (lines: string[], ...swaps: [string, string][]) => { const out = [...lines]; for (const [a, b] of swaps) out[out.indexOf(a)] = b; return out; };

describe("a flight's page", () => {
  it("tells of a new gate, time and status, each with its label", () => {
    expect(to(FLIGHT, put(FLIGHT, ["B12", "C2"]))).toEqual(["Gate B12 > Gate C2"]);
    expect(to(FLIGHT, put(FLIGHT, ["10:15", "11:05"], ["On time", "Delayed"]))).toEqual(["Status On time > Status Delayed", "Departure 10:15 > Departure 11:05"]);
    expect(to(FLIGHT, put(FLIGHT, ["B12", "To be announced"]))).toEqual(["Gate B12 > Gate To be announced"]);
  });
  it("leaves out the clock, when it was updated, fares and a line that moved", () => {
    expect(to(FLIGHT, put(FLIGHT, ["08:31", "08:46"], ["Last updated 3 minutes ago", "Last updated just now"], ["Compare fares from €39", "Compare fares from €45"]))).toEqual([]);
    expect(to(FLIGHT, ["Book a hotel in Pisa", ...FLIGHT])).toEqual([]);
    expect(to(["Departs in 3 hours", "10:01"], ["Departs in 2 hours", "10:16"])).toEqual([]);
  });
  it("reads one line that holds its own words", () => {
    expect(to(["AZ1234 departs 10:15 from gate B12"], ["AZ1234 departs 11:05 from gate C2"])).toEqual(["AZ1234 departs 10:15 from gate B12 > AZ1234 departs 11:05 from gate C2"]);
    expect(to(["Status: On time"], ["Status: Cancelled"])).toEqual(["Status: On time > Status: Cancelled"]);
    expect(to(["On time"], ["Delayed"])).toEqual(["On time > Delayed"]);
    expect(to(["Departs 9:15 AM"], ["Departs 1:15 PM"])).toEqual(["Departs 9:15 AM > Departs 1:15 PM"]);
    expect(to(["Departs 10:15"], ["departs  10:15"])).toEqual([]);
  });
  it("tells of a line that is new, once", () => {
    expect(to(FLIGHT, [...FLIGHT, "This flight is delayed. New departure 11:05.", "This flight is delayed. New departure 11:05."])).toEqual([" > This flight is delayed. New departure 11:05."]);
    expect(to(FLIGHT, [...FLIGHT, "Sign up for our newsletter", "Ask us at 12:30 or later"])).toEqual([]);
  });
});
describe("other booking pages", () => {
  it("a train's platform, in a row of a table", () => {
    expect(to(["10:15 Florence Platform 4 On time", "10:32 Siena Platform 2 On time"], ["10:15 Florence Platform 7 On time", "10:32 Siena Platform 2 On time"])).toEqual(["10:15 Florence Platform 4 On time > 10:15 Florence Platform 7 On time"]);
  });
  it("a board of departures: each line stays itself, whatever leaves above it", () => {
    const board = ["09:40 Pier 2 On time", "11:20 Pier 1 On time", "14:00 Pier 3 On time"];
    expect(to(board, ["09:40 Pier 2 On time", "11:20 Pier 1 Delayed to 11:45", "14:00 Pier 3 On time"])).toEqual(["11:20 Pier 1 On time > 11:20 Pier 1 Delayed to 11:45"]);
    expect(to(board, ["09:40 Pier 2 Departed", "11:20 Pier 1 On time", "14:00 Pier 3 On time"])).toEqual(["09:40 Pier 2 On time > 09:40 Pier 2 Departed"]);
    expect(to(board, ["11:20 Pier 1 On time", "14:00 Pier 3 On time"])).toEqual([]);
    expect(to(board, ["11:20 Pier 1 On time", "14:00 Pier 4 On time"])).toEqual(["14:00 Pier 3 On time > 14:00 Pier 4 On time"]);
    // A new one at the end of the board is new, and not another one with everything changed.
    expect(to(board, ["11:20 Pier 1 On time", "14:00 Pier 3 On time", "16:10 Pier 4 On time"])).toEqual([" > 16:10 Pier 4 On time"]);
    expect(to(board, ["09:40 Pier 2 On time", "11:20 Pier 1 On time", "15:30 Pier 3 On time"])).toEqual(["14:00 Pier 3 On time > 15:30 Pier 3 On time"]);
  });
  it("a museum's opening hours, and that it closed", () => {
    expect(to(["Opening hours", "Tuesday to Sunday 8:15 to 18:30", "Tickets from €25"], ["Opening hours", "Tuesday to Sunday 8:15 to 13:50", "Tickets from €25"])).toEqual(["Tuesday to Sunday 8:15 to 18:30 > Tuesday to Sunday 8:15 to 13:50"]);
    expect(to(["Welcome"], ["Welcome", "The gallery is closed on 14 May."])).toEqual([" > The gallery is closed on 14 May."]);
  });
  it("a concert that moved, and a hotel's reception", () => {
    expect(to(["Doors 19:00"], ["Doors 20:00", "Rescheduled"])).toEqual(["Doors 19:00 > Doors 20:00", " > Rescheduled"]);
    expect(to(["Check-in", "from 15:00"], ["Check-in", "from 16:00"])).toEqual(["Check-in from 15:00 > Check-in from 16:00"]);
  });
  it("a time in another language, and not when that page was updated", () => {
    expect(to(["Abflug 10:15 Uhr", "Aktualisiert 09:12"], ["Abflug 11:05 Uhr", "Aktualisiert 09:27"])).toEqual(["Abflug 10:15 Uhr > Abflug 11:05 Uhr"]);
  });
  it("says nothing of the news and comments around it", () => {
    expect(to(["12:01 Mayor opens bridge", "Posted 11:20"], ["12:09 Storm on the coast", "12:01 Mayor opens bridge", "Posted 11:44"])).toEqual([]);
  });
});
describe("what is asked for", () => {
  it("is taken from plain words, beside any change", () => {
    for (const ask of ["when a time, gate or status changes", "tell me when the gate changes", "when the time or the platform changes", "opening hours change"]) expect(ruleOf(ask), ask).toEqual({ kind: "details" });
    expect(ruleOf("when anything changes")).toEqual({ kind: "change" });
    expect(ruleOf("when the price changes")).toEqual({ kind: "price", any: true });
    expect(judge({ kind: "details" }, { url: "", title: "", lines: [], extra: [], data: [], password: false, via: "fetch" }, { added: ["Gate C2"], gone: ["Gate B12"], worth: true, quote: "Gate C2" })).toEqual({ met: true, fresh: true, quote: "Gate C2" });
  });
});

describe("on the screens that set up and list watches", () => {
  it("goes on like any change, and says so while it is set up", () => {
    expect(hintFor("when a time, gate or status changes", undefined)).toMatchObject({ kind: "new", better: [] });
  });
});

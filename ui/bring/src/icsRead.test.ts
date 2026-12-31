import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { icsFile } from "./ics";
import { isIcs, readIcs } from "./icsRead";

const file = (...lines: string[]): string => ["BEGIN:VCALENDAR", "VERSION:2.0", ...lines, "END:VCALENDAR"].join("\r\n");
const event = (...lines: string[]): string => file("BEGIN:VEVENT", "UID:1@x", ...lines, "END:VEVENT");
const first = (text: string) => readIcs(text).events[0];

describe("a calendar file", () => {
  it("counts a length from the moment it starts, also over the hour that a clock change takes", () => {
    const prior = process.env.TZ;
    process.env.TZ = "America/New_York";
    // 01:30 in New York, half an hour before the clocks go from 2:00 to 3:00. Two hours on it is 4:30.
    try { expect(first(event("DTSTART:20260308T063000Z", "DURATION:PT2H"))).toMatchObject({ start: { day: "2026-03-08", time: "01:30" }, end: { day: "2026-03-08", time: "04:30", utc: true } }); }
    finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
  });
  // Node reads TZ each time a Date is asked for its clock time.
  const zone = process.env.TZ;
  beforeEach(() => { process.env.TZ = "Asia/Kolkata"; });
  afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

  it("joins folded lines and takes back escapes", () => {
    const e = first(event("DTSTART:20261224T094000", "SUMMARY:Flight TP 1234\\, Lis", " bon to", "\t Porto\\; seat 4A", "DESCRIPTION:Line one\\nLine two \\\\ end", "LOCATION:Terminal 1\\nLisbon"));
    expect(e).toMatchObject({ title: "Flight TP 1234, Lisbon to Porto; seat 4A", note: "Line one\nLine two \\ end", place: "Terminal 1, Lisbon", uid: "1@x" });
  });
  it("keeps the clock time of a zone or of none, and turns UTC into this device's", () => {
    expect(first(event('DTSTART;TZID="Europe/Lisbon":20261224T094000', "DTEND;TZID=Europe/Madrid:20261224T120500"))).toMatchObject({ start: { day: "2026-12-24", time: "09:40" }, end: { day: "2026-12-24", time: "12:05" } });
    expect(first(event("DTSTART:20261224T094000"))?.start).toEqual({ day: "2026-12-24", time: "09:40" });
    expect(first(event("DTSTART:20261224T200000Z", "DTEND:20261224T203000Z"))).toMatchObject({ start: { day: "2026-12-25", time: "01:30", utc: true }, end: { day: "2026-12-25", time: "02:00", utc: true } });
  });
  it("reads whole days with the last day included, and lengths", () => {
    expect(first(event("DTSTART;VALUE=DATE:20261224", "DTEND;VALUE=DATE:20261228"))).toMatchObject({ start: { day: "2026-12-24" }, end: { day: "2026-12-27" } });
    expect(first(event("DTSTART;VALUE=DATE:20261224", "DURATION:P3D"))?.end).toEqual({ day: "2026-12-26" });
    expect(first(event("DTSTART:20261224T233000", "DURATION:PT1H30M"))?.end).toEqual({ day: "2026-12-25", time: "01:00" });
    expect(first(event("DTSTART:20261224T100000", "DTEND:20261223T100000"))?.end).toBeUndefined();
  });
  it("does not take an alarm's lines for the event's", () => {
    const e = first(event("DTSTART:20261224T094000", "BEGIN:VALARM", "TRIGGER:-PT1H", "DESCRIPTION:Reminder", "SUMMARY:Alarm", "END:VALARM", "SUMMARY:Hotel"));
    expect(e).toMatchObject({ title: "Hotel", note: "" });
  });
  it("reads back what Mini writes", () => {
    const text = icsFile([
      { uid: "a", title: "Hôtel, “Le Parc”; 2 nights", start: "2026-12-24", end: "2026-12-26", place: "12 Rue X\nParis", note: "Ask for a\\b\nquiet room ".repeat(20).trim(), url: "https://example.com/a?b=1" },
      { uid: "b", title: "Train", start: "2026-12-24T09:40", end: "2026-12-24T12:05", repeat: "FREQ=DAILY" },
    ]);
    const { events, unread } = readIcs(text);
    expect(unread).toBe(0);
    expect(events[0]).toMatchObject({ uid: "a", title: "Hôtel, “Le Parc”; 2 nights", start: { day: "2026-12-24" }, end: { day: "2026-12-26" }, place: "12 Rue X, Paris", note: "Ask for a\\b\nquiet room ".repeat(20).trim(), url: "https://example.com/a?b=1" });
    expect(events[1]).toMatchObject({ uid: "b", start: { day: "2026-12-24", time: "09:40" }, end: { day: "2026-12-24", time: "12:05" }, repeat: "FREQ=DAILY" });
  });
  it("keeps an end that is earlier by the clock of another place, by a day at most", () => {
    const flight = (start: string, end: string, to = "Pacific/Honolulu") => first(event(`DTSTART;TZID=Asia/Tokyo:${start}`, `DTEND;TZID=${to}:${end}`))?.end;
    expect(flight("20270101T203000", "20270101T084000")).toEqual({ day: "2027-01-01", time: "08:40" });
    expect(flight("20270101T003000", "20261231T124000")).toEqual({ day: "2026-12-31", time: "12:40" });
    expect(flight("20270101T003000", "20261230T124000")).toBeUndefined();
    expect(flight("20270101T203000", "20270101T084000", "Asia/Tokyo")).toBeUndefined();
  });
  it("stays whole on damaged and hostile input", () => {
    expect(readIcs("").events).toEqual([]);
    expect(isIcs("PK\u0003\u0004")).toBe(false);
    expect(isIcs("\ufeffbegin:vcalendar\r\n")).toBe(true);
    const bad = readIcs(file("BEGIN:VEVENT", "SUMMARY:No day", "END:VEVENT", "BEGIN:VEVENT", "DTSTART:20260230", "END:VEVENT", "garbage", "BEGIN:VEVENT", "DTSTART:20260228T256100", "END:VEVENT", "BEGIN:VEVENT", "DTSTART:20260228"));
    expect(bad).toMatchObject({ events: [], unread: 3 });
    const js = first(event("DTSTART:20260228", "URL:javascript:alert(1)", "__PROTO__:x", "SUMMARY:<img src=x onerror=alert(1)>"));
    expect(js).toMatchObject({ url: "", title: "<img src=x onerror=alert(1)>" });
    const many = readIcs(file(...Array.from({ length: 30 }, () => "BEGIN:VEVENT\r\nDTSTART:20260228\r\nEND:VEVENT")), 10);
    expect([many.events.length, many.more]).toEqual([10, true]);
  });
});

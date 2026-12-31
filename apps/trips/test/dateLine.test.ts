// A flight over the date line lands the day before it left, by the calendars of both places: out on 1 January, there on 31 December.
import { icsFile } from "@mini/bring/ics";
import { readIcs } from "@mini/bring/icsRead";
import { describe, expect, it } from "vitest";
import { type Booking, emptyContents, readContents, type Trip, withBooking } from "../src/core";
import { planCalendar, readCalendar, tripEvents } from "../src/files";
import { nightsOf } from "../src/nights";
import { paceOf } from "../src/pages";
import { readBooking } from "../src/paste";
import { isOver, layOut, whenText } from "../src/plan";

const FLIGHT: Booking = { id: "b1", type: "flight", title: "Flight to Honolulu", from: "2027-01-01", fromTime: "00:30", to: "2026-12-31", toTime: "12:40", code: "HX7K2P" };
const TRIP: Trip = { v: 1, id: "t1", name: "Hawaii", from: "2026-12-31", to: "2027-01-04" };

describe("a flight that lands the day before it left", () => {
  it("can be written down and is read again as it was", () => {
    const { id, type, title, ...fields } = FLIGHT;
    expect(withBooking({ id, type, title }, fields)).toEqual(FLIGHT);
    expect(readContents({ bookings: [FLIGHT] }).bookings).toEqual([FLIGHT]);
  });
  it("stays a slip for anything else, or for more than a day", () => {
    expect(() => withBooking({ ...FLIGHT, type: "train" }, {})).toThrow("It ends before it starts");
    expect(() => withBooking(FLIGHT, { to: "2026-12-30" })).toThrow("It ends before it starts");
    expect(readContents({ bookings: [{ ...FLIGHT, type: "stay" }] }).bookings[0]?.to).toBeUndefined();
  });
  it("stands on both days, and is over only after it left", () => {
    expect(whenText(FLIGHT)).toBe("Fri 1 Jan, 00:30 to Thu 31 Dec, 12:40");
    expect(layOut(TRIP, { plan: [], bookings: [FLIGHT] }, "2026-12-31").days.slice(0, 2).map((d) => d.entries.map((e) => [e.time, e.what]))).toEqual([[["12:40", "Arrives"]], [["00:30", "Leaves"]]]);
    expect([isOver(FLIGHT, "2027-01-01"), isOver(FLIGHT, "2027-01-02")]).toEqual([false, true]);
    expect(paceOf(FLIGHT, new Date(2026, 11, 31, 23).getTime())).not.toBeNull();
    expect(nightsOf(TRIP, [FLIGHT])).toEqual([]);
  });
  it("comes back whole from a calendar file, with and without its time", () => {
    for (const b of [FLIGHT, { ...FLIGHT, toTime: undefined }, { ...FLIGHT, fromTime: undefined }]) {
      const text = icsFile(tripEvents(TRIP, { plan: [], bookings: [b as Booking] }, true)), read = planCalendar(readCalendar(readIcs(text)), { kind: "trip", trip: TRIP, contents: emptyContents(), came: () => undefined });
      const { id: _id, ...whole } = JSON.parse(JSON.stringify(b));
      expect(read.pieces.map((p) => p.kind === "booking" && p.booking)).toEqual([whole]);
    }
  });
  it("is read from an airline's calendar file, with the clock of each place, and so is one that lands earlier on the same day", () => {
    const file = (start: string, end: string) => readCalendar(readIcs(["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:a@fly.example", `DTSTART;TZID=Asia/Tokyo:${start}`, `DTEND;TZID=Pacific/Honolulu:${end}`, "SUMMARY:Flight HA 460 HND-HNL", "END:VEVENT", "END:VCALENDAR"].join("\r\n"))).pieces[0];
    expect(file("20270101T003000", "20261231T124000")).toMatchObject({ from: "2027-01-01", to: "2027-01-01", kind: "booking", booking: { from: "2027-01-01", fromTime: "00:30", to: "2026-12-31", toTime: "12:40" } });
    const same = file("20270101T203000", "20270101T084000");
    expect(same).toMatchObject({ kind: "booking", booking: { from: "2027-01-01", fromTime: "20:30", toTime: "08:40" } });
    expect(same?.kind === "booking" && same.booking.to).toBeUndefined();
  });
  it("is read from the text of a mail", () => {
    expect(readBooking("Flight HA 460\nDeparture: 1 January 2027, 00:30\nArrival: 31 December 2026, 12:40")).toMatchObject({ type: "flight", from: "2027-01-01", fromTime: "00:30", to: "2026-12-31", toTime: "12:40" });
  });
});

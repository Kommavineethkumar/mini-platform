import { describe, expect, it } from "vitest";
import { readBooking, typeOf } from "../src/paste";

const TRIP = { from: "2027-05-14", to: "2027-05-21" };

describe("reading a confirmation", () => {
  it("reads a flight, and not the dates of the mail or of its terms", () => {
    expect(readBooking(`> From: Example Air <noreply@air.example>
> Date: Mon, 3 May 2027 10:12
> Subject: Your flight to Pisa
> Booking reference: HX7K2P
> Flight EX 1675
> Friday, 14 May 2027
> Departure 10:15 Rome (FCO)
> Arrival 11:10 Pisa (PSA)
> Free changes until 10 May 2027. Paid on 3 May 2027.`)).toEqual({ type: "flight", title: "Flight EX 1675", from: "2027-05-14", fromTime: "10:15", toTime: "11:10", code: "HX7K2P", notes: [] });
  });
  it("reads where a flight goes when the airports stand behind their towns", () => {
    const at = (way: string) => readBooking(`Booking reference: K7QX2M\n${way}\nFlight EX 456\n14 May 2027\nDeparture 10:30  Arrival 12:05`).title;
    expect(at("Chennai (MAA) to Goa (GOX)")).toBe("Flight EX 456, Chennai to Goa");
    expect(at("New York (JFK) - Rome (FCO)")).toBe("Flight EX 456, New York to Rome");
    expect(at("Chennai to Goa in two hours")).toBe("Flight EX 456");
  });
  it("reads an address that stands under the name of a stay, and nothing else that stands there", () => {
    const under = (line: string) => readBooking(`Your booking is confirmed!\nHotel Belvedere\n${line}\nCheck-in Friday 14 May 2027 (from 15:00)\nCheck-out Monday 17 May 2027`);
    expect(under("Calangute - Baga Road, Baga, Goa 403516, India")).toMatchObject({ title: "Hotel Belvedere", place: "Calangute - Baga Road, Baga, Goa 403516, India" });
    for (const other of ["Free WiFi, breakfast, pool", "2 rooms, 7 nights", "Friday, 14 May 2027, 15:00, two rooms", "Questions, changes, more: help@hotel.example 24", "Phone: +39 055 123 4567"]) expect(under(other).place, other).toBeUndefined();
  });
  it("reads a stay with its address and phone number", () => {
    expect(readBooking(`Your booking at Hotel Giotto is confirmed.
Confirmation number: 3456.789.012
Check-in: Friday 14 May 2027 (15:00 - 22:00)
Check-out: Monday 17 May 2027 (until 11:00)
Address: Via Roma 12, 50123 Florence
Phone: +39 055 123 4567
Free cancellation until 12 May 2027`)).toEqual({ type: "stay", title: "Hotel Giotto", from: "2027-05-14", fromTime: "15:00", to: "2027-05-17", toTime: "11:00", code: "3456.789.012", place: "Via Roma 12, 50123 Florence", phone: "+39 055 123 4567", notes: [] });
  });
  it("reads two columns, one over the other", () => {
    expect(readBooking("Hotel Belvedere\nCheck-in   Check-out\nFri 14 May 2027   Mon 17 May 2027\n15:00   11:00\nReservation code\nQWERTY")).toMatchObject({ title: "Hotel Belvedere", from: "2027-05-14", fromTime: "15:00", to: "2027-05-17", toTime: "11:00", code: "QWERTY" });
  });
  it("reads a train and a ticket in one paragraph", () => {
    expect(readBooking("Florence S.M. Novella → Pisa Centrale\n16.05.2027 08:28 - 09:28\nTrain 3101 PNR: B4TK9Z")).toMatchObject({ type: "train", title: "Train, Florence S.M. Novella to Pisa Centrale", from: "2027-05-16", fromTime: "08:28", toTime: "09:28", code: "B4TK9Z" });
    expect(readBooking("Hello, Your tickets for the Uffizi Gallery are ready. Entry on 15/05/2027 at 9:30 am. Order number 88231. Payment received 3 May 2027.")).toEqual({ type: "ticket", title: "Uffizi Gallery", from: "2027-05-15", fromTime: "09:30", code: "88231", notes: [] });
  });
  it("reads a train ticket as Indian Railways prints it", () => {
    const ticket = (day: string) => `IRCTC e-Ticket\nPNR: 4521897630\nTrain: 10103 / MANDOVI EXPRESS\nFrom: MUMBAI CSMT (CSMT)  To: MADGAON (MAO)\nDate of Journey: ${day}  Departure: 07:10  Arrival: 19:20\nCoach: B2  Seat: 23, 24`;
    for (const day of ["15-May-2027", "15-MAY-27", "15/May/2027"]) expect(readBooking(ticket(day), TRIP), day).toEqual({ type: "train", title: "Train, Mumbai CSMT to Madgaon", from: "2027-05-15", fromTime: "07:10", toTime: "19:20", code: "4521897630", notes: [] });
  });
  it("takes the sender and receiver of a mail for no route, and leaves a place as it is written otherwise", () => {
    expect(readBooking("From: Example Rail\nTo: Asha Rao\nYour train on 15 May 2027 at 09:10").title).toBeUndefined();
    expect(readBooking("From: Florence S.M. Novella To: Pisa Centrale\nTrain 3101 on 15 May 2027 at 09:10").title).toBe("Train, Florence S.M. Novella to Pisa Centrale");
  });
  it("reads American dates and a night flight, and asks to check the day it ends", () => {
    const s = readBooking("Flight BA 23 departs May 14, 2027 11:30 PM from Rome to London, arrives 1:10 AM. Duration 2:40, GMT+01:00.");
    expect(s).toMatchObject({ title: "Flight BA 23, Rome to London", from: "2027-05-14", fromTime: "23:30", toTime: "01:10" });
    expect(s.notes).toEqual(["The end is earlier than the start. If it ends on another day, fill in that day."]);
  });
});

describe("days and times written as a stretch", () => {
  it("reads both days when the month or the year is said once", () => {
    const days = (text: string, near = {}) => { const { from, to, notes } = readBooking(`Hotel Roma\n${text}`, near); return [from, to, notes.length]; };
    for (const near of [{}, { from: "2026-12-26", to: "2027-01-05" }]) {
      for (const t of ["Dec 28 - 30, 2026", "Dec 28-30 2026", "December 28th to 30th, 2026", "28 - 30 Dec 2026", "Mon, Dec 28 to Wed, Dec 30, 2026", "28 Dec - 30 Dec 2026"]) expect(days(t, near), t).toEqual(["2026-12-28", "2026-12-30", 0]);
      for (const t of ["Dec 28 – Jan 3, 2027", "28 Dec - 3 Jan 2027"]) expect(days(t, near), t).toEqual(["2026-12-28", "2027-01-03", 0]);
    }
    expect(days("Dec 28, 2026 - 30 guests")).toEqual(["2026-12-28", undefined, 0]);
    expect(days("Dec 28 - 30 guests", { from: "2026-12-26", to: "2027-01-05" })).toEqual(["2026-12-28", undefined, 1]);
  });
  it("gives an “am” or “pm” at the end to both times", () => {
    const times = (text: string) => { const { fromTime, toTime } = readBooking(`Tour\n28 Dec 2026 ${text}`); return [fromTime, toTime]; };
    expect(["1:00 - 3:00 pm", "1:30 to 3pm", "9 - 11 am", "11:30 - 1 pm", "11 - 1 pm", "9:00-11:00", "Gate 4 - 11:30 am"].map(times))
      .toEqual([["13:00", "15:00"], ["13:30", "15:00"], ["09:00", "11:00"], ["11:30", "13:00"], ["11:00", "13:00"], ["09:00", "11:00"], ["11:30", undefined]]);
  });
});

describe("what is not sure", () => {
  it("leaves a day that can be read two ways empty, and says so", () => {
    const text = "Car rental. Pick-up: 05/06/2027 10:00";
    const s = readBooking(text);
    expect(s.from).toBeUndefined();
    expect(s.fromTime).toBeUndefined();
    expect(s.notes[0]).toBe("05/06/2027 can be 5 Jun or 6 May, so fill in the day yourself.");
    const near = readBooking(text, { from: "2027-06-04", to: "2027-06-08" });
    expect(near).toMatchObject({ from: "2027-06-05", fromTime: "10:00" });
    expect(near.notes[0]).toContain("The dates of this trip fit 5 Jun.");
    expect(readBooking("Pick-up: 05/14/2027").from).toBe("2027-05-14");
    expect(readBooking("Pick-up: 05/05/2027").from).toBe("2027-05-05");
  });
  it("does not make up a year, nor an end", () => {
    expect(readBooking("Departs 14 May 10:00")).toMatchObject({ notes: ["The text gives no year for 14 May, so fill in the day yourself.", "The text gives 10:00 as the time, but no day that is sure."] });
    expect(readBooking("Departs 14 May 10:00", TRIP)).toMatchObject({ from: "2027-05-14", notes: ["The text gives no year. 2027 comes from the dates of this trip."] });
    expect(readBooking("Departs 14 October 10:00", TRIP).from).toBeUndefined();
    // The end has a day, but not a sure one: its time alone would read as the same day.
    const s = readBooking("Check-in: 14/05/2027 15:00\nCheck-out: 06/05/2027 11:00");
    expect(s.from).toBe("2027-05-14");
    expect(s.to).toBeUndefined();
    expect(s.toTime).toBeUndefined();
  });
  it("says when there is more than one journey or code", () => {
    const s = readBooking("Booking reference: ABC123\nDeparture 14 May 2027 10:00\nArrival 12:00\nDeparture 21 May 2027 18:00\nArrival 20:00\nBooking reference: XYZ789");
    expect(s).toMatchObject({ from: "2027-05-14", fromTime: "10:00", toTime: "12:00", code: "ABC123" });
    expect(s.notes).toHaveLength(2);
  });
  it("finds nothing in other text, and takes no word for a code", () => {
    expect(readBooking("See you soon. It costs 12.50 and may rain.")).toEqual({ notes: [] });
    expect(readBooking("")).toEqual({ notes: [] });
    expect(readBooking("Your booking reference is in the attached file. BOOKING NUMBER BELOW").code).toBeUndefined();
    expect(readBooking("Reference PLEASE keep").code).toBeUndefined();
  });
  it("copes with a very long mail", () => {
    const at = performance.now();
    readBooking(`${"Terms apply to A Long Name of Things from here to There and so on, ".repeat(3000)}\nBooking reference: ABC123`);
    expect(performance.now() - at).toBeLessThan(1500);
  });
  it("tells the kind from a title", () => {
    expect([typeOf("Hotel Giotto"), typeOf("Train to Pisa"), typeOf("Flight home"), typeOf("Dinner")]).toEqual(["stay", "train", "flight", undefined]);
  });
});

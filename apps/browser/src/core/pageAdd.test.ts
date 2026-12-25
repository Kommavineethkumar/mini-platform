// What counts as one thing on a page: a booking's own days, a bill's and the day an article was written are not dates of their own.
import { describe, expect, it } from "vitest";
import { bookingSaid, daysIn, heldOn, holdsBooking } from "./pageAdd";
import type { PageBookings } from "./pageBooking";
import type { PageDates } from "./pageDates";
import type { Offer } from "./pageOffers";

const URL = "https://a.example/";
const dates = (lines: string[], over: Partial<PageDates> = {}): PageDates => ({ url: URL, events: [], lines: lines.map((text) => ({ text })), cut: false, ...over });
const booking = (over: Partial<PageBookings> = {}): PageBookings => ({ url: URL, bookings: [], lines: [], ...over });
const FLIGHT = booking({ own: true, bookings: [{ type: "flight", title: "Flight AI 121", start: "2027-05-14T22:40+05:30", end: "2027-05-15T06:10+04:00", code: "HX7K2P" }] });
const HOTEL = booking({ lines: ["Your booking is confirmed", "Check-in 4 May 2027", "Check-out 7 May 2027"] });
const event = (title: string, start: string): Offer => ({ kind: "event", title, start }) as Offer;
const recipe = { kind: "recipe", title: "Lemon tart", ingredients: ["4 lemons"], steps: [] } as unknown as Offer;
const bill = { kind: "bill", title: "Harbour Phone", bill: { title: "Harbour Phone", prices: [], next: "2027-01-05" } } as unknown as Offer;
const all = (d: PageDates | null, b: PageBookings | null = null, offers: Offer[] = []) => heldOn({ dates: d, booking: b, offers, today: "2026-12-25", dayOf: () => "2027-05-14" });
const held = (d: PageDates | null, b: PageBookings | null = null, offers: Offer[] = []) => Object.keys(all(d, b, offers)).filter((k) => k !== "datesOf");

describe("the days a line names", () => {
  it.each([
    ["Spring concert, 12 March 2027 at 19:00", "en", [[{ y: 2027, m: 3, d: 12 }]]],
    ["May 4 to May 7, 2027", "en", [[{ m: 5, d: 4 }], [{ y: 2027, m: 5, d: 7 }]]],
    ["4-7 May", "en", [[{ m: 5, d: 4 }], [{ m: 5, d: 7 }]]],
    ["2027-05-04", "en", [[{ y: 2027, m: 5, d: 4 }]]],
    ["am 5. Januar 2027", "de", [[{ y: 2027, m: 1, d: 5 }]]],
    ["3 de abril de 2027", "es", [[{ y: 2027, m: 4, d: 3 }]]],
    ["Due 05/01/2027", "en", [[{ y: 2027, m: 1, d: 5 }, { y: 2027, m: 5, d: 1 }]]],
    ["Posted 28/3/26", "en", [[{ y: 2026, m: 3, d: 28 }]]],
    ["next Friday", "en", null],
    ["Room 12, 40 seats", "en", null],
  ])("%s", (text, lang, days) => { expect(daysIn(text, lang)).toEqual(days); });
  it("reads an unknown language as English", () => { expect(daysIn("12 March", "xx-nope")).toEqual([[{ m: 3, d: 12 }]]); });
});

describe("alone, each is what it always was", () => {
  it("any day goes to Schedule, and any words of a booking to Trips", () => {
    expect(held(dates(["Posted 3 March 2020"]))).toEqual(["dates"]);
    expect(held(null, booking({ lines: ["Departure", "4 May"] }))).toEqual(["booking"]);
    expect(held(dates([]), booking())).toEqual([]);
    expect(held(null, null, [recipe])).toEqual([]);
  });
});

describe("dates and a booking", () => {
  it("a booking's own days are the booking", () => {
    expect(held(dates(["Departs 14 May 2027, 22:40", "Arrives 15 May"]), FLIGHT)).toEqual(["booking"]);
    expect(held(dates(["Departs 14 May 2027, 22:40", "Booked on 1 December 2026"]), FLIGHT)).toEqual(["booking"]);
    expect(held(dates(["Check-in 4 May 2027", "Check-out 7 May 2027"]), HOTEL)).toEqual(["booking"]);
  });
  it("another day to come is one more thing", () => {
    expect(held(dates(["Departs 14 May 2027, 22:40", "Change seats until 2 May 2027"]), FLIGHT)).toEqual(["dates", "booking"]);
    expect(held(dates(["Departs 14 May 2027", "Web check-in opens next Friday"]), FLIGHT)).toEqual(["dates", "booking"]);
    expect(held(dates(["1 May 2027", "2 May 2027", "3 May 2027", "8 May 2027", "9 May 2027"]), HOTEL)).toEqual(["dates", "booking"]);
  });
  it("a calendar that only mentions bookings holds dates", () => {
    const words = booking({ lines: ["Bookings: call the office", "Admission free", "Sports day 12 June 2027"] });
    expect(holdsBooking(words)).toBe(false);
    expect(held(dates(["Sports day 12 June 2027"]), words)).toEqual(["dates"]);
  });
  it("a page about one event holds dates, and with the reader's own ticket a booking", () => {
    const one = booking({ bookings: [{ type: "ticket", title: "Spring concert", start: "2027-03-12T19:00" }] }), day = dates([], { events: [{ title: "Spring concert", start: "2027-03-12T19:00" }] });
    expect(held(day, one)).toEqual(["dates"]);
    expect(held(day, { ...one, own: true })).toEqual(["booking"]);
    expect(held(day, { ...one, lines: ["Your tickets"] })).toEqual(["booking"]);
    // Without Schedule there are no dates to read, and Trips still takes it.
    expect(held(null, one)).toEqual(["booking"]);
  });
});

describe("beside what else the page offers", () => {
  it("leaves out the day it was written, days that are over and the day of the bill", () => {
    expect(held(dates(["Published 3 March 2024", "Updated 20 December"], { written: "2026-12-20" }), null, [recipe])).toEqual([]);
    expect(held(dates(["Next payment 5 January 2027"]), null, [bill])).toEqual([]);
    expect(held(dates(["Next payment 5 January 2027", "Prices go up on 1 March 2027"]), null, [bill])).toEqual(["dates"]);
  });
  it("the day of a bill is the bill's also when it can be read two ways", () => {
    const either = { kind: "bill", title: "Quay Pool", bill: { title: "Quay Pool", prices: [], said: "5/1/2027" } } as unknown as Offer;
    expect(held(dates(["Next payment: 5/1/2027"]), null, [either])).toEqual([]);
    expect(held(dates(["Next payment: 5/1/2027", "Closed on 9 March 2027"]), null, [either])).toEqual(["dates"]);
  });
  it("one event is that event; several can also be ticked in one go", () => {
    const day = (...names: string[]) => dates([], { events: names.map((title, i) => ({ title, start: `2027-03-1${i}` })) });
    expect(held(day("Fair"), null, [event("Fair", "2027-03-10")])).toEqual([]);
    expect(held(day("Fair", "Play"), null, [event("Fair", "2027-03-10"), event("Play", "2027-03-11")])).toEqual(["dates"]);
  });
  it("a table is no reason to leave dates out", () => { expect(held(dates(["Posted 3 March 2020"]), null, [{ kind: "table", title: "Fees" } as unknown as Offer])).toEqual(["dates"]); });
});

it("says in a few words what they are of", () => {
  expect(all(dates(["12 March: Fair", "14 March: Play"], { events: [{ title: "Concert", start: "2027-03-10" }] })).datesOf).toBe("Concert, 12 March: Fair and 1 more");
  expect(all({ ...dates([]), lines: [{ text: "12 March", under: "Fair" }, { text: "13 March", under: "Fair" }] }).datesOf).toBe("Fair");
  // Beside a booking, its own days are not what the row is about.
  expect(all(dates(["Departs 14 May 2027", "Change seats until 2 May 2027"]), FLIGHT).datesOf).toBe("Change seats until 2 May 2027");
  expect(bookingSaid(FLIGHT)).toBe("Flight AI 121");
  expect(bookingSaid(HOTEL)).toBe("");
});

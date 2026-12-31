import { describe, expect, it } from "vitest";
import { compareTrips, duplicate, emptyContents, findTrip, leadingTime, parsePackLine, parsePlanLine, parseTime, putBack, readContents, readTrip, rowOf, setAside, takeOut, withBooking, withPack, withPlan, withTrip, type Booking, type Contents, type Trip } from "../src/core";
import { addDays, addYears, agoText, aheadText, dateText, dayTitle, daysBetween, isDay, isTime, localDay, rangeText } from "../src/days";

const TODAY = "2027-05-05";
const trip = (x: Partial<Trip> = {}): Trip => ({ v: 1, id: "a", name: "Tuscany", from: "2027-05-14", to: "2027-05-21", ...x });

describe("days", () => {
  it("counts by the calendar, over month ends, leap days and clock changes", () => {
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(daysBetween("2027-03-27", "2027-03-29")).toBe(2); // Europe changes its clocks between them
    expect(daysBetween("2027-12-31", "2028-01-01")).toBe(1);
    expect(addYears("2028-02-29", 1)).toBe("2029-02-28");
    expect(localDay(new Date(2027, 4, 5, 23, 59).getTime())).toBe("2027-05-05");
    expect(isDay("2027-02-29")).toBe(false);
    expect(isTime("24:00")).toBe(false);
  });
  it("says dates the way people do", () => {
    expect(dayTitle("2027-05-14")).toBe("Fri 14 May");
    expect(dayTitle("1970-01-01")).toBe("Thu 1 Jan");
    expect(rangeText("2027-05-14", "2027-05-21", TODAY)).toBe("14 to 21 May");
    expect(rangeText("2027-05-28", "2027-06-03", TODAY)).toBe("28 May to 3 June");
    expect(rangeText("2027-12-30", "2028-01-02", TODAY)).toBe("30 December 2027 to 2 January 2028");
    expect(rangeText("2025-05-14", "2025-05-14", TODAY)).toBe("14 May 2025");
    expect(dateText("2027-05-14", TODAY)).toBe("14 May");
    expect([0, 1, 9, 30, 120, 800].map((n) => aheadText(addDays(TODAY, n), TODAY))).toEqual(["today", "tomorrow", "in 9 days", "in 4 weeks", "in 3 months", "in 2 years"]);
    expect([1, 5, 20, 90, 800].map((n) => agoText(addDays(TODAY, -n), TODAY))).toEqual(["yesterday", "5 days ago", "2 weeks ago", "3 months ago", "2 years ago"]);
  });
  it("counts months by the calendar, over the new year too", () => {
    expect(["2027-03-31", "2027-04-30", "2027-05-31", "2027-12-31", "2028-11-30", "2028-12-31"].map((d) => aheadText(d, "2026-12-31"))).toEqual(["in 3 months", "in 4 months", "in 5 months", "in 12 months", "in 23 months", "in 2 years"]);
    expect(["2026-07-31", "2025-12-31", "2025-01-20", "2024-12-31"].map((d) => agoText(d, "2026-12-31"))).toEqual(["5 months ago", "12 months ago", "23 months ago", "2 years ago"]);
  });
});

describe("a trip", () => {
  it("says where it stands", () => {
    const when = (t: Trip, today: string) => { const r = rowOf(t, today); return [r.status, r.when]; };
    expect(when(trip(), TODAY)).toEqual(["ahead", "In 9 days"]);
    expect(when(trip(), "2027-05-13")).toEqual(["ahead", "Tomorrow"]);
    expect(when(trip(), "2027-05-14")).toEqual(["now", "Day 1 of 8"]);
    expect(when(trip(), "2027-05-21")).toEqual(["now", "Day 8 of 8"]);
    expect(when(trip(), "2027-05-22")).toEqual(["past", "Ended yesterday"]);
    expect(when(trip({ to: "2027-05-14" }), "2027-05-14")).toEqual(["now", "Today"]);
    expect(when(trip({ from: undefined, to: undefined, when: "Some time in May" }), TODAY)).toEqual(["open", "Some time in May"]);
    expect(when(trip({ from: undefined, to: undefined }), TODAY)).toEqual(["open", "No dates yet"]);
  });
  it("is listed with the one that is on first, then by date, without dates, past ones the latest first", () => {
    const rows = [trip({ id: "past", from: "2027-01-01", to: "2027-01-02" }), trip({ id: "older", from: "2026-01-01", to: "2026-01-02" }), trip({ id: "open", from: undefined, to: undefined }), trip({ id: "next" }), trip({ id: "later", from: "2027-08-01", to: "2027-08-02" }), trip({ id: "on", from: "2027-05-01", to: "2027-05-09" })];
    expect(rows.map((t) => rowOf(t, TODAY)).sort(compareTrips).map((r) => r.id)).toEqual(["on", "next", "later", "open", "past", "older"]);
  });
  it("takes dates that make sense, and says what to do about others", () => {
    const base = trip();
    expect(withTrip(base, { from: "2027-06-01", to: "" })).toMatchObject({ from: "2027-06-01", to: "2027-06-01" });
    expect(withTrip(base, { to: "2027-05-16" })).toMatchObject({ from: "2027-05-14", to: "2027-05-16" });
    const open = withTrip(base, { from: "", to: "", when: "Some time in May" });
    expect(open).toMatchObject({ when: "Some time in May" });
    expect(open.from).toBeUndefined();
    expect(withTrip(open, { from: "2027-05-14" }).when).toBeUndefined();
    expect(() => withTrip(base, { from: "2027-06-01" })).toThrow("last day is before the first");
    expect(() => withTrip(open, { to: "2027-06-01" })).toThrow("Give the first day");
    expect(() => withTrip(base, { from: "2027-02-29" })).toThrow("must be a date, like 2027-05-14");
    expect(() => withTrip(base, { from: "2027-01-01", to: "2028-02-01" })).toThrow("at most 366 days");
    expect(() => withTrip(base, { name: "  " })).toThrow("Give the trip a name");
    expect(() => withTrip(base, { name: "x".repeat(81) })).toThrow("at most 80");
    expect(() => withTrip(base, { places: 4 })).toThrow("must be text");
  });
  it("is found by id, by name, or as the next one", () => {
    const rows = [trip({ id: "a" }), trip({ id: "b", from: "2026-05-14", to: "2026-05-21" }), trip({ id: "c", name: "Weekend in Lisbon", from: "2027-09-01", to: "2027-09-03" })].map((t) => rowOf(t, TODAY));
    expect(findTrip(rows, undefined).id).toBe("a");
    expect(findTrip(rows, "b").id).toBe("b");
    expect(findTrip(rows, "lisbon").id).toBe("c");
    expect(() => findTrip(rows, "Tuscany")).toThrow("Several fit “Tuscany”: “Tuscany” (14 to 21 May), “Tuscany” (14 to 21 May 2026). Say which one.");
    expect(() => findTrip(rows, "Rome")).toThrow("There is no trip called “Rome”.");
    expect(() => findTrip([], "")).toThrow("There are no trips yet");
    expect(() => findTrip(rows.slice(1, 2), "")).toThrow("No trip is coming up");
  });
});

describe("what is typed on one line", () => {
  it("reads the time in front of a plan item, however it is written", () => {
    const read = (s: string) => { const { time, text } = parsePlanLine(s); return [time, text]; };
    expect(read("09:30 train to Pisa")).toEqual(["09:30", "Train to Pisa"]);
    expect(read("9.30 train")).toEqual(["09:30", "Train"]);
    expect(read("9am breakfast")).toEqual(["09:00", "Breakfast"]);
    expect(read("12:15 am bus")).toEqual(["00:15", "Bus"]);
    expect(read("7:05 p.m. opera")).toEqual(["19:05", "Opera"]);
    expect(read("18h30 dîner")).toEqual(["18:30", "Dîner"]);
    expect(read("10:00 - 12:30 Uffizi")).toEqual(["10:00", "Uffizi, until 12:30"]);
    expect(read("08:00: iPad to the repair shop")).toEqual(["08:00", "iPad to the repair shop"]);
  });
  it("finds the one time among the words", () => {
    const read = (s: string) => { const { time, text } = parsePlanLine(s); return [time, text]; };
    expect(read("lunch 13:00 at Mario")).toEqual(["13:00", "Lunch at Mario"]);
    expect(read("train to Pisa at 9:30")).toEqual(["09:30", "Train to Pisa"]);
    expect(read("dinner with Ana, 8pm")).toEqual(["20:00", "Dinner with Ana"]);
    expect(read("Uffizi from 9:00 to 11:00, tickets are booked")).toEqual(["09:00", "Uffizi, tickets are booked, until 11:00"]);
    // One "pm" at the end is meant for both times, unless the start would then come after the end.
    expect([read("1:00-3pm lunch"), read("Lunch 1:00 to 3:00 pm"), read("11:30-1pm brunch"), read("9:00 to 5pm conference"), read("12:00-1am party")])
      .toEqual([["13:00", "Lunch, until 15:00"], ["13:00", "Lunch, until 15:00"], ["11:30", "Brunch, until 13:00"], ["09:00", "Conference, until 17:00"], ["00:00", "Party, until 01:00"]]);
    // "9 - 11 am" is from 9 to 11, however it is spaced. A number that names a place is no time.
    expect(["9 - 11 am Uffizi", "9-11am Uffizi", "9 to 11.30 am Uffizi", "Uffizi 9 - 11 am", "tea, 5-6pm", "11 - 1 pm museum", "13 - 2 pm lunch", "Room 9 - 11 am tour"].map(read))
      .toEqual([["09:00", "Uffizi, until 11:00"], ["09:00", "Uffizi, until 11:00"], ["09:00", "Uffizi, until 11:30"], ["09:00", "Uffizi, until 11:00"], ["17:00", "Tea, until 18:00"], ["11:00", "Museum, until 13:00"], ["13:00", "Lunch, until 14:00"], ["11:00", "Room 9 tour"]]);
    for (const s of ["Check out by 11:00", "Bus 9:10 or 9:40", "Boat trip 2:30 hours", "Ticket 9.50 euro", "Hike 5h", "Museum free until 18:00", "Gate 4 closes before 7 am", "Ratio 1:2", "Room 25:00"]) expect(parsePlanLine(s)).toEqual({ text: s });
  });
  it("leaves other numbers alone", () => {
    for (const s of ["12 oranges", "9 apples", "2 pm", "25:00 nothing", "1.5 hours by boat", "12.05.2027 call home", "3 museums", "09:30"]) expect(parsePlanLine(s)).toEqual({ text: s });
    expect(leadingTime("13pm")).toBeNull();
    expect(() => parseTime("soon", "The time")).toThrow("must be a time, like 09:30");
    expect(parseTime("9:05 pm", "The time")).toBe("21:05");
  });
  it("reads how many of a thing to pack", () => {
    const read = (s: string) => { const { name, amount } = parsePackLine(s); return [name, amount]; };
    expect(read("3 socks")).toEqual(["Socks", 3]);
    expect(read("3x socks")).toEqual(["Socks", 3]);
    expect(read("socks x3")).toEqual(["Socks", 3]);
    expect(read("socks × 3")).toEqual(["Socks", 3]);
    expect(read("Socks (3)")).toEqual(["Socks", 3]);
    expect(read("3-in-1 charger")).toEqual(["3-in-1 charger", 1]);
    expect(read("Box 12")).toEqual(["Box 12", 1]);
    expect(read("socks 3x")).toEqual(["Socks", 3]);
    expect(read("0 socks")).toEqual(["0 socks", 1]);
    for (const s of ["50 ml shampoo", "1 l water", "2 kg rice", "64 GB card", "3 m cable"]) expect(read(s)).toEqual([s, 1]);
    expect(read("2 lamps")).toEqual(["Lamps", 2]);
  });
});

describe("a booking", () => {
  const blank: Booking = { id: "b", type: "other", title: "" };
  it("keeps the times as given and needs a title and a start", () => {
    expect(withBooking(blank, { type: "flight", title: " Flight  home ", from: "2027-05-21", fromTime: "23:10", to: "2027-05-22", toTime: "6:05am" })).toEqual({ id: "b", type: "flight", title: "Flight home", from: "2027-05-21", fromTime: "23:10", to: "2027-05-22", toTime: "06:05" });
    // Going west: it lands before it left, by the clocks of both places.
    expect(withBooking(blank, { title: "West", from: "2027-05-21", fromTime: "10:00", to: "2027-05-21", toTime: "09:40" })).toMatchObject({ toTime: "09:40" });
    expect(withBooking(blank, { title: "Same day", from: "2027-05-21", to: "2027-05-21" }).to).toBeUndefined();
    expect(() => withBooking(blank, {})).toThrow("Give the booking a title");
    expect(() => withBooking(blank, { title: "X", toTime: "10:00" })).toThrow("Give the start day too");
    expect(() => withBooking(blank, { title: "X", from: "2027-05-21", to: "2027-05-20" })).toThrow("ends before it starts");
    expect(() => withBooking(blank, { title: "X", type: "boat" })).toThrow("a flight, train, bus");
  });
});

describe("changing what is in a trip", () => {
  const c: Contents = { ...emptyContents(), plan: [{ id: "1", text: "A", day: "2027-05-14" }, { id: "2", text: "B" }], bookings: [{ id: "3", type: "stay", title: "Hotel", code: "X1" }], packing: [{ id: "4", name: "Socks", group: "Clothes", amount: 3, packed: true }, { id: "5", name: "Hat", group: "Clothes", amount: 1, packed: false }] };
  it("takes things out and puts them back where they were", () => {
    const { contents, names } = takeOut(c, ["1", "4"], "k", TODAY);
    expect(names).toEqual(["A", "Socks"]);
    expect(contents.plan.map((p) => p.id)).toEqual(["2"]);
    expect({ ...putBack(contents, "k") }).toEqual(c);
    expect(() => putBack(c, "k")).toThrow("no longer be brought back");
    expect(() => takeOut(c, ["nope"], "k", TODAY)).toThrow("not in this trip any more");
  });
  it("brings a changed thing back as it was, and forgets old changes", () => {
    const kept = setAside(c, ["3"], "k", TODAY);
    expect(putBack({ ...kept, bookings: [{ id: "3", type: "stay", title: "Other hotel" }] }, "k").bookings).toEqual(c.bookings);
    expect(setAside(kept, ["1"], "k2", "2027-05-13").removed.map((r) => r.key)).toEqual(["k2"]);
    let many = c;
    for (let i = 0; i < 30; i++) many = setAside(many, ["1"], `k${i}`, TODAY);
    expect(many.removed).toHaveLength(20);
  });
  it("duplicates the plan day for day and the packing list unticked, without bookings", () => {
    let n = 0;
    const id = () => `n${n++}`;
    const next = duplicate(trip({ places: "Pisa" }), c, "new", "Again", "2028-05-12", id);
    expect(next.trip).toEqual({ v: 1, id: "new", name: "Again", places: "Pisa", from: "2028-05-12", to: "2028-05-19" });
    expect(next.contents.plan.map((p) => p.day)).toEqual(["2028-05-12", undefined]);
    expect(next.contents.bookings).toEqual([]);
    expect(next.contents.packing.every((p) => !p.packed)).toBe(true);
    const open = duplicate(trip(), c, "new", "Again", "", id);
    expect(open.trip.from).toBeUndefined();
    expect(open.contents.plan).toHaveLength(2);
    expect(open.contents.plan.every((p) => !p.day)).toBe(true);
  });
  it("checks plan items and things to pack", () => {
    expect(withPlan({ id: "1", text: "A", day: TODAY, time: "10:00" }, { day: "", time: "" })).toEqual({ id: "1", text: "A" });
    expect(() => withPlan({ id: "1", text: "A" }, { text: " " })).toThrow("Say what it is");
    expect(() => withPack({ id: "1", name: "A", group: "", amount: 1, packed: false }, { amount: 100 })).toThrow("from 1 to 99");
    expect(withPack({ id: "1", name: "A", group: "Clothes", amount: 1, packed: false }, { group: " " }).group).toBe("Other");
  });
});

describe("what is stored", () => {
  it("leaves out what is not a trip or not whole", () => {
    expect(readTrip(null)).toBeNull();
    expect(readTrip({ id: "a" })).toBeNull();
    expect(readTrip({ id: "a", name: "A", from: "2027-05-20", to: "2027-05-10", places: 3 })).toEqual({ v: 1, id: "a", name: "A" });
    expect(readContents("junk")).toEqual(emptyContents());
    expect(readContents({ plan: [{ id: "1", text: "A", day: "never", time: "9" }, { id: "2" }, 7], bookings: [{ id: "3", title: "B", type: "boat", toTime: "10:00" }], packing: [{ id: "4", name: "C", amount: -2, packed: "yes" }], removed: [{}, null] }))
      .toEqual({ v: 1, plan: [{ id: "1", text: "A" }], bookings: [{ id: "3", title: "B", type: "other" }], packing: [{ id: "4", name: "C", group: "Other", amount: 1, packed: false }], bring: [], dates: [], todo: [], removed: [] });
  });
});

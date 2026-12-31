// A booking on a web page, as the Browser sends it: what is read from it, which trip it goes to, and whether it is there already.
import { describe, expect, it } from "vitest";
import type { TripRow } from "../src/core";
import { newTrip, readForTrips, readFromPage, thereAlready, tripFor, type Find } from "../src/fromPage";
import { readBookings } from "../src/paste";

const URL = "https://air.example.com/trip";
const read = (bookings: unknown[], more = {}) => { const p = readFromPage({ title: "Your trip", url: URL, bookings, ...more }); if (!p) throw new Error("nothing"); return p; };
const one = (b: object, more = {}): Find => read([b], more).finds[0] as Find;
const OUT = { type: "flight", title: "Flight AI 121, Chennai to Frankfurt", start: "2027-05-14T22:40+05:30", end: "2027-05-15T04:15+02:00", code: "HX7K2P" };
const ON = { type: "flight", title: "Flight LH 306, Frankfurt to Pisa", start: "2027-05-15T07:05+02:00", end: "2027-05-15T08:35+02:00", code: "HX7K2P" };
const BACK = { type: "flight", title: "Flight LH 309, Pisa to Chennai", start: "2027-05-21T10:00+02:00", end: "2027-05-22T01:10+05:30", code: "HX7K2P" };

describe("the page's own data", () => {
  it("keeps the local time of each place on an overnight flight, and says that the clocks differ", () => {
    expect(one(OUT)).toEqual({ type: "flight", title: OUT.title, from: "2027-05-14", fromTime: "22:40", to: "2027-05-15", toTime: "04:15", code: "HX7K2P", notes: ["The two places are on different clocks: UTC+5:30 where it starts, UTC+2 where it ends. Each time is the local one."] });
    expect(one(ON).notes).toEqual([]);
  });
  it("keeps the landing of a flight on the day before it left, and says why", () => {
    const f = one({ type: "flight", title: "Flight HA 460, Tokyo to Honolulu", start: "2027-05-14T00:30+09:00", end: "2027-05-13T12:40-10:00" });
    expect(f).toMatchObject({ from: "2027-05-14", fromTime: "00:30", to: "2027-05-13", toTime: "12:40" });
    expect(f.note).toBeUndefined();
    expect(f.notes[0]).toContain("a day before it leaves");
  });
  it("puts any other end before the start in the note", () => {
    const f = one({ type: "train", title: "Train to Florence", start: "2027-05-14T00:30+02:00", end: "2027-05-13T12:40+02:00" });
    expect(f).toMatchObject({ from: "2027-05-14", fromTime: "00:30", note: "Arrives Thu 13 May, 12:40, by the clock there" });
    expect(f.to).toBeUndefined(); expect(f.toTime).toBeUndefined();
  });
  it("does not take world time for the time of the place", () => {
    const f = one({ ...OUT, start: "2027-05-14T17:10Z", end: "2027-05-15T02:15Z" });
    expect([f.from, f.fromTime, f.toTime]).toEqual(["2027-05-14", undefined, undefined]);
    expect(f.notes).toEqual(["The page gives 17:10 and 02:15 in world time (UTC), not in the time of the place. Fill in the local time from your ticket."]);
  });
  it("says when a time stands only behind the page, when it is cancelled, and when no day is given", () => {
    expect(one({ ...ON, unseen: true }).notes[0]).toContain("The page does not show 07:05 anywhere");
    expect(one({ ...ON, off: "cancelled" }).off).toBe(true);
    expect(one({ type: "stay", title: "Hotel Giotto" })).toEqual({ type: "stay", title: "Hotel Giotto", notes: ["The page gives no day for it."] });
  });
  it("takes what the data leaves open from the lines of the page", () => {
    expect(one({ type: "stay", title: "Hotel Giotto" }, { lines: ["Hotel Giotto", "Check-in: 14 May 2027, 15:00", "Check-out: 17 May 2027, 11:00", "Booking reference: HX7K2P"] }))
      .toEqual({ type: "stay", title: "Hotel Giotto", from: "2027-05-14", fromTime: "15:00", to: "2027-05-17", toTime: "11:00", code: "HX7K2P", notes: [] });
    const { code: _a, ...out } = OUT, { code: _b, ...on } = ON;
    expect(read([out, on], { lines: ["Booking reference: HX7K2P"] }).finds.map((f) => f.code)).toEqual(["HX7K2P", "HX7K2P"]);
    expect(read([out], { lines: ["Booking reference: HX7K2P", "Booking reference: AB12CD"] }).finds[0]?.code).toBeUndefined();
  });
  it("trusts nothing else in what was sent", () => {
    expect(readFromPage(null)).toBeNull(); expect(readFromPage("x")).toBeNull();
    expect(readFromPage({ bookings: "x", lines: 5, url: "javascript:alert(1)" })).toEqual({ title: "", finds: [] });
    expect(read([null, { type: "rocket", title: "x" }, { type: "flight" }, { ...ON, start: "2027-02-30T10:00", end: "x", evil: 1 }]).finds).toEqual([{ type: "flight", title: ON.title, code: "HX7K2P", notes: ["The page gives no day for it."] }]);
    expect(one({ ...ON, title: `a\u202eb\n${"x".repeat(900)}` }).title).toHaveLength(160);
    expect(read([ON], { cut: true }).url).toBeUndefined();
    expect(read([ON], { url: "http://192.168.1.4/x" }).url).toBeUndefined();
  });
});

describe("the lines of a page", () => {
  const TWO = `Your booking is confirmed
Booking reference: HX7K2P
Fri 14 May 2027
Flight AI 121 from Chennai to Frankfurt
Departs 22:40
Arrives 04:15 on 15 May 2027
Sat 15 May 2027
Flight LH 306 from Frankfurt to Pisa
Departs 07:05
Arrives 08:35`;
  it("tell several legs apart, one of them overnight, with the one code for both", () => {
    expect(readBookings(TWO).map((b) => [b.title, b.from, b.fromTime, b.to, b.toTime, b.code])).toEqual([
      ["Flight AI 121, Chennai to Frankfurt", "2027-05-14", "22:40", "2027-05-15", "04:15", "HX7K2P"], ["Flight LH 306, Frankfurt to Pisa", "2027-05-15", "07:05", undefined, "08:35", "HX7K2P"],
    ]);
    expect(readFromPage({ title: "", url: URL, bookings: [], lines: TWO.split("\n") })?.finds).toHaveLength(2);
  });
  it("leave a day empty that can be read two ways, unless a trip settles it", () => {
    const lines = ["Hotel Giotto booking confirmed", "Hotel: Giotto", "Check-in 05/06/2027 15:00", "Check-out 07/06/2027"];
    const loose = readFromPage({ bookings: [], lines })?.finds[0], near = readFromPage({ bookings: [], lines }, { from: "2027-06-04", to: "2027-06-08" })?.finds[0];
    expect(loose?.from).toBeUndefined();
    expect(loose?.notes[0]).toContain("can be 5 Jun or 6 May");
    expect(near).toMatchObject({ from: "2027-06-05", to: "2027-06-07" });
  });
  it("stay one booking where there is one", () => {
    expect(readBookings("Hotel Giotto\nCheck-in 14 May 2027\nCheck-out 17 May 2027")).toHaveLength(1);
    expect(readBookings("Flight AI 121, 14 May 2027\nDeparts 10:15 Arrives 12:40")).toHaveLength(1);
    expect(readBookings("nothing")).toEqual([{ notes: [] }]);
  });
});

const trip = (id: string, name: string, from?: string, to?: string, more: Partial<TripRow> = {}): TripRow => ({ id, name, status: from ? "ahead" : "open", when: "", ...(from ? { from, to: to ?? from } : {}), ...more });
describe("the trip it goes to", () => {
  const finds = read([OUT, ON]).finds;
  it("is the one on those days, and of two the one that names the place", () => {
    expect(tripFor(finds, [trip("a", "Lisbon", "2027-08-01", "2027-08-04"), trip("b", "Tuscany", "2027-05-14", "2027-05-21")])?.id).toBe("b");
    expect(tripFor(finds, [trip("a", "Work", "2027-05-10", "2027-05-20"), trip("b", "Italy", "2027-05-14", "2027-05-21", { places: "Florence, Pisa" })])?.id).toBe("b");
    // It leaves the evening before the trip begins.
    expect(tripFor(read([OUT]).finds, [trip("b", "Tuscany", "2027-05-15", "2027-05-21")])?.id).toBe("b");
  });
  it("is one without days yet that goes there, and else a new one", () => {
    expect(tripFor(finds, [trip("a", "Lisbon", "2027-08-01"), trip("b", "Pisa some day")])?.id).toBe("b");
    expect(tripFor(finds, [trip("a", "Lisbon", "2027-08-01")])).toBeUndefined();
  });
  it("is the next one while no day is sure", () => {
    const loose: Find[] = [{ title: "Hotel Giotto", notes: [] }];
    expect(tripFor(loose, [trip("a", "Lisbon", "2027-08-01"), trip("b", "Old", "2026-01-01", "2026-01-02", { status: "past" })])?.id).toBe("a");
  });
  it("settles a day that can be read two ways, and is new when no trip has either", () => {
    const data = { bookings: [], lines: ["Your booking at Hotel Giotto is confirmed", "Check-in 05/06/2027 15:00", "Check-out 07/06/2027"] }, lisbon = trip("a", "Lisbon", "2027-08-01"), june = trip("b", "Tuscany", "2027-06-04", "2027-06-08");
    expect(readForTrips(data, [lisbon, june])).toMatchObject({ trip: { id: "b" }, page: { finds: [{ from: "2027-06-05", to: "2027-06-07" }] } });
    expect(readForTrips(data, [lisbon])?.trip).toBeUndefined();
    expect(readForTrips({ bookings: [{ type: "stay", title: "Hotel Giotto" }] }, [lisbon])?.trip?.id).toBe("a");
    expect(readForTrips({ bookings: [], lines: ["Hotel Giotto booking", "Check-in 5 June", "Check-out 7 June"] }, [lisbon, june])).toMatchObject({ trip: { id: "b" }, page: { finds: [{ from: "2027-06-05" }] } });
    expect(readForTrips(null, [])).toBeNull();
  });
  it("is new with the name of the place where the journey stays longest, and its days", () => {
    expect(newTrip(read([OUT, ON, BACK]).finds)).toEqual({ name: "Pisa", from: "2027-05-14", to: "2027-05-22" });
    // Back over the airport of the change, with the last leg left out.
    expect(newTrip(read([OUT, ON, { ...BACK, title: "Flight LH 309, Pisa to Frankfurt", end: "2027-05-21T11:30+02:00" }]).finds).name).toBe("Pisa");
    expect(newTrip([{ type: "stay", title: "Hotel Giotto", from: "2027-05-14", to: "2027-05-17", notes: [] }])).toEqual({ name: "Trip in May 2027", from: "2027-05-14", to: "2027-05-17" });
    expect(newTrip([{ notes: [] }])).toEqual({ name: "New trip" });
  });
});

describe("whether it is there already", () => {
  const [out, on] = read([OUT, ON]).finds as [Find, Find], kept = { id: "1", type: "flight" as const, title: "Flight AI 121, Chennai to Frankfurt", from: "2027-05-14", fromTime: "22:40", to: "2027-05-15", toTime: "04:15", code: "HX7K2P" };
  it("finds the same one, also under a title of the person's own", () => {
    expect(thereAlready(out, [kept])).toMatchObject({ how: "same" });
    expect(thereAlready(out, [{ ...kept, title: "To Frankfurt", code: undefined }])).toMatchObject({ how: "same" });
    expect(thereAlready(out, [{ ...kept, title: "ai121 Chennai", fromTime: undefined, code: undefined } as never])).toBeNull();
    expect(thereAlready(out, [{ ...kept, title: "Flight AI 121", fromTime: undefined, toTime: undefined, code: undefined }])).toMatchObject({ how: "same" });
  });
  it("does not take one leg for another that has the same code", () => {
    expect(thereAlready(on, [kept])).toBeNull();
    expect(thereAlready(on, [{ ...kept, title: "To Frankfurt" }])).toBeNull();
  });
  it("tells one whose time moved, and not the same flight another week", () => {
    expect(thereAlready(out, [{ ...kept, fromTime: "21:10" }])).toMatchObject({ how: "moved", booking: { id: "1" } });
    expect(thereAlready(out, [{ ...kept, from: "2027-06-14", to: "2027-06-15", code: undefined }])).toBeNull();
    expect(thereAlready(out, [{ ...kept, from: "2027-05-13", to: "2027-05-14" }])).toMatchObject({ how: "moved" });
  });
  it("leaves what nobody booked yet alone, and a hotel people go back to", () => {
    expect(thereAlready(out, [{ ...kept, open: true }])).toBeNull();
    const stay: Find = { type: "stay", title: "Hotel Giotto", from: "2027-05-14", to: "2027-05-17", code: "A1234", notes: [] };
    expect(thereAlready(stay, [{ id: "2", type: "stay", title: "Hotel Giotto", from: "2026-05-14", to: "2026-05-17" }])).toBeNull();
    expect(thereAlready(stay, [{ id: "2", type: "stay", title: "hotel giotto", from: "2027-05-14", to: "2027-05-16" }])).toMatchObject({ how: "moved" });
    expect(thereAlready(stay, [{ id: "2", type: "stay", title: "Our hotel", from: "2027-05-14", code: "a-1234" }])).toMatchObject({ how: "same" });
  });
});

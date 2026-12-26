// Where the person sleeps, what is on now, and what overlaps.
import { describe, expect, it } from "vitest";
import type { Booking } from "../src/core";
import { nightOf, nightsOf, stillBare } from "../src/nights";
import type { Entry } from "../src/plan";
import { clashesOf, endsOf, inText, isBehind, lineOf, momentOf } from "../src/today";

const trip = { from: "2027-05-14", to: "2027-05-21" };
const stay = (id: string, from: string, to?: string, more: Partial<Booking> = {}): Booking => ({ id, type: "stay", title: `Hotel ${id}`, from, ...(to ? { to } : {}), ...more });
const short = (all: ReturnType<typeof nightsOf>) => all.map((n) => `${n.kind} ${n.from.slice(8)}-${n.to.slice(8)} ${n.nights}${n.title ? ` ${n.title}` : ""}`);

describe("the nights of a trip", () => {
  it("joins the nights of one stay and says which have no place", () => {
    expect(short(nightsOf(trip, [stay("B", "2027-05-18", "2027-05-20"), stay("A", "2027-05-14", "2027-05-17")]))).toEqual(["stay 14-17 3 Hotel A", "none 17-18 1", "stay 18-20 2 Hotel B", "none 20-21 1"]);
  });
  it("says nothing while no stay is booked, or for a trip of a day", () => {
    expect(nightsOf(trip, [{ id: "f", type: "flight", title: "Flight", from: "2027-05-14" }])).toEqual([]);
    expect(nightsOf({ from: "2027-05-14", to: "2027-05-14" }, [stay("A", "2027-05-14", "2027-05-15")])).toEqual([]);
    expect(nightsOf({}, [stay("A", "2027-05-14", "2027-05-15")])).toEqual([]);
  });
  it("counts a night on a train, and a bed before it", () => {
    const train: Booking = { id: "t", type: "train", title: "Night train", from: "2027-05-17", to: "2027-05-18" };
    expect(short(nightsOf(trip, [stay("A", "2027-05-14", "2027-05-17"), train, stay("B", "2027-05-18", "2027-05-21")]))).toEqual(["stay 14-17 3 Hotel A", "way 17-18 1 Night train", "stay 18-21 3 Hotel B"]);
  });
  it("leaves the nights after a stay open when its last day is not known", () => {
    expect(short(nightsOf(trip, [stay("A", "2027-05-14"), stay("B", "2027-05-19", "2027-05-20")]))).toEqual(["stay 14-15 1 Hotel A", "stay 19-20 1 Hotel B", "none 20-21 1"]);
  });
  it("leaves out a bed that is only for others, and what is over", () => {
    const me = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" }, all = nightsOf(trip, [stay("A", "2027-05-14", "2027-05-17", { for: [me] }), stay("B", "2027-05-17", "2027-05-21", { for: [ben] })], "u1");
    expect(short(all)).toEqual(["stay 14-17 3 Hotel A", "none 17-21 4"]);
    expect(short(stillBare(all, "2027-05-19"))).toEqual(["none 19-21 2"]);
    expect(nightOf(all, "2027-05-16")?.title).toBe("Hotel A"); expect(nightOf(all, "2027-05-21")).toBeUndefined();
  });
});

const item = (text: string, time?: string, more: Partial<Entry> = {}): Entry => ({ kind: "item", id: text, text, ...(time ? { time } : {}), ...more });
const booked = (text: string, time: string, type: Entry["type"] = "ticket"): Entry => ({ kind: "booking", id: text, text, time, type });
const ends = endsOf([{ id: "Boat trip", from: "2027-05-14", fromTime: "10:00", toTime: "12:00" }, { id: "Flight west", from: "2027-05-14", fromTime: "10:00", toTime: "09:00" }]);

describe("today by the clock", () => {
  const day = [item("Breakfast", "08:00"), booked("Boat trip", "10:00"), item("Lunch", "13:00"), item("Buy stamps")];
  it("says what is on, what is next and what has no time", () => {
    const m = momentOf(day, "10:30", ends);
    expect([m.now?.text, m.until, m.next?.text, m.inMinutes, m.anytime.map((e) => e.text), m.over]).toEqual(["Boat trip", "12:00", "Lunch", 150, ["Buy stamps"], true]);
    const late = momentOf(day, "20:00", ends);
    expect([late.now, late.next, late.over]).toEqual([undefined, undefined, true]);
    expect([inText(150), inText(60), inText(1)]).toEqual(["in 2 hours 30 minutes", "in 1 hour", "in 1 minute"]);
  });
  it("leaves out what the person sits out and what is only for others", () => {
    expect(momentOf([item("Museum", "11:00", { iSitOut: true }), { ...booked("Taxi", "11:30", "car"), forOthers: ["Ben"] }, item("Walk", "12:00")], "10:00", ends).next?.text).toBe("Walk");
  });
  it("knows what is behind, by its end or by the next thing", () => {
    expect(day.map((e) => isBehind(e, day, "11:00", ends))).toEqual([true, false, false, false]);
    expect(isBehind(item("Dinner", "19:00"), [item("Dinner", "19:00")], "19:30", ends)).toBe(false);
    expect(lineOf(day, "10:30")).toEqual({ now: 50, marks: [{ at: 0, past: true }, { at: 40, past: true }, { at: 100, past: false }] });
    expect(lineOf([item("One", "10:00")], "12:00")).toBeNull();
  });
  it("finds what cannot both be done, and lets lunch be inside a whole day", () => {
    const names = (all: Entry[]) => [...clashesOf(all, ends)].map(([e, n]) => `${e.text}: ${n.join()}`);
    expect(names([booked("Boat trip", "10:00"), item("Uffizi", "11:30")])).toEqual(["Boat trip: Uffizi", "Uffizi: Boat trip"]);
    expect(names([item("Florence, until 18:00", "09:00"), item("Lunch", "13:00")])).toEqual([]);
    expect(names([item("Museum, until 12:00", "09:00"), item("Tour, until 13:00", "11:00")])).toHaveLength(2);
    expect(names([booked("Boat trip", "10:00"), booked("Hotel Giotto", "11:00", "stay"), item("Coffee", "12:00")])).toEqual([]);
    expect(names([booked("Flight west", "10:00", "flight"), item("Nap", "10:30")])).toEqual([]);
  });
});

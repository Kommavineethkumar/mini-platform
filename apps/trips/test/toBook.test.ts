import { describe, expect, it } from "vitest";
import { duplicate, emptyContents, type Booking, type Trip } from "../src/core";
import { didWords } from "../src/did";
import { whatOf } from "../src/plan";
import { changesFrom, fromRoom, leftWith, rowsFor, toOwn, toShare, type Whole } from "../src/team";
import { leftToBook, toBookText, withTaker } from "../src/toBook";

const ASHA = { id: "u1", name: "Asha" }, BEN = { id: "u2", name: "Ben" }, TEAM = { scope: "w:1", project: "", place: "Mini HQ", by: ASHA, self: ASHA };
const hotel: Booking = { id: "book000001", type: "stay", title: "Hotel in Pisa", from: "2027-05-15", note: "Near the station", open: true };
const trip: Trip = { v: 1, id: "trip000001", name: "Tuscany", from: "2027-05-14", to: "2027-05-21" };
const whole = (bookings: Booking[]): Whole => ({ trip, contents: { ...emptyContents(), bookings } });

describe("what is still to book", () => {
  it("is taken by one person, who can give it back, and by another only when they mean to", () => {
    const taken = withTaker(hotel, BEN, "u2");
    expect(taken).toEqual({ ...hotel, taker: BEN });
    expect(withTaker(taken, null, "u2")).toEqual(hotel);
    expect(withTaker(taken, BEN, "u1")).toEqual(taken);
    expect(() => withTaker(taken, ASHA, "u1")).toThrow("Ben will book it already.");
    expect(() => withTaker(taken, null, "u1")).toThrow("Ben will book it already.");
    expect(withTaker(taken, ASHA, "u1", true).taker).toEqual(ASHA);
    const { open: _open, ...booked } = hotel;
    expect(() => withTaker(booked, ASHA, "u1")).toThrow("“Hotel in Pisa” is booked already.");
  });
  it("is on a person's mind when they took it, also for others, or when nobody did and it is for them", () => {
    const all: Booking[] = [hotel, { ...hotel, id: "a", taker: ASHA }, { ...hotel, id: "b", taker: BEN }, { ...hotel, id: "c", for: [BEN] }, { ...hotel, id: "e", for: [BEN], taker: ASHA }, { id: "d", type: "stay", title: "Booked" }];
    expect(leftToBook(all, "u1").map((b) => b.id)).toEqual(["book000001", "a", "e"]);
    expect(leftToBook(all, "u2").map((b) => b.id)).toEqual(["book000001", "b", "c"]);
    expect(leftToBook([hotel, { id: "d", type: "stay", title: "Booked" }])).toEqual([hotel]);
    expect([toBookText(1), toBookText(2)]).toEqual(["1 thing to book", "2 things to book"]);
    expect(whatOf({ open: true, what: "Check in" })).toBe("Not booked yet");
  });
  it("comes along to a copy of the trip on its new day, with nobody on it", () => {
    let n = 0;
    const c = { ...emptyContents(), bookings: [{ ...hotel, taker: BEN, by: ASHA, for: [BEN], code: "OLD" }, { id: "d", type: "stay", title: "Booked" } satisfies Booking] };
    const { id: _id, ...rest } = hotel;
    expect(duplicate(trip, c, "new", "Again", "2028-05-12", () => `n${n++}`).contents.bookings).toEqual([{ ...rest, id: "n0", from: "2028-05-13" }]);
    expect(duplicate(trip, c, "new", "Again", "", () => "x").contents.bookings).toEqual([{ id: "x", type: "stay", title: "Hotel in Pisa", note: "Near the station", open: true }]);
  });
  it("says in the room who will do it, and is still to book on a trip of one's own again", () => {
    const shared = toShare(whole([hotel]), ASHA, false), rows = rowsFor({ ...shared, contents: { ...shared.contents, bookings: [{ ...hotel, by: ASHA, taker: BEN }] } });
    const back = fromRoom("trip000001", rows, TEAM, emptyContents());
    expect(back?.contents.bookings).toEqual([{ ...hotel, by: ASHA, taker: BEN }]);
    expect(back && toOwn(back).contents.bookings).toEqual([hotel]);
    // What an earlier Trips writes, and whatever else a teammate's Mini may.
    for (const booked of [["open"], ["open", 4], ["open", { name: "x" }]]) expect(fromRoom("trip000001", [rows[0] ?? { id: "", value: 0 }, { id: "b.book000001", value: { type: "stay", title: "Hotel", booked } }], TEAM, emptyContents())?.contents.bookings).toEqual([{ id: "book000001", type: "stay", title: "Hotel", open: true }]);
  });
  it("goes with whoever took it when the trip is not shared any more", () => {
    const was: Whole = { trip: { ...trip, team: { ...TEAM, self: BEN, going: [] } }, contents: { ...emptyContents(), bookings: [{ ...hotel, by: ASHA, taker: BEN }, { ...hotel, id: "book000002", by: BEN, taker: ASHA }] } };
    expect(leftWith(was, "trip000002")?.contents.bookings).toEqual([hotel]);
    // Once it is booked too, with the code that nobody else has. So does a code of one's own on what somebody else booked.
    const { open: _open, ...booked } = hotel, by = (x: Partial<Booking>): Booking => ({ ...booked, by: ASHA, ...x });
    const later: Whole = { ...was, contents: { ...emptyContents(), bookings: [by({ who: BEN }), by({ id: "book000002", code: "MINE1", mine: true, keeper: BEN }), by({ id: "book000003" })] } };
    expect(leftWith(later, "trip000002")?.contents.bookings).toEqual([booked, { ...booked, id: "book000002", code: "MINE1" }]);
  });
  it("is told to the team as what was done, one person at a time", () => {
    const { open: _open, ...booked } = hotel, taken = { ...hotel, taker: BEN };
    const did = (a: Booking[], b: Booking[]) => { const all = changesFrom(whole(a), whole(b)); return [didWords(all), all[0]?.claims ?? false]; };
    expect(did([], [hotel])).toEqual(["added something to book", false]);
    expect(did([hotel], [taken])).toEqual(["changed who books what", true]);
    expect(did([taken], [{ ...taken, title: "Hotel" }])).toEqual(["changed something to book", false]);
    expect(did([taken], [{ ...booked, who: BEN }])).toEqual(["booked something", true]);
    expect(did([hotel], [])).toEqual(["deleted something to book", false]);
    expect(did([booked], [{ ...booked, title: "Hotel" }])).toEqual(["changed a booking", false]);
  });
});

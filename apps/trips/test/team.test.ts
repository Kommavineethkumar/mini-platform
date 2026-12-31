// What a shared trip's rooms hold, and how carefully it is read: by itself, without a room.
import { describe, expect, it } from "vitest";
import { emptyContents, rowOf, type Contents, type Trip } from "../src/core";
import { changesFrom, fromRoom, goingRow, isOwn, leftWith, listedFrom, listProblem, readListed, reads, rowsFor, same, toOwn, toShare, tripProblem, votesRow, type Whole } from "../src/team";

const ASHA = { id: "u1", name: "Asha" }, BEN = { id: "u2", name: "Ben" }, ID = "trip000001", TEAM = { scope: "w:1", project: "", place: "Mini HQ", by: ASHA, self: ASHA };
const trip: Trip = { v: 1, id: ID, name: "Lisbon", from: "2026-09-12", to: "2026-09-15", places: "Hotel Alma" };
const contents: Contents = {
  ...emptyContents(),
  plan: [{ id: "plan000001", text: "Tram 28", day: "2026-09-13", time: "10:00" }],
  bookings: [{ id: "book000001", type: "flight", title: "TP 533", from: "2026-09-12", code: "HX7K2P", phone: "+351 1" }],
  packing: [{ id: "pack000001", name: "Socks", group: "Clothes", amount: 3, packed: true }],
};
const whole: Whole = { trip, contents };
const shared = (codes: boolean): Whole => { const s = toShare(whole, ASHA, codes), back = fromRoom(ID, [...rowsFor(s), goingRow(ASHA)], TEAM, s.contents); if (!back) throw new Error("No trip"); return back; };

describe("a shared trip", () => {
  it("goes into its room without the packing list, and without codes unless they are shared", () => {
    const say = (codes: boolean) => JSON.stringify(rowsFor(toShare(whole, ASHA, codes)));
    expect(say(false)).not.toMatch(/Socks|HX7K2P|351/);
    expect(say(true)).toMatch(/HX7K2P.*351/);
    expect(say(true)).not.toContain("Socks");
    // Whoever shares still has the code, and it is known as theirs alone.
    expect(shared(false).contents.bookings[0]).toMatchObject({ code: "HX7K2P", mine: true, keeper: ASHA });
    expect(shared(true).contents.bookings[0]).toMatchObject({ code: "HX7K2P", by: ASHA });
    expect(shared(true).contents.bookings[0]?.mine).toBeUndefined();
  });
  it("is the same trip when it comes back", () => {
    for (const codes of [true, false]) expect(same(toOwn(shared(codes)), whole)).toBe(true);
  });
  it("lets go of a code kept back once a teammate shares one", () => {
    const own = shared(false).contents, rows = rowsFor(toShare(whole, ASHA, false)).map((r) => (r.id.startsWith("b.") ? { ...r, value: { ...r.value, code: "NEW1" } } : r));
    const b = fromRoom(ID, rows, TEAM, own)?.contents.bookings[0];
    // The phone number nobody shared is still hers alone.
    expect(b).toMatchObject({ code: "NEW1", phone: "+351 1", mine: "phone" });
    const both = fromRoom(ID, rows.map((r) => (r.id.startsWith("b.") ? { ...r, value: { ...r.value, phone: "+351 2" } } : r)), TEAM, own)?.contents.bookings[0];
    expect(both).toMatchObject({ code: "NEW1", phone: "+351 2" });
    expect(both?.mine).toBeUndefined();
  });
  it("counts a tick and a kept code as the person's own, and everything else as the team's", () => {
    const was = shared(false), b = was.contents.bookings[0];
    if (!b) throw new Error("No booking");
    expect(isOwn(was, { ...was, contents: { ...was.contents, packing: [] } })).toBe(true);
    expect(isOwn(was, { ...was, contents: { ...was.contents, bookings: [{ ...b, code: "OTHER" }] } })).toBe(true);
    expect(changesFrom(was, { ...was, contents: { ...was.contents, bookings: [{ ...b, title: "TP 535" }] } }).map((c) => [c.id, JSON.stringify(c.value).includes("HX7K2P")])).toEqual([["b.book000001", false]]);
    expect(changesFrom(was, { ...was, contents: { ...was.contents, plan: [] } })).toMatchObject([{ id: "p.plan000001", value: null }]);
  });
  it("leaves a teammate with what they added and packed, as a trip of their own", () => {
    const was: Whole = { trip: { ...trip, note: "Secret", team: { ...TEAM, self: BEN, going: [] } }, contents: { ...contents, plan: [{ id: "plan000001", text: "Tram 28", by: ASHA }, { id: "plan000002", text: "Fado", by: BEN }], bookings: [] } };
    const left = leftWith(was, "trip000002");
    expect(left?.trip).toEqual({ v: 1, id: "trip000002", name: "Lisbon", from: "2026-09-12", to: "2026-09-15", places: "Hotel Alma" });
    expect(left?.contents.plan).toEqual([{ id: "plan000002", text: "Fado" }]);
    expect(left?.contents.packing).toEqual(contents.packing);
    expect(leftWith({ ...was, contents: { ...was.contents, plan: [], packing: [] } }, "trip000002")).toBeNull();
    // A flight that Asha booked for both: Ben has his boarding pass for it.
    const flight = { id: "book000001", type: "flight" as const, title: "TP 533", by: ASHA }, flown: Whole = { ...was, contents: { ...emptyContents(), bookings: [flight, { ...flight, id: "book000002" }] } };
    expect(leftWith(flown, "trip000002")).toBeNull();
    expect(leftWith(flown, "trip000002", false, new Set(["book000001"]))?.contents.bookings.map((b) => b.id)).toEqual(["book000001"]);
  });
  it("stays with whoever shared it, with its note, also when somebody else ends the sharing", () => {
    const was: Whole = { trip: { ...trip, note: "Bring the keys", team: { ...TEAM, going: [] } }, contents: emptyContents() };
    expect(leftWith(was, "trip000002")).toEqual({ trip: { ...trip, id: "trip000002", note: "Bring the keys" }, contents: emptyContents() });
  });
  it("says who wants what, and forgets it when it is a trip of one's own again", () => {
    const rows = [...rowsFor(toShare(whole, ASHA, false)), votesRow("w", BEN, ["plan000001", "gone000001"]), votesRow("w", ASHA, ["plan000001"])], back = fromRoom(ID, rows, TEAM, emptyContents());
    expect(back?.contents.plan[0]?.wants).toEqual([ASHA, BEN]);
    expect(back && changesFrom(back, { ...back, contents: { ...back.contents, plan: back.contents.plan.map(({ wants: _wants, ...p }) => p) } })).toEqual([]);
    expect(back && toOwn(back).contents.plan).toEqual(contents.plan);
    // Whatever a teammate's Mini wrote there.
    for (const ids of [undefined, "plan000001", [4, null, "../x"]]) expect(fromRoom(ID, [...rowsFor(whole), { id: "w.u9", value: { ids } }], TEAM, emptyContents())?.contents.plan[0]?.wants).toBeUndefined();
    expect(tripProblem("w.u9", "x")).not.toBeNull();
  });
  it("holds suggested dates and whom they suit, and none once it is a trip of one's own again", () => {
    const may = { id: "date000001", from: "2027-05-14", to: "2027-05-21", by: BEN }, open: Whole = { trip: { v: 1, id: ID, name: "Lisbon" }, contents: { ...emptyContents(), dates: [may] } };
    const rows = [...rowsFor(open), votesRow("c", BEN, ["date000001", "gone000001"])], back = fromRoom(ID, rows, TEAM, emptyContents());
    expect(back?.contents.dates).toEqual([{ ...may, can: [BEN] }]);
    expect(back && changesFrom(back, { ...back, contents: { ...back.contents, dates: [may] } })).toEqual([]);
    expect(back && toOwn(back).contents.dates).toEqual([]);
    expect(leftWith({ ...open, trip: { ...open.trip, team: { ...TEAM, self: BEN, going: [] } } }, "trip000002")).toBeNull();
    for (const dates of [undefined, [], ["2027-05-14"], ["2027-05-21", "2027-05-14"], ["2027-05-14", "2029-05-14"], "2027-05-14"]) expect(tripProblem("d.date000001", { dates }), JSON.stringify(dates)).not.toBeNull();
    expect(tripProblem("c.u9", "x")).not.toBeNull();
  });
  it("says who goes, and is nobody's next trip until they do", () => {
    const back = fromRoom(ID, [...rowsFor(toShare(whole, ASHA, false)), goingRow(BEN)], TEAM, emptyContents());
    expect(back && rowOf(back.trip, "2026-09-01").shared).toMatchObject({ with: "Mini HQ", mine: true, iGo: false, going: ["Ben"] });
  });
});

describe("what a teammate's Mini wrote", () => {
  it("is refused when it cannot be read, and cut when it is too long", () => {
    for (const v of [null, 1, "x", [], {}, { name: "" }, { v: 1, name: 4 }]) expect(tripProblem("t", v)).not.toBeNull();
    for (const id of ["p.", "p.x", "p.../../x", "b.UPPER00000", "z.plan000001", "plan000001"]) expect(tripProblem(id, { v: 1, text: "A", title: "A", type: "other" }), id).not.toBeNull();
    expect(listProblem("a/b", listedFrom(trip, ASHA, 1))).not.toBeNull();
    expect(listProblem(ID, { ...listedFrom(trip, ASHA, 1), by: null })).not.toBeNull();
    const row = JSON.parse(reads("p.plan000009", { v: 1, text: `a\u0007\n${"b".repeat(5000)}`, at: ["2026-02-31", "25:00"], note: 4, by: { id: "u9", name: "x".repeat(900) } }) ?? "{}");
    expect(row.text).toMatch(/^a b+$/);
    expect(row.text.length).toBeLessThanOrEqual(300);
    expect(row).toMatchObject({ at: ["", ""], note: "" });
    expect(row.by.name.length).toBeLessThanOrEqual(120);
  });
  it("never brings a note or a code into the list of trips", () => {
    const l = listedFrom({ ...trip, note: "Secret" }, ASHA, 5);
    expect(JSON.stringify(l)).not.toContain("Secret");
    expect(readListed(ID, l)).toMatchObject({ by: ASHA, at: 5, head: { name: "Lisbon", from: "2026-09-12" } });
  });
  it("reads the same whatever else an entry holds", () => {
    const v = rowsFor(whole)[1]?.value;
    expect(reads("p.plan000001", { ...v, later: 1 })).toBe(reads("p.plan000001", v));
    expect(reads("p.plan000001", undefined)).toBeNull();
  });
});

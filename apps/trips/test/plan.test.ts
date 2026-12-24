import { describe, expect, it } from "vitest";
import type { Booking, PlanItem } from "../src/core";
import { groupsOf, missing, progressText, suggest, usualGroup, type Answers } from "../src/packs";
import { bookingEvent, itemEvent, layOut, nextEntries, planText, whenText } from "../src/plan";

const TRIP = { from: "2027-05-14", to: "2027-05-17" };
const hotel: Booking = { id: "h", type: "stay", title: "Hotel Giotto", from: "2027-05-14", fromTime: "15:00", to: "2027-05-17", toTime: "11:00", code: "HX7", place: "Via Roma 12", phone: "+39 1", note: "Breakfast" };
const flight: Booking = { id: "f", type: "flight", title: "Flight to Pisa", from: "2027-05-14", fromTime: "10:15", toTime: "11:10", code: "QWERTY" };
const plan: PlanItem[] = [{ id: "1", text: "Dinner", day: "2027-05-14", time: "20:00", note: "By the river\nTable 4" }, { id: "2", text: "Walk", day: "2027-05-14" }, { id: "3", text: "Uffizi", day: "2027-05-15", time: "10:00" }, { id: "4", text: "Gelato" }, { id: "5", text: "Lucca", day: "2027-05-30" }];
const laid = layOut(TRIP, { plan, bookings: [hotel, flight] }, "2027-05-15");

describe("the plan", () => {
  it("has a day for every date, by time, with the bookings on their days", () => {
    expect(laid.days.map((d) => [d.title, d.number, d.today, d.past])).toEqual([["Fri 14 May", 1, false, true], ["Sat 15 May", 2, true, false], ["Sun 16 May", 3, false, false], ["Mon 17 May", 4, false, false]]);
    expect(laid.days[0]?.entries.map((e) => [e.time, e.text, e.what])).toEqual([["10:15", "Flight to Pisa", "Leaves, arrives 11:10"], ["15:00", "Hotel Giotto", "Check in"], ["20:00", "Dinner", undefined], [undefined, "Walk", undefined]]);
    expect(laid.days[3]?.entries.map((e) => [e.time, e.what])).toEqual([["11:00", "Check out"]]);
    expect(laid.outside.map((e) => e.text)).toEqual(["Lucca"]);
    expect(laid.ideas.map((e) => e.text)).toEqual(["Gelato"]);
  });
  it("keeps everything when the trip has other dates, or none", () => {
    const moved = layOut({ from: "2027-06-01", to: "2027-06-02" }, { plan, bookings: [hotel, flight] }, "2027-05-15");
    expect(moved.days.every((d) => !d.entries.length)).toBe(true);
    expect(moved.outside).toHaveLength(7);
    expect(layOut({}, { plan, bookings: [] }, "2027-05-15")).toMatchObject({ days: [], outside: { length: 4 }, ideas: { length: 1 } });
  });
  it("has the ideas that most of a team want first, and says who until they are on a day", () => {
    const ASHA = { id: "u1", name: "Asha" }, BEN = { id: "u2", name: "Ben" };
    const ideas: PlanItem[] = [{ id: "1", text: "Museum" }, { id: "2", text: "Fado", wants: [ASHA] }, { id: "3", text: "Beach", wants: [ASHA, BEN] }, { id: "4", text: "Castle", wants: [BEN] }, { id: "5", text: "Tram", day: "2027-05-14", wants: [BEN] }];
    const l = layOut(TRIP, { plan: ideas, bookings: [] }, "2027-05-15", "u1");
    expect(l.ideas).toEqual([{ kind: "item", id: "3", text: "Beach", iWant: true, wants: ["Ben"] }, { kind: "item", id: "2", text: "Fado", iWant: true }, { kind: "item", id: "4", text: "Castle", wants: ["Ben"] }, { kind: "item", id: "1", text: "Museum" }]);
    expect(l.days[0]?.entries).toEqual([{ kind: "item", id: "5", text: "Tram", day: "2027-05-14" }]);
  });
  it("knows what comes next at any time of the day", () => {
    const next = (today: string, now: string) => nextEntries(layOut(TRIP, { plan, bookings: [hotel, flight] }, today), today, now)[0]?.text;
    expect(next("2027-05-01", "12:00")).toBe("Flight to Pisa");
    expect(next("2027-05-14", "10:16")).toBe("Hotel Giotto");
    expect(next("2027-05-14", "21:00")).toBe("Walk");
    expect(next("2027-05-15", "12:00")).toBe("Hotel Giotto");
    expect(next("2027-05-17", "12:00")).toBeUndefined();
  });
  it("writes a year in the sun without slowing down", () => {
    const many = Array.from({ length: 600 }, (_, i): PlanItem => ({ id: `${i}`, text: `T${i}`, day: "2027-05-15", time: "10:00" }));
    const at = performance.now();
    expect(layOut({ from: "2027-01-01", to: "2027-12-31" }, { plan: many, bookings: [] }, "2027-05-15").days).toHaveLength(365);
    expect(performance.now() - at).toBeLessThan(100);
  });
  it("says when a booking is", () => {
    expect(whenText(hotel)).toBe("Fri 14 May, 15:00 to Mon 17 May, 11:00");
    expect(whenText(flight)).toBe("Fri 14 May, 10:15 to 11:10");
    expect(whenText({ id: "x", type: "other", title: "X" })).toBe("No date yet");
    expect(whenText({ id: "x", type: "other", title: "X", from: "2027-05-14" })).toBe("Fri 14 May");
  });
});

describe("the plan as text", () => {
  const row = { name: "Tuscany", dates: "14 to 17 May", when: "In 9 days", status: "ahead" as const, places: "Pisa" };
  it("leaves codes out unless asked, and never tells a phone number or a booking's note", () => {
    const text = planText(row, laid, false);
    expect(text).toBe(`Tuscany
14 to 17 May · Pisa

Fri 14 May
10:15 Flight to Pisa (leaves, arrives 11:10)
15:00 Hotel Giotto (check in), Via Roma 12
20:00 Dinner
  By the river
  Table 4
- Walk

Sat 15 May
10:00 Uffizi

Mon 17 May
11:00 Hotel Giotto (check out), Via Roma 12

Sun 30 May
- Lucca

Ideas
- Gelato`);
    const open = planText(row, laid, true);
    expect(open).toContain("code QWERTY");
    expect(open).not.toMatch(/\+39|Breakfast/);
  });
  it("says what is not booked yet", () => {
    const text = planText(row, layOut(TRIP, { plan: [], bookings: [{ ...hotel, open: true }, { id: "t", type: "ticket", title: "Tower", from: "2027-05-15", open: true }] }, "2027-05-15"), false);
    expect(text).toContain("15:00 Hotel Giotto (check in, not booked yet), Via Roma 12");
    expect(text).toContain("- Tower (not booked yet)");
  });
});

describe("packing", () => {
  const amounts = (a: Partial<Answers>) => Object.fromEntries(suggest({ nights: 7, weather: "warm", plane: false, extras: [], ...a }).map((p) => [p.name, p.amount]));
  it("lets clothes follow the nights, up to a cap", () => {
    expect(amounts({ nights: 1 })).toMatchObject({ Underwear: 2, "T-shirts": 2, Trousers: 1 });
    expect(amounts({ nights: 4 })).toMatchObject({ Underwear: 5, "T-shirts": 5 });
    expect(amounts({ nights: 60 })).toMatchObject({ Underwear: 8, Socks: 8, "T-shirts": 7, Trousers: 2 });
    expect(amounts({ nights: 0 })).not.toHaveProperty("Underwear");
    expect(amounts({ nights: 2, extras: ["baby"] })).toMatchObject({ Nappies: 18, "Baby clothes": 6 });
  });
  it("fits the weather, the way there and what it is for", () => {
    expect(amounts({ weather: "cold" })).toHaveProperty("Warm coat");
    expect(amounts({ weather: "cold" })).not.toHaveProperty("Sun cream");
    expect(amounts({ plane: true })).toHaveProperty("Clear bag for liquids");
    expect(amounts({})).not.toHaveProperty("Boarding pass");
    expect(amounts({ extras: ["beach", "work"] })).toMatchObject({ Swimwear: 1, "Laptop and charger": 1 });
    for (const weather of ["warm", "mixed", "cold"] as const) for (const nights of [0, 1, 30]) {
      const names = suggest({ nights, weather, plane: true, extras: ["beach", "hiking", "work", "baby"] }).map((p) => p.name);
      expect(new Set(names).size).toBe(names.length);
    }
  });
  it("groups the list, with the person's own groups before Other", () => {
    const item = (name: string, group: string) => ({ id: name, name, group, amount: 1, packed: false });
    expect(groupsOf([item("A", "Other"), item("B", "Snorkelling"), item("C", "clothes"), item("D", "Clothes"), item("E", "Bathroom")]).map((g) => [g.name, g.items.length])).toEqual([["clothes", 2], ["Bathroom", 1], ["Snorkelling", 1], ["Other", 1]]);
    expect(missing([item("socks", "Clothes")], [{ name: "Socks", group: "Clothes", amount: 2 }, { name: "Hat", group: "Clothes", amount: 1 }, { name: "hat", group: "Clothes", amount: 1 }])).toEqual({ add: [{ name: "Hat", group: "Clothes", amount: 1 }], there: ["Socks", "hat"] });
    expect(usualGroup("passport")).toBe("Papers and money");
    expect(usualGroup("Kite")).toBe("Other");
    expect([progressText({ packed: 12, total: 30 }), progressText({ packed: 30, total: 30 })]).toEqual(["12 of 30 packed", "All 30 packed"]);
  });
});

describe("an event for Schedule", () => {
  const b = (x: object) => bookingEvent({ id: "b", type: "train", title: "Train to Florence", from: "2027-05-14", fromTime: "10:15", code: "HX7K2P", ...x });
  it("lasts until its own end on that day, else an hour, and never holds the code", () => {
    expect(b({ toTime: "12:40" })).toEqual({ title: "Train to Florence", date: "2027-05-14", time: "10:15", minutes: 145 });
    expect(b({})).toMatchObject({ minutes: 60 });
    expect(b({ toTime: "09:50" })).toMatchObject({ minutes: 60 });
    expect(b({ type: "stay", title: "Hotel Giotto", to: "2027-05-17", toTime: "11:00" })).toMatchObject({ title: "Hotel Giotto: check in", minutes: 60 });
    expect(itemEvent({ text: "Uffizi, until 11:00", day: "2027-05-15", time: "09:00" })).toEqual({ title: "Uffizi", date: "2027-05-15", time: "09:00", minutes: 120 });
  });
  it("needs a day and a time", () => {
    expect([b({ fromTime: undefined }), b({ from: undefined }), itemEvent({ text: "Dinner", day: "2027-05-15" }), itemEvent({ text: "Dinner", time: "19:00" })]).toEqual([null, null, null, null]);
  });
});

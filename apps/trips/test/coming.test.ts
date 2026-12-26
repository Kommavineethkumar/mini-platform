import { describe, expect, it } from "vitest";
import { comingOf } from "../src/coming";
import { readContents, type Booking, type Teammate, type TripTeam } from "../src/core";

const [asha, ben, cara, dan] = ["Asha", "Ben", "Cara", "Dan"].map((name): Teammate => ({ id: name[0] ?? "", name })) as [Teammate, Teammate, Teammate, Teammate];
const trip = (...going: Teammate[]) => ({ from: "2027-05-14", to: "2027-05-17", team: { scope: "s", project: "", place: "HQ", by: asha, self: asha, going } satisfies TripTeam });
const ride = (id: string, from: string, fromTime: string, toTime = "", more: Partial<Booking> = {}): Booking => ({ id, type: "flight", title: id, from, ...(fromTime ? { fromTime } : {}), ...(toTime ? { toTime } : {}), ...more });
const read = (bookings: Booking[], going = [asha, ben, cara], today = "2027-05-01") => comingOf(trip(...going), { bookings }, today);
const F = "2027-05-14", M = "2027-05-17";

describe("getting there", () => {
  it("says who arrives when, the first one first, and when all are there", () => {
    const c = read([ride("AF 1", F, "10:00", "14:20", { for: [ben] }), ride("LH 2", F, "07:00", "09:10", { for: [asha, cara] })]);
    expect(c).toEqual({ way: "there", none: [], all: "Fri 14 May, 14:20", ways: [
      { booking: "LH 2", title: "LH 2", type: "flight", text: "Arrives Fri 14 May, 09:10", who: ["A", "C"] },
      { booking: "AF 1", title: "AF 1", type: "flight", text: "Arrives Fri 14 May, 14:20", who: ["B"] },
    ] });
  });
  it("says who has nothing booked, and does not count what nobody booked yet", () => {
    const c = read([ride("AF 1", F, "10:00", "14:20", { for: [ben] }), ride("LH 2", F, "07:00", "09:10", { for: [cara], open: true })]);
    expect(c?.none).toEqual(["A", "C"]);
    expect(c?.all).toBeUndefined();
  });
  it("follows a flight and the train after it to where they end, over midnight too", () => {
    const flight = ride("AF 1", F, "10:00", "14:20", { for: [ben] });
    expect(read([flight, ride("Train", F, "15:30", "17:00", { type: "train", for: [ben] })])?.ways).toMatchObject([{ title: "Train", text: "Arrives Fri 14 May, 17:00" }]);
    expect(read([ride("AF 1", F, "19:00", "23:20", { for: [ben] }), ride("Bus", "2027-05-15", "00:30", "02:00", { type: "bus", for: [ben] })])?.ways).toMatchObject([{ title: "Bus", text: "Arrives Sat 15 May, 02:00" }]);
    // One that leaves much later goes somewhere else.
    expect(read([flight, ride("Train", F, "21:00", "22:00", { type: "train", for: [ben] })])?.ways).toMatchObject([{ title: "AF 1" }]);
    expect(read([ride("Night", "2027-05-13", "22:00", "07:15", { to: F, for: [ben] })])?.ways).toMatchObject([{ text: "Arrives Fri 14 May, 07:15" }]);
  });
  it("leaves out a train that everyone takes in the middle of the trip, and counts someone who comes later", () => {
    const train = ride("Train", "2027-05-15", "09:00", "10:00", { type: "train" });
    expect(read([train])).toBeNull();
    expect(read([train, ride("AF 1", F, "10:00", "14:20", { for: [ben] })])).toMatchObject({ ways: [{ who: ["B"] }], none: ["A", "C"] });
    expect(read([ride("LH 2", F, "07:00", "09:10", { for: [asha, ben] }), ride("Late", "2027-05-15", "09:00", "10:00", { for: [cara] })])).toMatchObject({ all: "Sat 15 May, 10:00", none: [] });
  });
  it("counts a car only for those it is for, and gives the start when the end is not known", () => {
    const flight = ride("AF 1", F, "10:00", "", { for: [ben] }), car = ride("Rental car", F, "08:00", "11:00", { type: "car", to: M });
    expect(read([flight, car])).toMatchObject({ ways: [{ text: "Leaves Fri 14 May, 10:00" }], none: ["A", "C"] });
    const c = read([flight, { ...car, for: [asha, cara] }]);
    expect(c?.ways.map((w) => w.text)).toEqual(["Pick up Fri 14 May, 08:00", "Leaves Fri 14 May, 10:00"]);
    expect(c?.all).toBeUndefined();
    expect(read([ride("AF 1", F, "", "", { for: [ben] })])?.ways[0]?.text).toBe("Arrives Fri 14 May");
  });
  it("says nothing when all come together, nobody has anything, or it is no trip of several people with dates", () => {
    expect(read([ride("AF 1", F, "10:00", "14:20")])).toBeNull();
    expect(read([])).toBeNull();
    const one = [ride("AF 1", F, "10:00", "14:20", { for: [ben] })];
    expect(read(one, [ben])).toBeNull();
    expect(comingOf({ from: F, to: M }, { bookings: one }, F)).toBeNull();
    expect(comingOf({ team: trip(asha, ben).team }, { bookings: one }, F)).toBeNull();
    expect(read(one, [asha, ben], "2027-05-18")).toBeNull();
  });
});

describe("free seats", () => {
  const car = (more: Partial<Booking> = {}) => ride("Van", F, "08:00", "", { type: "car", for: [asha], seats: 3, ...more });
  const flight = (id: string, day: string, who: Teammate) => ride(id, day, "10:00", "12:00", { for: [who] });
  it("says how many are left, whose car it is, and for whom one would do", () => {
    expect(read([car({ who: asha })])).toMatchObject({ none: ["B", "C"], ways: [{ booking: "Van", who: ["A"], free: 2, driver: "A", fits: ["B", "C"] }] });
    // Whoever booked it does not have to be in it.
    expect(read([car({ who: ben, for: [asha, cara] })])?.ways[0]).toMatchObject({ free: 1, driver: "A", fits: ["B"] });
  });
  it("offers none where the driver does not go", () => {
    expect(read([car({ for: [asha, ben] })], [ben, cara])?.ways).toEqual([{ booking: "Van", title: "Van", type: "car", text: expect.any(String), who: ["B"] }]);
  });
  it("forgets the seats of what is no longer a car for some", () => {
    const kept = (b: Booking) => readContents({ bookings: [b] }).bookings[0]?.seats;
    expect([kept(car()), kept(car({ type: "stay" })), kept(car({ for: undefined }))]).toEqual([3, undefined, undefined]);
  });
  it("offers none in a full car, or in one that nobody offers seats in", () => {
    for (const full of [car({ seats: 1 }), car({ seats: undefined })]) expect(Object.keys(read([full])?.ways[0] ?? {})).toEqual(["booking", "title", "type", "text", "who"]);
    expect(read([car(), flight("AF 1", F, ben), flight("AF 2", F, cara)])?.ways[0]).not.toHaveProperty("fits");
  });
  it("brings along someone who only has a flight home, who then still flies home", () => {
    const home = flight("LH 9", M, ben), all = [car(), home, flight("AF 2", F, cara)];
    expect(read(all)).toMatchObject({ none: ["B"], ways: [{ fits: ["B"] }, {}] });
    const taken = [car({ for: [asha, ben] }), home, flight("AF 2", F, cara)];
    expect(read(taken)).toMatchObject({ none: [], ways: [{ who: ["A", "B"], free: 1 }, {}] });
    expect(read(taken, [asha, ben, cara], "2027-05-16")).toMatchObject({ way: "home", none: ["C"], ways: [{ title: "Van" }, { title: "LH 9", who: ["B"] }] });
  });
  it("does not take a car that is rented at the airport for the way there", () => {
    expect(read([car({ fromTime: "13:00" }), flight("AF 1", F, asha)])?.ways).toMatchObject([{ title: "AF 1", who: ["A"] }]);
  });
  it("takes someone home in a car that leaves on the last day", () => {
    const back = car({ from: M }), there = [flight("AF 1", F, asha), flight("AF 2", F, ben)];
    expect(read([...there, back], [asha, ben], "2027-05-16")).toMatchObject({ way: "home", none: ["B"], ways: [{ title: "Van", fits: ["B"] }] });
  });
});

describe("a trip there and back", () => {
  const long = (bookings: Booking[], today = "2027-05-01") => comingOf({ ...trip(asha, ben), to: "2027-05-20" }, { bookings }, today);
  const day = (bookings: Booking[]) => comingOf({ ...trip(asha, ben), to: F }, { bookings }, "2027-05-01");
  it("does not take the ride back on a one day trip for the one there, with times or without", () => {
    const out = ride("Out", F, "08:00", "", { for: [ben] }), back = ride("Back", F, "18:00", "", { for: [ben] });
    expect(day([out, back])?.ways).toMatchObject([{ title: "Out", text: "Leaves Fri 14 May, 08:00" }]);
    expect(day([{ ...out, toTime: "09:30" }, { ...back, fromTime: "13:30", toTime: "15:00" }])?.ways).toMatchObject([{ title: "Out", text: "Arrives Fri 14 May, 09:30" }]);
  });
  it("puts rides without a time together on the first and the last day only", () => {
    const own = (id: string, from: string) => ride(id, from, "", "", { for: [ben] });
    expect(long([own("Flight", F), own("Train", F)])?.ways).toMatchObject([{ title: "Train" }]);
    // Neither says when it ends, so the evening one may as well go somewhere else.
    expect(long([ride("Bus", "2027-05-15", "08:00", "", { for: [ben] }), ride("Boat", "2027-05-15", "18:00", "", { for: [ben] })])?.ways).toMatchObject([{ title: "Bus" }]);
    const all = [ride("LH 2", F, "07:00", "09:10"), own("To the sea", "2027-05-18"), own("Back again", "2027-05-18")];
    expect(long([...all, own("Train", "2027-05-20"), own("Flight", "2027-05-20")], "2027-05-15")?.ways).toMatchObject([{ title: "Train" }]);
  });
  it("takes someone's only ride late in the trip for their way home, so nobody hears that all are there by then", () => {
    const bookings = [ride("LH 2", F, "07:00", "09:10", { for: [asha] }), ride("AF 9", "2027-05-19", "10:00", "12:00", { for: [ben] })];
    const c = long(bookings);
    expect(c).toMatchObject({ way: "there", ways: [{ title: "LH 2" }], none: ["B"] });
    expect(c).not.toHaveProperty("all");
    expect(long(bookings, "2027-05-15")).toMatchObject({ way: "home", ways: [{ title: "AF 9", who: ["B"] }], none: ["A"] });
  });
  it("does not say that someone goes home when they went on after a long wait, or went somewhere for a day", () => {
    const there = ride("LH 2", F, "07:00", "09:10"), home = ride("AF 9", "2027-05-20", "18:00", "20:00", { for: [asha] });
    expect(long([there, home, ride("Onward", F, "17:00", "19:00", { for: [ben] })], "2027-05-15")).toMatchObject({ ways: [{ title: "AF 9" }], none: ["B"] });
    // Once it is over, nothing says whether they came back from it, so nothing is said of them.
    const sea = ride("To the sea", "2027-05-16", "09:00", "10:00", { for: [ben] });
    const three = comingOf({ ...trip(asha, ben, cara), to: "2027-05-20" }, { bookings: [there, home, sea] }, "2027-05-17");
    expect(three).toMatchObject({ way: "home", ways: [{ title: "AF 9", who: ["A"] }], none: ["C"] });
    // Leaving after one night is leaving.
    expect(long([there, home, ride("Early", "2027-05-15", "10:00", "12:00", { for: [ben] })], "2027-05-15")?.ways).toMatchObject([{ title: "Early", who: ["B"] }, { title: "AF 9" }]);
  });
});

describe("getting home", () => {
  const there = ride("LH 2", F, "07:00", "09:10"), home = ride("AF 9", M, "18:00", "20:00", { for: [ben, dan] }), early = ride("Early", "2027-05-16", "12:00", "14:00", { for: [cara] });
  it("takes over once everyone is there", () => {
    const all = [asha, ben, cara, dan], bookings = [there, home, early];
    expect(read(bookings, all, F)).toBeNull();
    expect(read(bookings, all, "2027-05-15")).toEqual({ way: "home", none: ["A"], ways: [
      { booking: "Early", title: "Early", type: "flight", text: "Leaves Sun 16 May, 12:00", who: ["C"] },
      { booking: "AF 9", title: "AF 9", type: "flight", text: "Leaves Mon 17 May, 18:00", who: ["B", "D"] },
    ] });
  });
  it("waits for the last one to arrive", () => {
    const late = ride("Late", "2027-05-15", "09:00", "10:00", { for: [cara] }), first = ride("LH 2", F, "07:00", "09:10", { for: [asha, ben] });
    expect(read([first, late, home], undefined, "2027-05-15")?.way).toBe("there");
    expect(read([first, late, home], undefined, "2027-05-16")).toMatchObject({ way: "home", none: ["A", "C"] });
  });
  it("takes them home in the car they came with", () => {
    const car = ride("Our car", F, "08:00", "19:00", { type: "car", to: M, for: [asha, cara] });
    expect(read([car, home, ride("AF 1", F, "10:00", "14:20", { for: [ben] })], undefined, "2027-05-16")).toMatchObject({ way: "home", none: [], ways: [{ title: "AF 9", who: ["B"] }, { title: "Our car", text: "Give back Mon 17 May, 19:00", who: ["A", "C"] }] });
  });
});

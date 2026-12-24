import { describe, expect, it } from "vitest";
import { dateCount, dateItems, folded, parsePicked, pickedSaid, rangeAround, withPicked } from "../src/appDates";
import { overlaysOnDay, type OverlayItem } from "../src/overlays";
import { dayFromKey } from "../src/model";

const TRIPS = { appId: "dev.mini.trips", appName: "Trips", list: "trips.dates.list.v1" };
const day = (k: string) => dayFromKey(k) as number;
const chore = (n: number, app = "dev.mini.chores"): OverlayItem => ({ id: `${app}${n}`, source: "app", from: "Chores", icon: "check", title: `Chore ${n}`, day: "2024-02-06", open: { app, view: "main", params: { chore: `${n}` } } });

describe("an app's dates as items", () => {
  it("stand on their day, every day of a trip, or at their time, and always open the app that was asked", () => {
    const [trip, flight] = dateItems({ icon: "map", dates: [
      { id: "t", title: "Tuscany", day: "2024-02-05", until: "2024-02-07", open: { view: "main", params: { trip: "t" } } },
      { id: "f", title: "LH 1862", day: "2024-02-05", time: "09:40", minutes: 90, detail: "Tuscany", open: { view: "main" } },
    ] }, TRIPS);
    expect(trip).toEqual({ id: "app:dev.mini.trips:t", source: "app", from: "Trips", icon: "map", title: "Tuscany", day: "2024-02-05", until: "2024-02-07", open: { app: "dev.mini.trips", view: "main", params: { trip: "t" } } });
    expect(flight).toMatchObject({ start: new Date(2024, 1, 5, 9, 40).getTime(), end: new Date(2024, 1, 5, 11, 10).getTime() });
    const on = (k: string) => { const x = overlaysOnDay([trip, flight] as OverlayItem[], day(k)); return [x.allDay.length, x.timed.length]; };
    expect(["2024-02-04", "2024-02-05", "2024-02-06", "2024-02-07", "2024-02-08"].map(on)).toEqual([[0, 0], [1, 1], [1, 0], [1, 0], [0, 0]]);
  });
});

describe("a day with a lot of one app", () => {
  it("shows two and says how many more, for that app alone", () => {
    expect(folded([1, 2, 3].map((n) => chore(n))).map((i) => i.title)).toEqual(["Chore 1", "Chore 2", "Chore 3"]);
    const many = folded([...[1, 2, 3, 4, 5].map((n) => chore(n)), chore(9, "dev.mini.other")]);
    expect(many.map((i) => i.title)).toEqual(["Chore 1", "Chore 2", "3 more from Chores", "Chore 9"]);
    expect(many[2]?.open).toEqual({ app: "dev.mini.chores", view: "main" });
  });
  it("leaves the four apps Schedule reads itself as they are", () => {
    const tasks = Array.from({ length: 6 }, (_, i): OverlayItem => ({ id: `board:${i}`, source: "board", title: "T", day: "2024-02-06", open: { app: "dev.mini.teamboard", view: "main" } }));
    expect(folded(tasks)).toEqual(tasks);
  });
});

it("remembers ids of apps and nothing else", () => {
  expect(parsePicked(["a", "a", 1, "", null, "b"])).toEqual(["a", "b"]);
  expect(parsePicked({ a: true })).toEqual([]);
  expect(withPicked(["a"], "b", true)).toEqual(["a", "b"]);
  expect(withPicked(["a", "b"], "a", false)).toEqual(["b"]);
});
it("asks for a month back and a year on, a range every provider takes", () => { expect(rangeAround(new Date(2024, 1, 5, 23, 59).getTime())).toEqual({ from: "2024-01-05", to: "2025-02-05" }); });
it("says what is picked and how much is coming", () => {
  expect([[], ["Bills"], ["Bills", "Trips"], ["Bills", "Chores", "Trips", "X"]].map(pickedSaid)).toEqual(["None picked yet", "Bills", "Bills and Trips", "Bills, Chores and 2 more"]);
  expect(dateCount([chore(1)], "dev.mini.chores", day("2024-02-06"))).toBe("1 date in the year ahead");
  expect(dateCount([chore(1)], "dev.mini.chores", day("2024-02-07"))).toBe("No dates coming up");
});

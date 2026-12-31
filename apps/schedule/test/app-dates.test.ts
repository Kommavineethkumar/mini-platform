import { parseDatesList } from "@mini/sdk/dates";
import { describe, expect, it } from "vitest";
import { dateCount, dateItems, dropAt, folded, moveFields, movedItem, once, parsePicked, pickedSaid, rangeAround, readTeamDates, sharedIn, stepAt, validTeamDates, withPicked } from "../src/appDates";
import { isTimed, itemTime, overlaysOnDay, type OverlayItem } from "../src/overlays";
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

it("a date with a time and no length says only when it is, never an end nobody gave", () => {
  const items = dateItems({ dates: [{ id: "a", title: "Gate closes", day: "2024-02-05", time: "16:00", open: { view: "main" } }, { id: "b", title: "Film", day: "2024-02-05", time: "16:00", minutes: 30, open: { view: "main" } }] }, TRIPS);
  expect(items.filter(isTimed).map((i) => itemTime(i, true))).toEqual(["4 PM", "4 – 4:30 PM"]);
  expect(items[0] && movedItem(items[0], { day: "2024-02-06", time: "17:00" })).toMatchObject({ noEnd: true, start: new Date(2024, 1, 6, 17).getTime() });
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

// ---- the records of an app the team made

const CRM = { appId: "local.crm", appName: "Crm", list: "local.crm.dates.list.v1" };
const listOf = (table: string, fields: Record<string, string>, team?: string) => ({
  id: `local.crm.${table}.list.v1`, appId: "local.crm", appName: "Crm", sideEffect: "none", handler: "worker", input: { type: "object", properties: {} },
  output: { type: "object", "x-record": { one: table.slice(0, -1), many: table, title: "name", fields, ...(team ? { team } : {}) }, properties: { items: { type: "array", items: { type: "object", properties: { id: { type: "string" }, createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } } },
});
const record = (o: object) => ({ id: "leads:a:followUp", title: "Acme", day: "2024-02-06", open: { view: "main", params: { sharedItem: "record:leads:a" } }, ...o });
const read = (...dates: object[]) => { const l = parseDatesList({ dates }); if (!l) throw new Error("not dates"); return dateItems(l, CRM, { tables: new Set(["leads"]), acts: new Set(["local.crm.leads.update.v1"]) }, true); };
const one = (o: object): OverlayItem => { const i = read(record(o))[0]; if (!i) throw new Error("no item"); return i; };

describe("a date of a team's record", () => {
  it("is moved by the fields its app named, with what they say now", () => {
    const day1 = one({ move: { record: "record:leads:a", day: "followUp" } });
    expect(moveFields(day1, { day: "2024-02-08" })).toEqual({ fields: { followUp: "2024-02-08" }, expect: { followUp: "2024-02-06" } });
    // There already, or no way to move it.
    expect(moveFields(day1, { day: "2024-02-06" })).toBeNull();
    expect(moveFields(one({}), { day: "2024-02-08" })).toBeNull();
    const trip = one({ until: "2024-02-09", move: { record: "record:leads:a", day: "start", until: "end" } });
    expect(moveFields(trip, { day: "2024-02-28" })).toEqual({ fields: { start: "2024-02-28", end: "2024-03-02" }, expect: { start: "2024-02-06", end: "2024-02-09" } });
    expect(movedItem(trip, { day: "2024-02-28" })).toMatchObject({ day: "2024-02-28", until: "2024-03-02" });
    const call = one({ time: "10:00", minutes: 45, move: { record: "record:leads:a", day: "starts", until: "ends", timed: true } });
    expect(moveFields(call, { day: "2024-02-07", time: "14:15" })).toEqual({ fields: { starts: "2024-02-07T14:15", ends: "2024-02-07T15:00" }, expect: { starts: "2024-02-06T10:00", ends: "2024-02-06T10:45" } });
    expect(movedItem(call, { day: "2024-02-07", time: "14:15" })).toMatchObject({ day: "2024-02-07", start: new Date(2024, 1, 7, 14, 15).getTime(), end: new Date(2024, 1, 7, 15).getTime() });
    // It is moved and moved back to the same words.
    const back = moveFields(movedItem(call, { day: "2024-02-07", time: "14:15" }), { day: "2024-02-06", time: "10:00" });
    expect(back?.fields).toEqual({ starts: "2024-02-06T10:00", ends: "2024-02-06T10:45" });
  });
  it("lands on a quarter of an hour, and one with an end of its own stays on its day", () => {
    const call = one({ time: "10:00", minutes: 45, move: { record: "record:leads:a", day: "starts", until: "ends", timed: true } });
    expect(dropAt(call, day("2024-02-07"), 14 * 60 + 9, 15)).toEqual({ day: "2024-02-07", time: "14:15" });
    const late = dropAt(call, day("2024-02-07"), 1439, 15);
    expect(late).toEqual({ day: "2024-02-07", time: "23:00" });
    expect(moveFields(call, late)?.fields).toEqual({ starts: "2024-02-07T23:00", ends: "2024-02-07T23:45" });
    expect([stepAt(call, 1, 0, 15), stepAt(call, 0, -1, 15)]).toEqual([{ day: "2024-02-07", time: "10:00" }, { day: "2024-02-06", time: "09:45" }]);
    expect(stepAt(movedItem(call, late), 0, 1, 15)).toBeNull();
    const whole = one({ move: { record: "record:leads:a", day: "followUp" } });
    expect([dropAt(whole, day("2024-02-07"), 600, 15), stepAt(whole, -1, 0, 15), stepAt(whole, 0, 1, 15)]).toEqual([{ day: "2024-02-07" }, { day: "2024-02-05" }, null]);
  });
  it("may name only a table its app shares, or one of its app's own actions", () => {
    expect(one({ done: { label: "Mark done", said: "Marked done", record: "record:leads:a", set: { stage: "Won" } } }).done).toMatchObject({ set: { stage: "Won" } });
    for (const record of ["record:secrets:a", "record:deals:a"]) expect(one({ move: { record, day: "followUp" }, done: { label: "Mark done", said: "Marked done", record, set: { stage: "Won" } } })).not.toHaveProperty("move");
    expect(one({ move: { action: "local.crm.leads.update.v1", input: { id: "a" }, day: "followUp" } }).move).toBeTruthy();
    expect(one({ move: { action: "notes.update.v1", day: "followUp" } }).move).toBeUndefined();
  });
  it("is there once when it was picked and stands here for everyone", () => {
    const mine = dateItems({ dates: [{ ...record({}) }] }, CRM, {});
    expect(once([...mine, ...read(record({}))])).toEqual(read(record({})));
  });
});

it("knows the apps that share their records, by table, and no others", () => {
  const all = [listOf("leads", { name: "text", followUp: "date" }, "k3y9k3y9"), listOf("ideas", { name: "text" }), { ...listOf("deals", { name: "text" }, "k3y9k3y9"), appId: "dev.mini.deals" }];
  expect([...sharedIn({ actions: all })].map(([app, tables]) => [app, [...tables]])).toEqual([["local.crm", ["leads"]]]);
  expect(sharedIn("nonsense").size).toBe(0);
});

it("reads who put an app here for everyone, and nothing that is not in the expected shape", () => {
  const good = { v: 1, by: "Asha", at: 5 };
  expect([...readTeamDates([{ id: "local.crm", value: good }, { id: "Not An App", value: good }, { id: "local.other", value: { v: 2, by: "Asha", at: 5 } }, { id: "local.third", value: null }])]).toEqual([["local.crm", "Asha"]]);
  expect(validTeamDates("local.crm", { ...good, by: "x".repeat(200) })).toBeTruthy();
});

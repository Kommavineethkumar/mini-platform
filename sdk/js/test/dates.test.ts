// `dates.items` v1: the boundary parsers Schedule and every provider share.
import { afterEach, describe, expect, it } from "vitest";
import { DATES_LIMITS, dayNumber, datesInRange, findDatesProviders, mayReadDates, movedTo, nextOffsetMinutes, ownActs, parseAct, parseDateItem, parseDatesInput, parseDatesList, standsAt, type DateItem } from "../src/dates";
import * as sdk from "../src/index";

const date = (o: Record<string, unknown> = {}) => ({ id: "t1", title: "Tuscany", day: "2027-05-14", open: { view: "main", params: { trip: "t1" } }, ...o });

describe("a date that may be moved", () => {
  const at = (o: Record<string, unknown>) => { const it = parseDateItem(date({ until: undefined, ...o })); if (!it) throw new Error("not a date"); return it; };
  const by = (o: object) => ({ record: "record:trips:a", day: "starts", ...o });
  it.each([
    ["a day", at({ move: by({}) }), { day: "2027-05-20" }, { starts: "2027-05-14" }, { starts: "2027-05-20" }],
    ["several days", at({ until: "2027-05-21", move: by({ until: "ends" }) }), { day: "2027-05-28" }, { starts: "2027-05-14", ends: "2027-05-21" }, { starts: "2027-05-28", ends: "2027-06-04" }],
    ["a time", at({ time: "09:40", minutes: 95, move: by({ until: "ends", timed: true }) }), { day: "2027-05-15", time: "10:00" }, { starts: "2027-05-14T09:40", ends: "2027-05-14T11:15" }, { starts: "2027-05-15T10:00", ends: "2027-05-15T11:35" }],
    ["a time whose end is a time alone", at({ time: "09:40", minutes: 95, move: by({ until: "till", timed: true, clock: true }) }), { day: "2027-05-15", time: "10:00" }, { starts: "2027-05-14T09:40", till: "11:15" }, { starts: "2027-05-15T10:00", till: "11:35" }],
  ])("%s: names what its fields say now, and what they say there", (_what, it, to, now, then) => {
    expect(standsAt(it)).toEqual(now);
    expect(movedTo(it, to)).toEqual(then);
    // Put where it stands, there is nothing to change.
    expect(movedTo(it, { day: it.day, ...(it.time ? { time: it.time } : {}) })).toBeNull();
  });
  it("has nothing to say of one that stays where it is", () => { expect(standsAt(at({}))).toBeNull(); });
});

describe("one date", () => {
  it("comes through as it was, without what the spec does not name", () => {
    expect(parseDateItem(date({ until: "2027-05-21", detail: "Florence", secret: 1 }))).toEqual(date({ until: "2027-05-21", detail: "Florence" }));
    expect(parseDateItem(date({ time: "09:40", minutes: 95 }))).toEqual(date({ time: "09:40", minutes: 95 }));
    expect(parseDateItem(date({ yours: true }))).toEqual(date({ yours: true }));
    for (const no of [false, "yes", 1]) expect(parseDateItem(date({ yours: no }))).toEqual(date());
  });
  it("is dropped, never mended, when it would stand on the wrong day or open the wrong thing", () => {
    for (const bad of [{ day: "2027-02-30" }, { day: "14 May" }, { day: undefined }, { until: "2027-05-13" }, { until: "2029-05-14" }, { until: "soon" }, { time: "25:00" }, { time: 9 }, { time: "09:00", until: "2027-05-15" }, { id: "" }, { id: " a " }, { id: "x".repeat(129) }, { title: "  " }, { open: {} }, { open: { view: "main", params: { a: () => 1 } } }]) {
      expect(parseDateItem(date(bad)), JSON.stringify(bad)).toBeNull();
    }
    expect(parseDateItem(null)).toBeNull();
    expect(parseDateItem(new Proxy({}, { getOwnPropertyDescriptor() { throw new Error("no"); } }))).toBeNull();
  });
  it("cuts words to one line, and leaves out a length that is not one", () => {
    const d = parseDateItem(date({ title: "A\n  long\u202e title ".repeat(30), detail: 7, time: "10:00", minutes: 2 }));
    expect(d?.title.length).toBeLessThanOrEqual(DATES_LIMITS.title);
    expect(d?.title).not.toMatch(/[\n\u202e]/);
    expect(d).not.toHaveProperty("detail");
    expect(d).not.toHaveProperty("minutes");
    expect(parseDateItem(date({ until: "2027-05-14" }))).not.toHaveProperty("until");
  });
});

describe("an answer", () => {
  it("keeps the usable dates, once each and at most 300", () => {
    expect(parseDatesList({ dates: [date(), date({ title: "Again" }), date({ id: "t2", day: "x" }), date({ id: "t3" })], icon: "map" })).toEqual({ dates: [date(), date({ id: "t3" })], icon: "map" });
    expect(parseDatesList({ dates: Array.from({ length: 5000 }, (_, i) => date({ id: `d${i}` })) })?.dates).toHaveLength(DATES_LIMITS.dates);
    expect(parseDatesList({ dates: [], icon: "<svg>" })).toEqual({ dates: [] });
  });
  it("is null when it is not one", () => { for (const x of [null, [], "x", {}, { dates: {} }]) expect(parseDatesList(x)).toBeNull(); });
});

describe("who offers dates", () => {
  const action = (o: Record<string, unknown> = {}) => ({ appId: "dev.mini.trips", appName: "Trips", id: "trips.dates.list.v1", sideEffect: "none", handler: "worker", ...o });
  it("is read from the catalogue: read-only, answered by the worker, one per app, by name", () => {
    expect(findDatesProviders({ actions: [action(), action({ appId: "dev.mini.bills", appName: "Bills", id: "bills.dates.list.v1" }), action({ id: "a.dates.list.v1" })] }))
      .toEqual([{ appId: "dev.mini.bills", appName: "Bills", list: "bills.dates.list.v1" }, { appId: "dev.mini.trips", appName: "Trips", list: "a.dates.list.v1" }]);
    for (const no of [{ sideEffect: "local" }, { handler: "ui" }, { id: "trips.dates.list.v2" }, { id: "trips.list.v1" }, { appId: "../x" }]) expect(findDatesProviders([action(no)])).toEqual([]);
    expect(findDatesProviders([action()], { exclude: "dev.mini.trips" })).toEqual([]);
    expect(findDatesProviders("nonsense")).toEqual([]);
  });
});

describe("ticking a date off", () => {
  const done = { label: "Mark done", said: "Marked done", action: "chores.done.v1", input: { id: "c1" } };
  it("comes through as it was, and a date with an odd one is kept without it", () => {
    expect(parseDateItem(date({ done }))).toEqual(date({ done }));
    expect(parseDateItem(date({ done: { ...done, input: undefined, more: 1 } }))?.done).toEqual({ label: "Mark done", said: "Marked done", action: "chores.done.v1" });
    for (const bad of [null, "chores.done.v1", { ...done, label: " " }, { ...done, said: undefined }, { ...done, action: "chores.done" }, { ...done, action: "Chores.done.v1" }, { ...done, action: `chores.${"x".repeat(130)}.v1` }, { ...done, input: [1] }, { ...done, input: { a: () => 1 } }]) {
      expect(parseDateItem(date({ done: bad })), JSON.stringify(bad)).toEqual(date());
    }
    expect(parseAct({ action: "chores.entry.remove.v1", input: { id: "c1" } })).toEqual({ action: "chores.entry.remove.v1", input: { id: "c1" } });
  });
  it("may run only the app's own actions that change its own data", () => {
    const act = (id: string, o: Record<string, unknown> = {}) => ({ appId: "dev.mini.chores", id, sideEffect: "local", handler: "worker", ...o });
    const catalog = { actions: [act("chores.done.v1"), act("chores.delete.v1", { sideEffect: "destructive" }), act("chores.send.v1", { sideEffect: "external" }), act("chores.list.v1", { sideEffect: "none" }), act("chores.show.v1", { handler: "ui" }), act("notes.update.v1", { appId: "dev.mini.notes" }), null] };
    expect([...ownActs(catalog, "dev.mini.chores")]).toEqual(["chores.done.v1"]);
    expect([...ownActs("nonsense", "dev.mini.chores")]).toEqual([]);
  });
});

describe("a daily entry in Mini's schedule", () => {
  const was = process.env.TZ;
  afterEach(() => { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; });
  /** When the host rings it next, as the clock there shows it. */
  const rings = (time: string, now: string): string => {
    const at = Date.parse(now), off = nextOffsetMinutes(time, at) * 60_000, [h = 0, m = 0] = time.split(":").map(Number);
    const first = Math.floor((at + off) / 86_400_000) * 86_400_000 + (h * 60 + m) * 60_000 - off, d = new Date(first > at ? first : first + 86_400_000);
    return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  };
  it("rings at its time on the day the clocks go forward", () => {
    process.env.TZ = "America/New_York";
    expect([rings("09:00", "2027-03-12T09:00-05:00"), rings("09:00", "2027-03-13T09:00-05:00"), rings("09:00", "2027-03-14T09:00-04:00")]).toEqual(["3/13 9:00", "3/14 9:00", "3/15 9:00"]);
    expect(rings("09:00", "2027-03-14T01:00-05:00")).toBe("3/14 9:00");
  });
  it("rings early, never twice, around the day they go back", () => {
    process.env.TZ = "America/New_York";
    // Set after Saturday's: early on Sunday, which says nothing and sets it again.
    expect([rings("09:00", "2027-11-06T09:00-04:00"), rings("09:00", "2027-11-07T08:00-05:00"), rings("09:00", "2027-11-07T09:00-05:00")]).toEqual(["11/7 8:00", "11/7 9:00", "11/8 9:00"]);
    expect(rings("09:00", "2027-11-06T12:00-04:00")).toBe("11/7 9:00");
  });
  it("rings after the jump for a time the clocks jump over, and the first time for one that comes twice", () => {
    process.env.TZ = "America/New_York";
    expect([rings("02:30", "2027-03-13T12:00-05:00"), rings("02:30", "2027-03-14T03:30-04:00")]).toEqual(["3/14 3:30", "3/15 2:30"]);
    expect([rings("01:30", "2027-11-06T12:00-04:00"), rings("01:30", "2027-11-07T01:30-04:00"), rings("01:30", "2027-11-08T00:30-05:00")]).toEqual(["11/7 1:30", "11/8 0:30", "11/8 1:30"]);
  });
  it("is the same all year where the clocks never change", () => {
    process.env.TZ = "Asia/Kolkata";
    expect([nextOffsetMinutes("09:00", Date.parse("2027-03-13T09:00Z")), nextOffsetMinutes("00:10", Date.parse("2026-12-31T18:35Z"))]).toEqual([330, 330]);
  });
});

describe("a provider's side", () => {
  it("answers Schedule and the person, and nobody working for them", () => {
    expect(mayReadDates({ kind: "user" }, undefined)).toBe(true);
    expect(mayReadDates({ kind: "app", appId: "dev.mini.schedule" }, undefined)).toBe(true);
    expect(mayReadDates({ kind: "app", appId: "dev.mini.schedule" }, "run_1")).toBe(false);
    expect(mayReadDates({ kind: "user" }, "run_1")).toBe(false);
    for (const actor of [undefined, { kind: "agent", appId: "dev.mini.agent" }, { kind: "app", appId: "dev.mini.notes" }, { kind: "agent", appId: "dev.mini.schedule" }]) expect(mayReadDates(actor, undefined)).toBe(false);
  });
  it("takes a range of real days in order, at most 400", () => {
    expect(parseDatesInput({ from: "2027-01-01", to: "2027-01-01", more: 1 })).toEqual({ from: "2027-01-01", to: "2027-01-01" });
    for (const bad of [undefined, {}, { from: "2027-01-02", to: "2027-01-01" }, { from: "2027-01-01", to: "2028-02-05" }, { from: "2027-1-1", to: "2027-01-03" }]) expect(() => parseDatesInput(bad)).toThrow("at most 400 days");
  });
  it("gives what touches the range, soonest first", () => {
    const all = [date({ id: "late", day: "2027-05-20" }), date({ id: "noon", day: "2027-05-14", time: "12:00" }), date({ id: "over", day: "2027-05-10", until: "2027-05-14" }), date({ id: "gone", day: "2027-05-13" }), date({ id: "whole" })] as DateItem[];
    expect(datesInRange(all, { from: "2027-05-14", to: "2027-05-19" }).map((d) => d.id)).toEqual(["over", "whole", "noon"]);
  });
  it("knows a real day", () => { expect([dayNumber("1970-01-02"), dayNumber("2028-02-29"), dayNumber("2027-02-29"), dayNumber("2027-13-01"), dayNumber(20270101)]).toEqual([1, 21243, null, null, null]); });
  it("is exported from the package root", () => { expect(sdk.parseDatesList).toBe(parseDatesList); });
});

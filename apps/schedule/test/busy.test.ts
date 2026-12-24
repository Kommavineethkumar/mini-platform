// Share when you are busy: what is written, what it gives away, and how it is read. Fixed clocks, any time zone.
import { describe, expect, it } from "vitest";
import { AHEAD_DAYS, KEEP_DAYS, SPANS_MAX, busyCaveats, busyId, busyOf, busyProblem, busyTimes, entriesOf, isCurrent, readBusy, readDevice, sharersSaid, staleBusy, validBusy, type BusyEntry, type SharedBusy } from "../src/busy";
import { MINUTE, addDays, type ScheduleEvent, type Stored } from "../src/model";

const HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha" }, ben = { id: "u3", name: "Ben" };
// Monday 5 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const now = on(5, 9);
const mine = (id: string, o: Partial<ScheduleEvent>): Stored =>
  ({ id, private: true, readOnly: true, value: { title: "Therapy", kind: "meeting", start: on(5, 10), end: on(5, 11), host: me, attendees: [], ...o } });
const spans = (events: Stored[], at = now) => busyTimes(events, at).spans;
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
};

describe("what is written", () => {
  it("holds times and nothing else, whatever the event says", () => {
    const told = busyTimes([mine("secret-id", { title: "Therapy", notes: "Clinic, Room 4", attendees: [ben], kind: "review", repeat: "weekly" })], now);
    expect(Object.keys(told).sort()).toEqual(["spans", "to"]);
    expect(told.spans.flat().every((x) => typeof x === "number")).toBe(true);
    expect(JSON.stringify(told)).not.toMatch(/Therapy|Clinic|Room|Ben|review|weekly|secret/);
    expect(busyProblem(told)).toBeNull();
  });

  it("rounds outward to quarter hours", () => {
    expect(spans([mine("a", { start: on(5, 10, 5), end: on(5, 10, 50) })])).toEqual([[on(5, 10), on(5, 11)]]);
    expect(spans([mine("a", { start: on(5, 10, 15), end: on(5, 10, 45) })])).toEqual([[on(5, 10, 15), on(5, 10, 45)]]);
  });

  it("makes one of times that touch, overlap or nearly touch, so they cannot be counted", () => {
    const one = spans([mine("a", { start: on(5, 10), end: on(5, 13) })]);
    expect(spans([mine("a", { start: on(5, 10), end: on(5, 11) }), mine("b", { start: on(5, 11), end: on(5, 12) }), mine("c", { start: on(5, 12, 15), end: on(5, 13) })])).toEqual(one);
    expect(spans([mine("a", { start: on(5, 10), end: on(5, 13) }), mine("b", { start: on(5, 11), end: on(5, 12) })])).toEqual(one);
    // Half an hour is time someone could be asked for.
    expect(spans([mine("a", { start: on(5, 10), end: on(5, 11) }), mine("b", { start: on(5, 11, 30), end: on(5, 12) })])).toHaveLength(2);
  });

  it("expands a series, drops what is over, and ends four weeks on", () => {
    const daily = busyTimes([mine("d", { start: on(1, 8), end: on(1, 8, 30), repeat: "daily" })], now);
    expect(daily.to).toBe(addDays(on(5, 0), AHEAD_DAYS));
    // Today's is over at nine.
    expect(daily.spans).toHaveLength(AHEAD_DAYS - 1);
    expect(daily.spans[0]).toEqual([on(6, 8), on(6, 8, 30)]);
    expect(spans([mine("old", { start: on(1, 8), end: on(1, 9) }), mine("far", { start: on(5 + AHEAD_DAYS, 8), end: on(5 + AHEAD_DAYS, 9) })])).toEqual([]);
    const across = busyTimes([mine("x", { start: on(4 + AHEAD_DAYS, 20), end: on(6 + AHEAD_DAYS, 9) })], now);
    expect(across.spans).toEqual([[on(4 + AHEAD_DAYS, 20), across.to]]);
    // One that is under way is still in it.
    expect(spans([mine("on", { start: on(5, 8), end: on(5, 10) })])).toEqual([[on(5, 8), on(5, 10)]]);
  });

  it("a whole day is the day on its owner's clock, for a reader anywhere", () => {
    const told = inZone("Asia/Kolkata", () => {
      const at = (d: number) => new Date(2024, 1, d).getTime();
      return busyTimes([mine("off", { start: at(7), end: at(8) })], at(5));
    });
    expect(told.spans).toEqual([[Date.UTC(2024, 1, 6, 18, 30), Date.UTC(2024, 1, 7, 18, 30)]]);
    const read = inZone("America/New_York", () => readBusy([{ id: busyId("device-1", "u2"), by: "u2", value: told }], { own: null, me, names: new Map([["u2", "Asha"]]), now: Date.UTC(2024, 1, 5) }));
    expect(read[0]?.spans).toEqual([{ start: Date.UTC(2024, 1, 6, 18, 30), end: Date.UTC(2024, 1, 7, 18, 30) }]);
  });

  it("a series keeps its hour when the clocks change", () => {
    const [before, after] = inZone("America/New_York", () => {
      const at = (d: number, h: number) => new Date(2024, 2, d, h).getTime();
      const s = busyTimes([mine("w", { start: at(4, 9), end: at(4, 10), repeat: "daily" })], at(9, 0)).spans;
      return [s[0], s[2]];
    });
    // Saturday 9 March and Monday 11 March: nine in the morning on both, an hour apart in UTC.
    expect(before?.[0]).toBe(Date.UTC(2024, 2, 9, 14));
    expect(after?.[0]).toBe(Date.UTC(2024, 2, 11, 13));
  });

  it("stays bounded without leaving a busy time out", () => {
    // An hour on, an hour off, day and night for four weeks: more than an entry holds.
    const many = Array.from({ length: 12 }, (_, i) => mine(`h${i}`, { start: on(5, i * 2), end: on(5, i * 2 + 1), repeat: "daily" }));
    const more = many.concat(Array.from({ length: 12 }, (_, i) => mine(`q${i}`, { start: on(5, i * 2 + 1, 30), end: on(5, i * 2 + 1, 31), repeat: "daily" })));
    const told = busyTimes(more, on(5, 0));
    expect(told.spans.length).toBeLessThanOrEqual(SPANS_MAX);
    expect(busyProblem(told)).toBeNull();
    for (const day of [5, 20]) for (let h = 0; h < 24; h += 2) expect(told.spans.some(([s, e]) => s <= on(day, h) && e >= on(day, h + 1))).toBe(true);
  });

  it("leaves out an event it could not draw", () => {
    expect(spans([mine("bad", { start: Number.NaN }), mine("back", { start: on(5, 12), end: on(5, 11) })])).toEqual([]);
  });

  it("is refused when it holds anything but times, or times that make no sense", () => {
    const good = { to: on(9, 0), spans: [[on(5, 10), on(5, 11)]] };
    expect(validBusy("x", good)).toBeNull();
    for (const bad of [
      null, [], "x", { ...good, title: "Therapy" }, { spans: good.spans }, { to: good.to }, { to: 1.5, spans: [] }, { to: good.to, spans: [[1]] }, { to: good.to, spans: [["a", "b"]] },
      { to: good.to, spans: [[on(5, 11), on(5, 10)]] }, { to: good.to, spans: [[on(5, 10), on(10, 0)]] }, { to: good.to, spans: [[on(5, 12), on(5, 13)], [on(5, 10), on(5, 11)]] },
      { to: good.to, spans: [[on(5, 10), on(5, 11), "Therapy"]] }, { to: 1e9, spans: Array.from({ length: SPANS_MAX + 1 }, (_, i) => [i * 2, i * 2 + 1]) },
    ]) expect(busyProblem(bad), JSON.stringify(bad)?.slice(0, 80)).toBeTruthy();
  });
});

describe("when it is written again", () => {
  it("not because time went by, but for a change or a new day", () => {
    const events = [mine("a", { start: on(5, 10), end: on(5, 11) }), mine("b", { start: on(5, 14), end: on(5, 15) })];
    const stored = busyTimes(events, now);
    expect(isCurrent(stored, busyTimes(events, on(5, 12)), on(5, 12))).toBe(true);
    // A new title, or another event inside a busy time, is no news to anyone.
    expect(isCurrent(stored, busyTimes([...events, mine("c", { title: "Other", start: on(5, 10, 15), end: on(5, 10, 30) })], now), now)).toBe(true);
    expect(isCurrent(stored, busyTimes(events.slice(1), now), now)).toBe(false);
    expect(isCurrent(stored, busyTimes(events, on(6, 0)), on(6, 0))).toBe(false);
    expect(isCurrent({ spans: "bad" }, busyTimes(events, now), now)).toBe(false);
  });
});

const entry = (device: string, by: string, value: unknown, at?: number, writer = by): BusyEntry => ({ id: busyId(device, by), by: writer, value, ...(at === undefined ? {} : { at }) });
const times = (...s: [number, number][]) => ({ to: on(33, 0), spans: s });
const read = (entries: BusyEntry[], own: string | null = null, at = now) => readBusy(entries, { own, me, names: new Map([["u2", "Asha"], ["u3", "Ben"]]), now: at });

describe("what is read", () => {
  it("joins the computers of one person and leaves this computer's own out", () => {
    const got = read([
      entry("laptop-1", "u2", times([on(5, 10), on(5, 11)]), 1), entry("desktop1", "u2", times([on(5, 10, 30), on(5, 12)], [on(6, 9), on(6, 10)]), 2),
      entry("my-own-1", "u1", times([on(5, 8), on(5, 12)])), entry("my-other", "u1", times([on(5, 15), on(5, 16)])),
    ], busyId("my-own-1", "u1"));
    expect(got.map((b) => [b.person.name, b.spans, b.at])).toEqual([
      ["Asha", [{ start: on(5, 10), end: on(5, 12) }, { start: on(6, 9), end: on(6, 10) }], 2],
      ["Rico", [{ start: on(5, 15), end: on(5, 16) }], now],
    ]);
  });

  it("believes the writer the Portal names, never the id", () => {
    expect(read([entry("forged-1", "u2", times([on(5, 10), on(5, 11)]), 1, "u3")])).toEqual([]);
    expect(read([{ id: "u2", by: "u2", value: times() }, { id: "~u2", by: "u2", value: times() }, { id: "x~", by: "", value: times() }])).toEqual([]);
  });

  it("drops the past, an entry that has run out, and anything malformed", () => {
    expect(read([entry("laptop-1", "u2", times([on(5, 7), on(5, 8)], [on(5, 8), on(5, 10)]))])[0]?.spans).toEqual([{ start: on(5, 8), end: on(5, 10) }]);
    expect(read([entry("laptop-1", "u2", { to: on(5, 8), spans: [] })])).toEqual([]);
    expect(read([entry("laptop-1", "u2", { ...times(), title: "Therapy" }), entry("laptop-2", "u3", "busy")])).toEqual([]);
  });

  it("finds one person's entries, and those of computers they no longer use", () => {
    const old = now - (KEEP_DAYS + 1) * DAY;
    const all = [entry("laptop-1", "u1", times(), old), entry("desktop1", "u1", times(), old), entry("tablet-1", "u1", times(), now), entry("laptop-9", "u2", times(), old), entry("forged-1", "u1", times(), old, "u2")];
    expect(entriesOf(all, "u1").map((e) => e.id)).toEqual(["laptop-1~u1", "desktop1~u1", "tablet-1~u1"]);
    expect(staleBusy(all, "u1", busyId("desktop1", "u1"), now)).toEqual(["laptop-1~u1"]);
  });

  it("knows its own word from anything else that may stand in storage", () => {
    expect(readDevice("9b2f0c1e-0000-4000-8000-000000000000")).toBeTruthy();
    for (const bad of [undefined, null, 4, "", "short", "a~b~c~d~e", "x".repeat(65)]) expect(readDevice(bad)).toBeNull();
  });
});

describe("in words", () => {
  const share = (person: typeof me, o: Partial<SharedBusy> = {}): SharedBusy => ({ person, spans: [], to: on(33, 0), at: now, ...o });
  it("names who shares, by the name the page uses for them", () => {
    const typed = { id: "name:asha", name: "asha" };
    expect(busyOf([share(asha)], [typed])).toHaveLength(1);
    expect(sharersSaid([share(asha)], [me, typed], me)).toBe("the busy times asha shares");
    expect(sharersSaid([share(asha), share(ben)], [me, asha, ben], me)).toBe("the busy times Asha and Ben share");
    expect(sharersSaid([share(me)], [me, asha], me)).toBe("");
    const crowd = Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
    expect(sharersSaid(crowd.map((p) => share(p)), crowd, me)).toBe("the busy times P0, P1 and 4 others share");
  });
  it("says when they are old, and when they end before the time spoken of", () => {
    expect(busyCaveats([share(asha)], [me, asha], me, now, on(6, 0))).toBe("");
    expect(busyCaveats([share(asha, { at: now - 4 * DAY })], [me, asha], me, now, on(6, 0))).toBe("The busy times of Asha were last updated more than 3 days ago.");
    expect(busyCaveats([share(asha, { to: on(7, 0) })], [me, asha], me, now, on(9, 0))).toMatch(/^Busy times are shared only up to .*6\.$/);
    // Someone who shares but is not on the event says nothing about it.
    expect(busyCaveats([share(ben, { at: 0, to: on(5, 10) })], [me, asha], me, now, on(9, 0))).toBe("");
  });
});

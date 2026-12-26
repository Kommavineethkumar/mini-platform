import { describe, expect, it } from "vitest";
import {
  axisOf, blocksOf, clashWords, clashesOf, eventWords, hold, hourMarks, lanesOf, mergedRows, overlapWords, placesOf, readDay, readDue, worthShowing,
  type Held, type Place, type Reading,
} from "./acrossDay";

// Thursday 24 December 2026, 11:20.
const at = (h: number, m = 0) => new Date(2026, 11, 24, h, m).getTime();
const NOW = at(11, 20), TODAY = "2026-12-24";
const plain = (s: string) => s.replace(/\s/g, " ");
const ev = (title: string, from: string, to: string, more: object = {}) => ({ id: `e-${title}`, title, start: `${TODAY}T${from}`, end: `${TODAY}T${to}`, day: TODAY, ...more });
const answer = (...events: unknown[]) => ({ events, now: "", truncated: false });
const place = (name: string, here = false): Place => ({ key: `${name}|`, name, here, context: { workspace: name } });
const HOME = place("Personal", true), ACME = place("Acme");
const day = (...events: object[]): Reading => ({ events: readDay(answer(...events), NOW), tasks: 0 });
const lanes = (mine: Reading, team: Reading, now = NOW) => lanesOf([HOME, ACME], new Map([[HOME.key, hold(undefined, mine, TODAY)], [ACME.key, hold(undefined, team, TODAY)]]), now, TODAY);

describe("which workspaces", () => {
  const tree = (n: number) => ({ active: { account: "a", org: "o", workspace: "a/w1", project: "p" }, local: [{ id: "local:me", name: "Personal" }], accounts: [{ id: "a", orgs: [{ id: "o", workspaces: Array.from({ length: n }, (_, i) => ({ id: `a/w${i}`, name: `Team ${i}` })) }] }] }) as never;
  it("the one in front first, in its project, then the switcher's order, six at most", () => {
    const { places, more } = placesOf(tree(8), { account: "a", org: "o", workspace: "a/w1", project: "p" });
    expect(places.map((p) => p.name)).toEqual(["Team 1", "Personal", "Team 0", "Team 2", "Team 3", "Team 4"]);
    expect(places[0]).toMatchObject({ here: true, context: { workspace: "a/w1", project: "p" } });
    expect(more).toBe(3);
    expect(placesOf(null, null)).toEqual({ places: [], more: 0 });
  });
});

describe("what the apps answer", () => {
  it("keeps today's events that are the person's, cleans their words, and never names a private one", () => {
    const got = readDay(answer(ev("Late\n\u202etitle", "15:00", "16:00"), ev("Secret", "13:00", "14:00", { busy: true }), ev("Not mine", "12:00", "13:00", { yours: false }), { ...ev("Trip", "00:00", "00:00"), end: "2026-12-25T00:00" },
      { ...ev("Old", "09:00", "10:00"), start: "2026-12-23T09:00", end: "2026-12-23T10:00" }, { title: "No time" }, null, ev("Backwards", "15:00", "14:00")), NOW);
    expect(got).toMatchObject({ partial: false, events: [{ title: "Trip", allDay: true }, { title: "Busy", id: "" }, { title: "Late title", start: at(15), end: at(16), allDay: false }] });
    expect(JSON.stringify(got)).not.toContain("Secret");
  });
  it("an answer with a problem, or that does not read, is no answer", () => {
    for (const bad of [null, "x", {}, { events: "none" }, { ...answer(), problem: "Mini is locked." }]) expect(readDay(bad, NOW)).toBe("failed");
    expect(readDue({}, TODAY)).toBe("failed");
  });
  it("counts open tasks due today or late, by what Board calls done", () => {
    const task = (due: string | null, columnId?: string) => ({ id: "t", due, columnId }), columns = [{ id: "todo" }, { id: "review" }, { id: "done" }];
    const tasks = [task(TODAY, "todo"), task("2026-12-01", "review"), task(TODAY, "done"), task("2026-12-25", "todo"), task(null, "todo"), task(TODAY), task("soon", "todo")];
    expect(readDue({ board: { columns }, tasks }, TODAY)).toBe(2);
    expect(readDue({ board: { columns, doneColumn: "review" }, tasks }, TODAY)).toBe(2);
    expect(readDue({ tasks }, TODAY)).toBe(0); // which column is done is not known, so nothing is claimed
  });
});

describe("a workspace that did not answer", () => {
  const first = hold(undefined, { ...day(ev("Review", "15:00", "16:00")), tasks: 2 }, TODAY);
  const lane = (h: Held) => lanesOf([ACME], new Map([[ACME.key, h]]), NOW, TODAY)[0];
  it("keeps what it last said and says so, and is never free", () => {
    expect(lane(hold(first, { events: "failed", tasks: "failed" }, TODAY))).toMatchObject({ tasks: 2, events: [{ title: "Review" }], note: "Couldn't be read just now", sure: false });
    expect(lane(hold(undefined, { events: "failed", tasks: "failed" }, TODAY))).toMatchObject({ events: [], note: "Couldn't be read just now", sure: false });
    expect(lane(hold(first, { events: { events: [], partial: false }, tasks: 0 }, TODAY))).toMatchObject({ events: [], tasks: 0, note: "", sure: true });
  });
  it("does not carry yesterday into today, and a workspace with neither app has no lane", () => {
    expect(hold({ ...first, today: "2026-12-23" }, { events: "failed", tasks: "failed" }, TODAY)).toMatchObject({ events: [], tasks: 0 });
    expect(lanesOf([ACME], new Map([[ACME.key, { ...first, today: "2026-12-23" }]]), NOW, TODAY)).toEqual([]);
    expect(lane(hold(undefined, { events: "none", tasks: "none" }, TODAY))).toBeUndefined();
  });
});

it("is worth showing only with something left in another workspace", () => {
  expect(worthShowing(lanes(day(ev("Dentist", "15:00", "16:00")), day()))).toBe(false);
  expect(worthShowing(lanes(day(), day(ev("Over", "09:00", "10:00"))))).toBe(false);
  expect(worthShowing(lanes(day(), day(ev("Review", "15:00", "16:00"))))).toBe(true);
  expect(worthShowing(lanes(day(), { ...day(), tasks: 1 }))).toBe(true);
});

describe("the line of hours", () => {
  it("runs from this hour to 6 PM or the last event, on the hour, at most to midnight", () => {
    expect(axisOf(lanes(day(), day()), NOW)).toEqual({ from: at(11), to: at(18) });
    expect(axisOf(lanes(day(), day(ev("Dinner", "19:00", "20:30"))), NOW)).toEqual({ from: at(11), to: at(21) });
    expect(axisOf(lanes(day(), day({ ...ev("Night", "22:00", "00:00"), end: "2026-12-25T02:00" })), NOW).to).toBe(at(24));
    expect(axisOf([], at(23, 30))).toEqual({ from: at(23), to: at(24) });
  });
  it("names every hour, or every second or third when they would touch", () => {
    const a = { from: at(11), to: at(18) }, hours = (px: number) => hourMarks(a, px, 50).map((h) => new Date(h).getHours());
    expect([hours(700), hours(200), hours(120)]).toEqual([[11, 12, 13, 14, 15, 16, 17], [11, 13, 15, 17], [11, 14, 17]]);
  });
  it("places blocks by their times, wide enough to press, and never on each other", () => {
    const a = { from: at(11), to: at(21) }, events = lanes(day(ev("Long", "10:00", "13:00"), ev("Short", "12:00", "12:05"), ev("Next", "13:00", "14:00"), ev("End", "20:55", "21:00")), day())[0]?.events ?? [];
    const blocks = blocksOf(events, a, 0.05);
    expect(blocks.map((b) => [b.event.title, +b.x.toFixed(2), +b.w.toFixed(2), +b.room.toFixed(2), b.line])).toEqual([["Long", 0, 0.2, 0.2, 0], ["Short", 0.1, 0.05, 0.9, 1], ["Next", 0.2, 0.1, 0.75, 0], ["End", 0.95, 0.05, 0.05, 0]]);
  });
});

describe("clashes", () => {
  const two = lanes(day(ev("Dentist", "15:00", "15:30"), ev("Call", "15:00", "16:00")), day(ev("Design review", "15:00", "16:00")));
  it("are events of different workspaces, five minutes or more together, from now on", () => {
    expect(clashesOf(two, NOW).map((c) => [c.a.event.title, c.b.event.title])).toEqual([["Dentist", "Design review"], ["Call", "Design review"]]);
    expect(clashesOf(lanes(day(ev("A", "14:00", "15:04")), day(ev("B", "15:00", "16:00"))), NOW)).toEqual([]);
    expect(clashesOf(lanes(day(ev("A", "14:00", "15:05")), day(ev("B", "15:00", "16:00"))), NOW)).toHaveLength(1);
    expect(clashesOf(two, at(15, 27)).map((c) => c.a.event.title)).toEqual(["Call"]);
  });
  it("are said in plain words", () => {
    const [first] = clashesOf(two, NOW), [part] = clashesOf(lanes(day(ev("Dentist", "15:30", "16:30")), day(ev("Design review", "15:00", "16:00"))), NOW);
    expect(first && plain(clashWords(first, NOW))).toBe("Dentist in Personal and Design review in Acme are both at 3:00 PM.");
    expect(part && plain(clashWords(part, NOW))).toBe("Design review in Acme and Dentist in Personal overlap from 3:30 PM to 4:00 PM.");
    expect(part && plain(clashWords(part, at(15, 40)))).toBe("Design review in Acme and Dentist in Personal overlap until 4:00 PM.");
    const review = two[1]?.events[0];
    if (!review) throw new Error("no review");
    expect(overlapWords(review, clashesOf(two, NOW))).toBe("Overlaps with Dentist in Personal and 1 more");
    expect(plain(eventWords(review, "Acme", ""))).toBe("Design review, 3:00 PM to 4:00 PM, Acme");
  });
});

it("one list for a narrow pane: all day first, then by the clock", () => {
  const all = lanes(day(ev("Dentist", "15:00", "16:00")), day(ev("Lunch", "12:00", "13:00"), { ...ev("Fair", "00:00", "00:00"), end: "2026-12-25T00:00" }));
  expect(mergedRows(all).map((r) => `${r.event.title} ${r.lane.place.name}`)).toEqual(["Fair Acme", "Lunch Acme", "Dentist Personal"]);
});

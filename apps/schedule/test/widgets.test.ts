import { describe, expect, it } from "vitest";
import { KIND_ICON, type Person, type ScheduleEvent, type Stored } from "../src/model";
import { APP_ID, MAX_ROWS, glanceOf, isPersonalContext, nextWidget, scheduleRooms, storedEvents } from "../src/widgets";

// February 2024 in local time: the 5th is a Monday.
const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const rico: Person = { id: "u1", name: "Rico" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Standup", kind: "meeting", start: at(5, 9), end: at(5, 10), host: rico, attendees: [], ...o });
const stored = (id: string, o: Partial<ScheduleEvent> = {}, isPrivate = false): Stored => ({ id, value: event(o), private: isPrivate, readOnly: true });

const PERSONAL = "collab/v1/p/schedule";
const ONLY_ME = "collab/v1/p/schedule-private";
const TEAM = "collab/v1/t/w:acc/org/ws1/schedule";
const PROJECT = "collab/v1/t/j:acc/org/ws1/pr1/schedule";
const keys = [
  `${PERSONAL}/meta`, `${PERSONAL}/e/a`, `${ONLY_ME}/e/b`, `${ONLY_ME}/a/order`,
  `${TEAM}/e/c`, `${TEAM}/e/d`, `${PROJECT}/e/e`,
  "collab/v1/t/w:acc/org/ws2/schedule/e/f", "collab/v1/p/canvas/e/x", "collab/v1/t/w:acc/org/ws1/canvas/e/y", "schedule:show",
];

describe("scheduleRooms", () => {
  it("tells a personal workspace from a team's", () => {
    expect(isPersonalContext({ workspace: "local:home" })).toBe(true);
    expect(isPersonalContext({ account: "acc", workspace: "" })).toBe(true);
    expect(isPersonalContext({ workspace: "ws1" })).toBe(true);
    expect(isPersonalContext({ account: "acc", workspace: "ws1" })).toBe(false);
  });

  it("reads a personal workspace's own schedule and the Only me events, all as private", () => {
    expect(scheduleRooms(keys, { workspace: "local:home" })).toEqual([{ prefix: PERSONAL, private: true }, { prefix: ONLY_ME, private: true }]);
  });

  it("reads the cache of the team workspace the person is in, and their Only me events", () => {
    expect(scheduleRooms(keys, { account: "acc", workspace: "ws1" })).toEqual([{ prefix: ONLY_ME, private: true }, { prefix: TEAM, private: false }]);
    expect(scheduleRooms(keys, { account: "acc", workspace: "org/ws1" })).toEqual([{ prefix: ONLY_ME, private: true }, { prefix: TEAM, private: false }]);
  });

  it("reads the project's schedule, not its workspace's, when the person is in a project", () => {
    expect(scheduleRooms(keys, { account: "acc", workspace: "ws1", project: "pr1" })).toEqual([{ prefix: ONLY_ME, private: true }, { prefix: PROJECT, private: false }]);
    expect(scheduleRooms(keys, { account: "acc", workspace: "ws1", project: "pr2" })).toEqual([{ prefix: ONLY_ME, private: true }]);
  });

  it("reads nothing of a workspace the person is not in", () => {
    expect(scheduleRooms(keys, { account: "acc", workspace: "ws3" })).toEqual([{ prefix: ONLY_ME, private: true }]);
    expect(scheduleRooms([], { account: "acc", workspace: "ws1" })).toEqual([]);
  });
});

describe("storedEvents", () => {
  it("keeps the events and drops deleted entries and anything it could not draw", () => {
    const out = storedEvents([
      { id: "a", record: { value: event({ title: "Kept" }), seq: 3 } },
      { id: "b", record: { tomb: true, seq: 4 } },
      { id: "c", record: { value: event({ title: "Deleted" }), tomb: true } },
      { id: "d", record: { value: { title: "Half an event" } } },
      { id: "e", record: null },
      { id: "f", record: "junk" },
    ], true);
    expect(out).toEqual([{ id: "a", value: event({ title: "Kept" }), private: true, readOnly: true }]);
  });
});

describe("glanceOf", () => {
  const now = at(5, 9);
  it("says how soon the next thing is, never what it is", () => {
    expect(glanceOf(undefined, now).text).toBe("Clear");
    expect(glanceOf({ start: at(5, 8, 30), end: at(5, 9, 30) }, now).text).toBe("Live now");
    expect(glanceOf({ start: at(5, 9, 0) + 20_000, end: at(5, 10) }, now).text).toBe("Next in 1 min");
    expect(glanceOf({ start: at(5, 9, 30), end: at(5, 10) }, now).text).toBe("Next in 30 min");
    expect(glanceOf({ start: at(5, 12), end: at(5, 13) }, now).text).toBe("Next in 3 h");
    expect(glanceOf({ start: at(6, 10), end: at(6, 11) }, now).text).toBe("Next tomorrow");
    expect(glanceOf({ start: at(8, 10), end: at(8, 11) }, now).text).toBe("Next thu");
  });
});

describe("nextWidget", () => {
  it("is empty, with a way in, when nothing is coming up", () => {
    const w = nextWidget([stored("old", { start: at(4, 9), end: at(4, 10) })], at(5, 8));
    expect(w).toMatchObject({ kind: "empty", title: "Up next", updatedAt: at(5, 8), glance: { text: "Clear" } });
    expect(w.empty!.text).toContain("Nothing coming up");
    expect(w.items).toBeUndefined();
  });

  it("lists what comes next from every room, soonest first, and marks what is private", () => {
    const w = nextWidget([
      stored("journal", { title: "Journal", start: at(4, 12), end: at(4, 12, 30), repeat: "daily" }, true),
      stored("review", { title: "Design review", kind: "review" }),
      stored("old", { start: at(4, 9), end: at(4, 10) }),
    ], at(5, 8));
    expect(w.kind).toBe("timeline");
    expect(w.items!.map((i) => [i.id, i.title, i.subtitle, i.time, i.private])).toEqual([
      ["review", "Design review", "Review", at(5, 9), false],
      ["me:journal@2024-02-05", "Journal", "Meeting · Repeats", at(5, 12), true],
      ["me:journal@2024-02-06", "Journal", "Meeting · Repeats", at(6, 12), true],
      ["me:journal@2024-02-07", "Journal", "Meeting · Repeats", at(7, 12), true],
    ]);
    expect(w.items).toHaveLength(MAX_ROWS);
    expect(w.items![0]).toMatchObject({ icon: KIND_ICON.review, open: { app: APP_ID, view: "main" } });
    expect(w.footer).toEqual({ text: "Open Schedule", open: { app: APP_ID, view: "main" } });
    expect(w.glance.text).toBe("Next in 1 h");
  });

  it("says what is running now and what is held live in Mini", () => {
    const w = nextWidget([stored("jam", { title: "Offsite ideas", kind: "brainstorm", live: true })], at(5, 9, 30));
    expect(w.items![0]!.subtitle).toBe("Live now · Live in Mini · Brainstorm");
    expect(w.glance.text).toBe("Live now");
  });

  it("does not look further ahead than a month", () => {
    expect(nextWidget([stored("far", { start: new Date(2024, 3, 1, 9).getTime(), end: new Date(2024, 3, 1, 10).getTime() })], at(5, 8)).kind).toBe("empty");
  });
});

import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { checkWidgetData } from "@mini/sdk";
import { collabScopeKey } from "@mini/types";
import { JOIN_ACTION } from "../src/joinAction";
import { KIND_ICON, type Person, type ScheduleEvent, type Stored } from "../src/model";
import { APP_ID, MAX_ROWS, glanceOf, islandsWidget, isPersonalContext, nextWidget, scheduleRooms, storedEvents } from "../src/widgets";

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
    expect(scheduleRooms(keys, { account: "acc", org: "org", workspace: "ws1" })).toEqual([{ prefix: ONLY_ME, private: true }, { prefix: TEAM, private: false }]);
    expect(scheduleRooms(keys, { account: "acc", workspace: "ws1" })).toEqual([{ prefix: ONLY_ME, private: true }]);
  });

  it("reads the project's schedule, not its workspace's, when the person is in a project", () => {
    expect(scheduleRooms(keys, { account: "acc", org: "org", workspace: "ws1", project: "pr1" })).toEqual([{ prefix: ONLY_ME, private: true }, { prefix: PROJECT, private: false }]);
    expect(scheduleRooms(keys, { account: "acc", org: "org", workspace: "ws1", project: "pr2" })).toEqual([{ prefix: ONLY_ME, private: true }]);
  });

  it("uses the same qualified workspace ID as the room writer", () => {
    const context = { account: "acc", org: "org", workspace: "org/ws1" };
    const scope = collabScopeKey("workspace", { account: context.account, orgId: context.org, workspaceId: context.workspace });
    const exact = `collab/v1/t/${scope}/schedule`;
    expect(scheduleRooms([...keys, `${exact}/e/review`], context)).toEqual([
      { prefix: ONLY_ME, private: true }, { prefix: exact, private: false },
    ]);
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
    expect(glanceOf({ start: at(8, 10), end: at(8, 11) }, now).text).toBe("Next on Thursday");
    expect(glanceOf({ start: at(5, 10) + 14 * 86_400_000, end: at(5, 11) + 14 * 86_400_000 }, now).text).toMatch(/^Next on \d+ [A-Z][a-z]{2}$/);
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
      ["me:journal@2024-02-05", "Journal", "2 h gap", at(5, 12), true],
      ["me:journal@2024-02-06", "Journal", "Meeting · Repeats", at(6, 12), true],
      ["me:journal@2024-02-07", "Journal", "Meeting · Repeats", at(7, 12), true],
    ]);
    expect(w.items).toHaveLength(MAX_ROWS);
    // A row opens that very event, on the day the row is about.
    expect(w.items![0]).toMatchObject({ icon: KIND_ICON.review, open: { app: APP_ID, view: "main", params: { eventId: "review", day: expect.any(String) } } });
    expect(w.items?.[2]?.open.params).toEqual({ eventId: "journal", day: "2024-02-06" });
    // Rows open Schedule and the figure is the time to the first one, so there is no line under the list.
    expect(w).toMatchObject({ value: 60, subtitle: "min to go", glance: { text: "Next in 1 h" } });
    expect(w.footer).toBeUndefined();
    expect(checkWidgetData(w)).toBeNull();
  });

  const figure = (now: number, ...events: Stored[]) => { const w = nextWidget(events, now); return `${w.value} ${w.subtitle}`; };
  const talk = (id: string, start: number, end: number) => stored(id, { start, end });

  it("gives Mini the time the figure counts down to, to the start and then to the end, while that is in minutes", () => {
    const end = (now: number, ...events: Stored[]) => nextWidget(events, now).endsAt;
    const a = talk("a", at(5, 10), at(5, 11));
    expect(end(at(5, 9, 35), a)).toBe(at(5, 10));
    expect(end(at(5, 10, 40), a)).toBe(at(5, 11));
    expect(end(at(5, 7), a)).toBeUndefined();
    expect(checkWidgetData(nextWidget([a], at(5, 9, 35)))).toBeNull();
  });

  it("says how long until the next one, or how much is left of the one that is on", () => {
    expect(figure(at(5, 9, 35), talk("a", at(5, 10), at(5, 11)))).toBe("25 min to go");
    expect(figure(at(5, 8, 1), talk("a", at(5, 10), at(5, 11)))).toBe("119 min to go");
    expect(figure(at(5, 7), talk("a", at(5, 10), at(5, 11)))).toBe("3 hours to go");
    expect(figure(at(5, 7), talk("a", at(8, 10), at(8, 11)))).toBe("3 days to go");
    // On now, with nothing after it, or only just begun: how long it goes on. Else the next one is what matters.
    expect(figure(at(5, 10, 40), talk("a", at(5, 10), at(5, 11)))).toBe("20 min left");
    expect(figure(at(5, 10, 5), talk("a", at(5, 10), at(5, 11)), talk("b", at(5, 12), at(5, 13)))).toBe("55 min left");
    expect(figure(at(5, 10, 40), talk("a", at(5, 10), at(5, 11)), talk("b", at(5, 12), at(5, 13)))).toBe("80 min to go");
  });

  it("says the free time between one row and the next of the same day, and when they meet or overlap", () => {
    const w = nextWidget([
      talk("a", at(5, 10), at(5, 11)), talk("b", at(5, 11), at(5, 12)), talk("c", at(5, 11, 30), at(5, 11, 45)), talk("d", at(5, 13, 30), at(5, 14)),
    ], at(5, 9));
    expect((w.items ?? []).map((i) => i.subtitle)).toEqual(["Meeting", "Right after", "Overlaps", "1 h 30 min gap"]);
    expect(nextWidget([talk("a", at(5, 10), at(5, 11)), talk("b", at(6, 10), at(6, 11))], at(5, 9)).items?.[1]?.subtitle).toBe("Meeting");
  });

  it("offers a line to add an event, also when nothing is coming up, for an action the manifest declares", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string; handler: string; sideEffect: string; input: { properties: Record<string, unknown> } }[]; widgets: { preview: unknown }[] };
    const add = nextWidget([], at(5, 8)).add;
    expect(islandsWidget([], at(5, 8)).add).toEqual(add);
    const action = manifest.actions.find((a) => a.id === add.id);
    expect(action).toMatchObject({ handler: "ui", sideEffect: "local" });
    expect(Object.keys(action?.input.properties ?? {})).toEqual([add.field]);
    for (const w of manifest.widgets) expect(checkWidgetData(w.preview)).toBeNull();
  });

  it("says what is running now and what is held live in Mini", () => {
    const w = nextWidget([stored("jam", { title: "Offsite ideas", kind: "brainstorm", live: true })], at(5, 9, 30));
    expect(w.items![0].subtitle).toBe("Live now · Live in Mini · Brainstorm");
    expect(w.glance.text).toBe("Live now");
  });

  it("does not look further ahead than a month", () => {
    expect(nextWidget([stored("far", { start: new Date(2024, 3, 1, 9).getTime(), end: new Date(2024, 3, 1, 10).getTime() })], at(5, 8)).kind).toBe("empty");
  });
});

describe("the Join button on Up next", () => {
  const LINK = "https://meet.example/a";
  const NOW = at(5, 9);
  const call = (id: string, o: Partial<ScheduleEvent> = {}, isPrivate = false) => stored(id, { title: "Board call", link: LINK, start: at(5, 8, 30), end: at(5, 9, 30), ...o }, isPrivate);
  const joins = (w: ReturnType<typeof nextWidget>) => w.actions ?? [];
  // The first row, or a failure: a missing row must not let a "no button" check pass by accident.
  const firstRow = (w: ReturnType<typeof nextWidget>) => {
    const row = w.items?.[0];
    if (!row) throw new Error("The widget has no rows.");
    return row;
  };

  it("gives a live event with an https link a Join button that runs the join action with the stored event id", () => {
    expect(joins(nextWidget([call("call")], NOW))).toEqual([{ id: JOIN_ACTION, label: "Join", icon: "present", input: { id: "call" } }]);
  });

  it("also offers it when the event starts within ten minutes, and none when it starts in more than ten", () => {
    expect(joins(nextWidget([call("call", { start: at(5, 9, 8), end: at(5, 10) })], NOW))).toMatchObject([{ label: "Join" }]);
    expect(joins(nextWidget([call("call", { start: at(5, 9, 30), end: at(5, 10) })], NOW))).toEqual([]);
  });

  it("offers none when the event has no link and no live session, and none for an http link", () => {
    expect(joins(nextWidget([call("a", { link: undefined })], NOW))).toEqual([]);
    expect(joins(nextWidget([call("a", { link: "http://meet.example/a" })], NOW))).toEqual([]);
  });

  it("gives a team event held live in Mini the button, but not an Only me event with the same flag", () => {
    expect(joins(nextWidget([call("team", { link: undefined, live: true })], NOW))).toMatchObject([{ input: { id: "team" } }]);
    expect(joins(nextWidget([call("mine", { link: undefined, live: true }, true)], NOW))).toEqual([]);
  });

  it("draws the ten-minute window the join action uses: a button at exactly ten minutes before the start, none at eleven", () => {
    expect(joins(nextWidget([call("call", { start: at(5, 9, 10), end: at(5, 10) })], NOW))).toMatchObject([{ label: "Join", input: { id: "call" } }]);
    expect(joins(nextWidget([call("call", { start: at(5, 9, 11), end: at(5, 10) })], NOW))).toEqual([]);
  });

  it("shows nothing, and so no button, for an event that is over (the empty widget)", () => {
    // upNext drops an ended event, so this is the empty case, not a row that was refused for being over.
    const w = nextWidget([call("over", { start: at(5, 7), end: at(5, 8) })], at(5, 8, 30));
    expect(w.kind).toBe("empty");
    expect(w.items).toBeUndefined();
    // With another event still on, the ended one is not a row at all, and the button goes to the one that is on.
    const both = nextWidget([call("over", { start: at(5, 7), end: at(5, 8) }), call("on")], NOW);
    expect(both.items).toHaveLength(1);
    expect(joins(both)).toEqual([{ id: JOIN_ACTION, label: "Join", icon: "present", input: { id: "on" } }]);
  });

  it("is one button, for the first row that can be joined, and says so when that is not the first row", () => {
    const two = nextWidget([call("one"), call("two", { start: at(5, 8, 45), end: at(5, 9, 45) })], NOW);
    expect(joins(two).map((a) => [a.label, a.input.id])).toEqual([["Join", "one"]]);
    const second = nextWidget([call("bare", { link: undefined }), call("two", { start: at(5, 8, 45), end: at(5, 9, 45) })], NOW);
    expect((second.items ?? []).map((i) => i.title)).toHaveLength(2);
    expect(joins(second).map((a) => [a.label, a.input.id])).toEqual([["Join next", "two"]]);
  });

  it("keeps an Only me event private with its title, and its action carries only the stored id, never a title or link", () => {
    const w = nextWidget([call("mine", { title: "Therapy" }, true)], NOW);
    const item = firstRow(w);
    expect(item).toMatchObject({ id: "me:mine", title: "Therapy", private: true });
    expect(joins(w)).toEqual([{ id: JOIN_ACTION, label: "Join", icon: "present", input: { id: "mine" } }]);
  });

  it("uses the stored event id for a series occurrence, not the per-occurrence id", () => {
    const w = nextWidget([call("daily", { repeat: "daily" })], NOW);
    expect(firstRow(w).id).toBe("daily@2024-02-05");
    expect(joins(w).map((a) => a.input)).toEqual([{ id: "daily" }]);
  });

  it("is the same on the River lab's islands", () => {
    const w = islandsWidget([call("call", { start: at(5, 8, 30), end: at(5, 9, 30) })], NOW);
    expect(joins(w)).toEqual([{ id: JOIN_ACTION, label: "Join", icon: "present", input: { id: "call" } }]);
    const none = islandsWidget([call("call", { link: undefined })], NOW);
    expect(joins(none)).toEqual([]);
  });

  it("a birthday or a trip is not one of the next two events, and nobody is in it until midnight", () => {
    const trip = stored("trip", { title: "Trip", start: at(4, 0), end: at(7, 0) }), next = stored("n", { title: "Review", start: at(5, 11), end: at(5, 12) });
    const w = islandsWidget([trip, next], NOW);
    expect(w.items?.map((i) => [i.title, i.subtitle])).toEqual([["Review", "2 hours free before the next event"]]);
    expect(islandsWidget([trip], NOW).kind).toBe("empty");
  });

  it("leaves the empty widget and the glance as they were", () => {
    const empty = nextWidget([], NOW);
    expect(empty.items).toBeUndefined();
    expect(joins(empty)).toEqual([]);
    expect(nextWidget([call("call")], NOW).glance.text).toBe("Live now");
  });

  it("can be placed in the menu bar", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { widgets: { id: string; placements: string[] }[] };
    expect(manifest.widgets.find((w) => w.id === "next")?.placements).toEqual(["sidebar", "menubar", "dashboard"]);
  });

  it("uses an action that the manifest declares", () => {
    const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { actions: { id: string }[] };
    const id = joins(nextWidget([call("call")], NOW))[0]?.id;
    expect(manifest.actions.map((a) => a.id)).toContain(id);
  });

  it("is on the widget the worker returns for a live event with a link", async () => {
    const { default: worker } = await import("../src/worker");
    const now = vi.spyOn(Date, "now").mockReturnValue(NOW);
    try {
      const events = { [`${PERSONAL}/e/call`]: { value: event({ title: "Board call", link: LINK, start: at(5, 8, 30), end: at(5, 9, 30) }), seq: 1 } };
      const fixture = {
        context: { workspace: "local:home" }, settings: {}, invoke: async () => undefined, log: () => {},
        cap: async (_c: string, op: string, args: { key?: string }) => op === "list" ? { keys: Object.keys(events) } : { value: (events as Record<string, unknown>)[args.key ?? ""] },
      };
      const shown = await worker["schedule.widget.next.v1"](undefined, fixture as never);
      expect(joins(shown)).toEqual([{ id: JOIN_ACTION, label: "Join", icon: "present", input: { id: "call" } }]);
    } finally { now.mockRestore(); }
  });
});

describe("islandsWidget (the River's compact form)", () => {
  it("shows the next two islands of today and the water before and between them, in words that name no event", () => {
    const w = islandsWidget([
      stored("standup", { title: "Standup", start: at(5, 9), end: at(5, 9, 15) }),
      stored("ping", { title: "Post check-in", start: at(5, 9, 50), end: at(5, 10) }),
      stored("review", { title: "Design review", kind: "review", start: at(5, 10, 15), end: at(5, 11) }),
      stored("oneone", { title: "1:1 with Ama", start: at(5, 11, 30), end: at(5, 12) }, true),
      stored("sync", { title: "Release sync", start: at(5, 16), end: at(5, 17) }),
    ], at(5, 9, 30));
    expect(w).toMatchObject({ kind: "timeline", title: "Next two events", updatedAt: at(5, 9, 30) });
    expect((w.items ?? []).map((i) => [i.id, i.title, i.subtitle, i.time, i.private])).toEqual([
      ["review", "Design review", "45 minutes free before the next event", at(5, 10, 15), false],
      ["me:oneone", "1:1 with Ama", "30 minutes free between them", at(5, 11, 30), true],
    ]);
    // The words stay when rows are hidden, so they never carry a title.
    for (const i of w.items ?? []) for (const t of ["Design review", "1:1 with Ama", "Standup", "Post check-in"]) expect(i.subtitle).not.toContain(t);
    expect(w.items?.[0]).toMatchObject({ icon: KIND_ICON.review, open: { app: APP_ID, view: "main", params: { eventId: expect.any(String), day: expect.any(String) } } });
    expect(w.footer).toBeUndefined();
    expect(w).toMatchObject({ value: 45, subtitle: "min to go", glance: { text: "Next in 45 min" } });
  });

  it("says when nothing is left on today's river, and never counts a check-in or tomorrow as an island", () => {
    const w = islandsWidget([
      stored("ping", { title: "Post check-in", start: at(5, 18), end: at(5, 18, 5) }),
      stored("tomorrow", { title: "Standup", start: at(6, 9), end: at(6, 9, 15) }),
    ], at(5, 17));
    expect(w).toMatchObject({ kind: "empty", title: "Next two events", empty: { text: "Nothing more today. The rest of the day is free." }, glance: { text: "Clear" } });
  });

  it("says when the one island left is the last of the day", () => {
    const w = islandsWidget([stored("sync", { title: "Release sync", start: at(5, 16), end: at(5, 17) })], at(5, 16, 30));
    expect((w.items ?? []).map((i) => i.subtitle)).toEqual(["In an event for 30 minutes more"]);
    expect(w.footer?.text).toBe("Nothing after it today");
    expect(w.glance.text).toBe("Live now");
  });
});

describe("the widget action", () => {
  const ctx = (settings: Record<string, unknown>, events: Record<string, unknown>) => ({
    context: { workspace: "local:home" },
    settings,
    cap: async (_c: string, op: string, args: { key?: string; keys?: string[] }) =>
      op === "list"
        ? { keys: Object.keys(events) }
        : op === "getMany"
          ? { values: Object.fromEntries((args.keys ?? []).filter((k) => k in events).map((k) => [k, events[k]])) }
          : { value: events[args.key ?? ""] },
    invoke: async () => undefined,
    log: () => {},
  });

  it.each([false, true])("shows only this account and organisation in the Schedule widget (River: %s)", async labsRiver => {
    const { default: worker } = await import("../src/worker");
    const start = at(5, 9), now = vi.spyOn(Date, "now").mockReturnValue(at(5, 8));
    const context = { account: "acc", org: "org", workspace: "ws1", ...(labsRiver ? { project: "pr1" } : {}) };
    const prefix = (account: string, org: string) => {
      const scope = collabScopeKey(labsRiver ? "project" : "workspace", {
        account, orgId: org, workspaceId: "ws1", ...(labsRiver ? { projectId: "pr1" } : {}),
      });
      return `collab/v1/t/${scope}/schedule`;
    };
    const saved = (title: string, offset: number) => ({ value: event({ title, start: start + offset, end: start + offset + 20 * 60_000 }), seq: 1 });
    const data = {
      [`${prefix("acc", "org")}/e/review`]: saved("Current team review", 0),
      [`${prefix("different-account", "org")}/e/review`]: saved("Different account fixture", -10 * 60_000),
      [`${prefix("acc", "different-org")}/e/review`]: saved("Different organisation fixture", -5 * 60_000),
      [`${ONLY_ME}/e/reminder`]: saved("Only me reminder", 40 * 60_000),
    };
    const fixture = ctx({ labsRiver }, data);
    const cap = vi.fn(fixture.cap);
    try {
      const shown = await worker["schedule.widget.next.v1"](undefined, { ...fixture, context, cap } as never);
      expect(shown.items?.map(item => [item.title, item.private]), "the widget must use the exact current team room").toEqual([
        ["Current team review", false], ["Only me reminder", true],
      ]);
      const readKeys = cap.mock.calls.flatMap(([, op, args]) =>
        op === "get" ? [args.key] : op === "getMany" ? (args.keys ?? []) : [],
      );
      expect(readKeys.sort()).toEqual([
        `${ONLY_ME}/e/reminder`, `${prefix("acc", "org")}/e/review`,
      ].sort());
      expect(cap.mock.calls.every(([, op]) => op === "list" || op === "get" || op === "getMany")).toBe(true);
    } finally { now.mockRestore(); }
  });

  it("is Up next while the River lab is off, and the next two islands while it is on", async () => {
    const { default: worker } = await import("../src/worker");
    const start = Date.now() + 30 * 60_000;
    const value = event({ title: "Design review", start, end: start + 60 * 60_000 });
    const events = { [`${PERSONAL}/e/review`]: { value, seq: 1 } };
    const off = await worker["schedule.widget.next.v1"](undefined, ctx({}, events) as never);
    expect(off.title).toBe("Up next");
    const on = await worker["schedule.widget.next.v1"](undefined, ctx({ labsRiver: true }, events) as never);
    expect(on.title).toBe("Next two events");
  });
});

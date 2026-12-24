import { describe, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import {
  DEFAULT_SHOWN, boardOverlays, dueMinuteOf, capitalOverlays, focusOverlays, notesOverlays, gatherOverlays, installedApps, isTimed, overlaysOnDay, parseShown, withoutPutHere,
  type OverlayClient, type OverlayItem, type Shown,
} from "../src/overlays";

// February 2024 in local time, as in the other tests.
const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const iso = (ts: number) => new Date(ts).toISOString();
const MIN = 60_000;

const board = {
  board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] },
  tasks: [
    { id: "t1", title: "Ship  it\nnow", due: "2024-02-07", columnId: "todo", column: "To do" },
    { id: "t2", title: "Finished by id", due: "2024-02-07", columnId: "done" },
    { id: "t3", title: "Finished by name", due: "2024-02-07", column: "Done" },
    { id: "t4", title: "No date" },
    { id: "t5", title: "Not a day", due: "2024-02-31" },
    { id: "t6", title: "With a time", due: "2024-02-08T10:00:00Z", column: "Doing" },
    { title: "No id", due: "2024-02-07" },
    "junk",
  ],
};
const digests = { digests: [{ id: "d1", title: "Write spec", startedAt: iso(at(5, 9)), completedAt: iso(at(5, 9, 50)), focusedMin: 45 }] };
const hours = { hours: [{ id: "h1", date: "2024-02-05", startTime: "09:30", intention: "Plan the week", status: "planned" }] };

describe("a Capital hour that is on the schedule itself", () => {
  const [item] = capitalOverlays(hours) ?? [], event = (over: object = {}) => ({ value: { title: "Plan the week", kind: "build" as const, start: at(5, 9, 30), end: at(5, 10, 30), host: { id: "u", name: "U" }, attendees: [], about: { app: "dev.mini.capital", task: "h1", title: "Plan the week" }, ...over } });
  it("is drawn once, as the event, while both are at the same time", () => {
    expect(withoutPutHere([item!], [event()])).toEqual([]);
    // Moved in one of them, for another app, or an event of the person's own: both are drawn.
    expect(withoutPutHere([item!], [event({ start: at(5, 8, 30) })])).toHaveLength(1);
    expect(withoutPutHere([item!], [event({ about: { app: "dev.mini.teamboard", task: "h1", title: "x" } })])).toHaveLength(1);
    expect(withoutPutHere([item!], [event({ about: undefined })])).toHaveLength(1);
  });
});

describe("parseShown", () => {
  it("takes what was remembered and the default for the rest", () => {
    expect(parseShown(undefined)).toEqual(DEFAULT_SHOWN);
    expect(parseShown("nope")).toEqual(DEFAULT_SHOWN);
    expect(parseShown({ board: false, focus: "no", other: true })).toEqual({ board: false, focus: true, capital: true, notes: true });
  });
});

describe("boardOverlays", () => {
  it("shows open tasks with a due date as all-day items that open the task", () => {
    const out = boardOverlays(board)!;
    expect(out.map((i) => i.id)).toEqual(["board:t1", "board:t6"]);
    expect(out[0]).toEqual({ id: "board:t1", source: "board", title: "Ship it now", day: "2024-02-07", detail: "To do", open: { app: "dev.mini.teamboard", view: "main", params: { task: "t1" } } });
    expect(out[1]).toMatchObject({ day: "2024-02-08", detail: "Doing" });
    expect(out.some(isTimed)).toBe(false);
  });

  it("keeps the time of day a due date gives, and reads a date alone or midnight as a date only", () => {
    expect(dueMinuteOf("2024-02-05")).toBeUndefined();
    expect(dueMinuteOf("2024-02-05T15:30")).toBe(15 * 60 + 30);
    expect(dueMinuteOf("2024-02-05 09:05:00")).toBe(9 * 60 + 5);
    expect(dueMinuteOf("2024-02-05T00:00:00")).toBeUndefined();
    expect(dueMinuteOf("2024-02-05T25:00")).toBeUndefined();
    expect(dueMinuteOf("soon")).toBeUndefined();
    // A zone is turned into local time, and kept only while it stays on the same local day as the date written.
    const local = new Date(2024, 1, 5, 14, 45);
    expect(dueMinuteOf(local.toISOString())).toBe(14 * 60 + 45);
    const out = boardOverlays({ tasks: [{ id: "a", title: "Docs", due: "2024-02-05T15:30" }, { id: "b", title: "Bare", due: "2024-02-05" }] }) ?? [];
    expect(out[0]).toMatchObject({ day: "2024-02-05", dueMinute: 15 * 60 + 30 });
    expect(out[1]).not.toHaveProperty("dueMinute");
    // Still a date, not a timed item.
    expect(out.some(isTimed)).toBe(false);
  });

  it("uses the configured completion column instead of dropping work in the last column", () => {
    const columns = [...board.board.columns, { id: "follow-up", name: "Follow-up" }];
    const tasks = [...board.tasks, { id: "t7", title: "Still due", due: "2024-02-07", columnId: "follow-up" }];
    const configured = boardOverlays({ board: { columns, doneColumn: "done" }, tasks });
    expect(configured?.map(i => i.id)).toEqual(["board:t1", "board:t6", "board:t7"]);
    const legacy = boardOverlays({ board: { columns }, tasks });
    expect(legacy?.map(i => i.id)).toEqual(["board:t1", "board:t2", "board:t3", "board:t6"]);
  });

  it("does not confuse a current column ID with the completed column's display name", () => {
    const columns = [{ id: "approved", name: "Finished" }, { id: "finished", name: "Needs follow-up" }];
    const tasks = [
      { id: "t1", title: "Awaiting action", due: "2024-02-07", columnId: "finished", column: "Needs follow-up" },
      { id: "t2", title: "Completed", due: "2024-02-07", columnId: "approved", column: "Finished" },
    ];
    expect(boardOverlays({ board: { columns, doneColumn: "approved" }, tasks })?.map(i => i.id)).toEqual(["board:t1"]);
  });

  it("keeps every dated task when the board has no columns to tell which are finished", () => {
    expect(boardOverlays({ tasks: board.tasks })!.map((i) => i.id)).toEqual(["board:t1", "board:t2", "board:t3", "board:t6"]);
  });

  it("is unavailable, not empty, when the answer is not a board", () => {
    expect(boardOverlays(null)).toBeNull();
    expect(boardOverlays({})).toBeNull();
    expect(boardOverlays({ tasks: "none" })).toBeNull();
    expect(boardOverlays({ tasks: [] })).toEqual([]);
  });
});

describe("focusOverlays", () => {
  it("shows finished sessions at the time they ran", () => {
    expect(focusOverlays(digests)).toEqual([
      { id: "focus:d1", source: "focus", title: "Write spec", day: "2024-02-05", start: at(5, 9), end: at(5, 9, 50), detail: "45 min focused", open: { app: "dev.mini.focus", view: "main" } },
    ]);
  });

  it("gives a session without an end a length it can be seen at, and never one longer than half a day", () => {
    const out = focusOverlays({
      digests: [
        { id: "short", title: "Two minutes", startedAt: iso(at(5, 11)), focusedMin: 2 },
        { id: "plain", title: "No minutes", startedAt: iso(at(5, 13)) },
        { id: "long", title: "Left running", startedAt: iso(at(5, 14)), completedAt: iso(at(7, 14)) },
        { id: "bad", title: "No start", startedAt: "soon" },
        { title: "No id", startedAt: iso(at(5, 9)) },
      ],
    })!;
    expect(out.map((i) => [i.id, (i.end! - i.start!) / MIN, i.detail])).toEqual([
      ["focus:short", 5, "2 min focused"],
      ["focus:plain", 25, "Focus session"],
      ["focus:long", 12 * 60, "Focus session"],
    ]);
  });

  it("adds the session that is running or paused now", () => {
    const session = { title: "Deep work", startedAt: iso(at(5, 15)), endsAt: iso(at(5, 15, 25)) };
    const running = focusOverlays({ digests: [] }, { status: "active", session })!;
    expect(running).toEqual([{ id: "focus:running", source: "focus", title: "Deep work", day: "2024-02-05", start: at(5, 15), end: at(5, 15, 25), detail: "Running now", open: { app: "dev.mini.focus", view: "main" } }]);
    expect(focusOverlays({ digests: [] }, { status: "paused", session })![0]!.detail).toBe("Paused");
    expect(focusOverlays({ digests: [] }, { status: "idle", session })).toEqual([]);
    expect(focusOverlays({ digests: [] }, { status: "active", session: { ...session, endsAt: session.startedAt } })).toEqual([]);
    expect(focusOverlays({ digests: [] }, "junk")).toEqual([]);
  });

  it("is unavailable when the answer has no list of sessions", () => {
    expect(focusOverlays({})).toBeNull();
    expect(focusOverlays(undefined, { status: "active" })).toBeNull();
  });
});

describe("notesOverlays", () => {
  it("puts a dated to-do on its day, all day, and opens its note at the line", () => {
    const out = notesOverlays({ todos: [
      { id: "n1:4", noteId: "n1", note: "Team  offsite", text: "Book the coach", due: "2024-02-05", open: "4:Book the coach 5 Feb" },
      { id: "n1:5", noteId: "n1", note: "Team offsite", text: "No such day", due: "2024-02-31" },
      { id: "n1:6", noteId: "n1", text: "", due: "2024-02-05" }, null, "x",
    ], more: false });
    expect(out).toEqual([{ id: "notes:n1:4", source: "notes", title: "Book the coach", day: "2024-02-05", detail: "Team offsite", open: { app: "dev.mini.notes", view: "main", params: { noteId: "n1", todo: "4:Book the coach 5 Feb" } } }]);
  });
  it("is unavailable, not empty, when the answer is something else", () => {
    expect(notesOverlays({})).toBeNull();
    expect(notesOverlays(null)).toBeNull();
    expect(notesOverlays({ todos: [] })).toEqual([]);
  });
});

describe("capitalOverlays", () => {
  it("shows a planned or closed hour as one hour from its start time", () => {
    const out = capitalOverlays({
      hours: [
        ...hours.hours,
        { id: "h2", date: "2024-02-05", startTime: "14:00", actualActivity: "Wrote the plan", status: "completed" },
        { id: "h3", date: "2024-02-05", startTime: "25:00", intention: "Not a time" },
        { id: "h4", date: "2024-02-31", startTime: "09:00", intention: "Not a day" },
        { id: "h5", date: "2024-02-05", startTime: "09:00" },
      ],
    })!;
    expect(out).toEqual([
      { id: "capital:h1", source: "capital", title: "Plan the week", day: "2024-02-05", start: at(5, 9, 30), end: at(5, 10, 30), detail: "Planned hour", open: { app: "dev.mini.capital", view: "main" } },
      { id: "capital:h2", source: "capital", title: "Wrote the plan", day: "2024-02-05", start: at(5, 14), end: at(5, 15), detail: "Hour closed", open: { app: "dev.mini.capital", view: "main" } },
    ]);
  });

  it("is unavailable when the answer has no list of hours", () => {
    expect(capitalOverlays({})).toBeNull();
    expect(capitalOverlays(null)).toBeNull();
  });
});

describe("installedApps", () => {
  it("lists the apps that are installed and switched on", () => {
    expect(installedApps([{ id: "a" }, { id: "b", enabled: false }, { id: "c", enabled: true }, { id: 3 }, "x", null])).toEqual(new Set(["a", "c"]));
  });

  it("cannot tell from something that is not a list", () => {
    expect(installedApps({ apps: [] })).toBeNull();
    expect(installedApps(undefined)).toBeNull();
  });
});

describe("gatherOverlays", () => {
  const answers: Record<string, unknown> = {
    "teamboard.tasks.list.v1": board,
    "focus.digest.list.v1": digests,
    "focus.session.status.v1": { status: "idle" },
    "capital.hour.list.v1": hours,
  };
  const client = (over: Record<string, unknown> = {}, installed?: OverlayClient["installed"]) => {
    const invoke = vi.fn(async (action: string) => {
      const a = action in over ? over[action] : answers[action];
      if (a instanceof Error) throw a;
      return a;
    });
    return { invoke, ...(installed ? { installed } : {}) } as unknown as OverlayClient & { invoke: typeof invoke };
  };
  const asked = (c: { invoke: { mock: { calls: unknown[][] } } }) => c.invoke.mock.calls.map((call) => call[0]).sort();
  const all: Shown = { board: true, focus: true, capital: true, notes: false };

  it("gathers every source that is shown", async () => {
    const got = await gatherOverlays(client(), all);
    expect(got.state).toEqual({ board: "ok", focus: "ok", capital: "ok", notes: "off" });
    expect(got.items.map((i) => i.id)).toEqual(["board:t1", "board:t6", "focus:d1", "capital:h1"]);
  });

  it("asks nothing of a source that is switched off", async () => {
    const c = client();
    const got = await gatherOverlays(c, { board: false, focus: true, capital: false, notes: false });
    expect(got.state).toEqual({ board: "off", focus: "ok", capital: "off", notes: "off" });
    expect(asked(c)).toEqual(["focus.digest.list.v1", "focus.session.status.v1"]);
  });

  it("asks no app anything when every source is switched off", async () => {
    const c = client();
    const got = await gatherOverlays(c, { board: false, focus: false, capital: false, notes: false });
    expect(got).toEqual({ items: [], state: { board: "off", focus: "off", capital: "off", notes: "off" } });
    expect(c.invoke).not.toHaveBeenCalled();
  });

  it("carries on with the others when one source fails or answers something else", async () => {
    const got = await gatherOverlays(client({ "teamboard.tasks.list.v1": new Error("down"), "capital.hour.list.v1": { nope: true } }), all);
    expect(got.state).toEqual({ board: "unavailable", focus: "ok", capital: "unavailable", notes: "off" });
    expect(got.items.map((i) => i.id)).toEqual(["focus:d1"]);
  });

  it("still shows finished Focus sessions when the running one cannot be read", async () => {
    const got = await gatherOverlays(client({ "focus.session.status.v1": new Error("no such action") }), all);
    expect(got.state.focus).toBe("ok");
    expect(got.items.some((i) => i.id === "focus:d1")).toBe(true);
  });

  it("does not ask an app that is not installed, and says it is missing", async () => {
    const c = client({}, async () => new Set(["dev.mini.focus"]));
    const got = await gatherOverlays(c, all);
    expect(got.state).toEqual({ board: "missing", focus: "ok", capital: "missing", notes: "missing" });
    expect(asked(c)).toEqual(["focus.digest.list.v1", "focus.session.status.v1"]);
  });

  it("says an app is missing whether or not its dates were switched on", async () => {
    const c = client({ "focus.digest.list.v1": new Error("down") }, async () => new Set(["dev.mini.focus", "dev.mini.capital"]));
    const got = await gatherOverlays(c, { board: false, focus: true, capital: false, notes: false });
    expect(got.state).toEqual({ board: "missing", focus: "unavailable", capital: "off", notes: "missing" });
  });

  it("asks every app when it cannot be told which are installed", async () => {
    for (const installed of [
      async () => null,
      async () => { throw new Error("offline"); },
      async () => { throw new MiniApiError("forbidden", "An unrelated inventory refusal", 403); },
    ]) {
      const c = client({}, installed);
      expect((await gatherOverlays(c, all)).state).toEqual({ board: "ok", focus: "ok", capital: "ok", notes: "off" });
      expect(asked(c)).toHaveLength(4);
    }
  });

  it.each(["capability_not_granted", "capability_not_declared"] as const)("does not try the optional actions after inventory says %s", async (code) => {
    const c = client({}, async () => { throw new MiniApiError(code, "Schedule cannot list apps", 403); });
    expect(await gatherOverlays(c, all)).toEqual({
      items: [], state: { board: "access-denied", focus: "access-denied", capital: "access-denied", notes: "access-denied" },
    });
    expect(c.invoke).not.toHaveBeenCalled();
  });
});

describe("overlaysOnDay", () => {
  const item = (o: Partial<OverlayItem>): OverlayItem => ({ id: "x", source: "board", title: "x", day: "2024-02-05", open: { app: "a", view: "main" }, ...o });

  it("puts a dated item on its day and a timed one on every day it runs into", () => {
    const due = item({ id: "due" });
    const late = item({ id: "late", source: "focus", start: at(5, 23), end: at(6, 1) });
    const other = item({ id: "other", day: "2024-02-07" });
    const items = [due, late, other];
    expect(overlaysOnDay(items, at(5, 0))).toEqual({ allDay: [due], timed: [late] });
    expect(overlaysOnDay(items, at(6, 0))).toEqual({ allDay: [], timed: [late] });
    expect(overlaysOnDay(items, at(7, 0))).toEqual({ allDay: [other], timed: [] });
    expect(overlaysOnDay(items, at(8, 0))).toEqual({ allDay: [], timed: [] });
  });
});

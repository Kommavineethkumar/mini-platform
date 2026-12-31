import { describe, expect, it, vi } from "vitest";
import { slimTask, type Task } from "../../teamboard/src/core";
import { listEvents } from "../../schedule/src/agentEvents";
import type { Stored } from "../../schedule/src/model";
import type { Row } from "../src/core";
import { hourSuggestion, withSuggestion } from "../src/day/closing";
import { dueWords, inTheWay, matchTasks } from "../src/day/planning";
import { type BoardTask, readBoard, readEvents } from "../src/day/read";
import { ask, askEvents, askFocus, askTasks, type DaySources } from "../src/day/sources";
import { freeTime } from "../src/planTimes";

vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:one" } } }));

const DAY = "2026-03-10";
const ms = (time: string, day = DAY) => new Date(`${day}T${time}:00`).getTime();
const hour = (startTime: string, over: Partial<Row> = {}): Row => ({ id: `h-${startTime}`, date: DAY, startTime, intention: "Launch plan", status: "planned", ...over });
const event = (title: string, start: string, end: string, over: Partial<Stored> = {}): Stored =>
  ({ id: title, private: false, readOnly: false, value: { title, kind: "meeting", start: ms(start), end: ms(end), host: { id: "1", name: "Host" }, attendees: [] }, ...over }) as Stored;
/** What Schedule really answers for these events. */
const schedule = (...events: Stored[]) => listEvents(events, { from: DAY, to: DAY, limit: 100 }, ms("08:00"), { includePrivate: false, incomplete: false });
const board = (tasks: unknown[], over = {}) => ({ board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], ...over }, tasks });
const block = (title: string, completedAt: string, focusedMin: number, over = {}) => ({ id: completedAt, title, startedAt: "", completedAt: new Date(ms(completedAt)).toISOString(), focusedMin, ...over });

describe("the next open hour", () => {
  const events = readEvents(schedule(event("Design review", "10:00", "10:45"), event("Lunch", "12:30", "13:00"))), now = new Date(ms("09:10"));
  it("steps over an event and Capital's own hours", () => {
    expect(freeTime([], DAY, now, { events })).toBe("11:00");
    expect(freeTime([hour("11:00")], DAY, now, { events })).toBe("13:00");
    expect(freeTime([hour("11:00")], DAY, now, { events, except: "h-11:00" })).toBe("11:00");
    expect(freeTime([], "2026-03-11", now, { events })).toBe("09:00");
  });
  it("looks on from a chosen time, and never at one that is over today", () => {
    expect(freeTime([], DAY, now, { events, from: "11:30" })).toBe("13:00");
    expect(freeTime([], DAY, now, { events, from: "07:00" })).toBe("11:00");
    expect(freeTime([], "2026-03-11", now, { events, from: "07:00" })).toBe("07:00");
  });
  it("has none when events fill the rest of the day", () => {
    expect(freeTime([], DAY, now, { events: readEvents(schedule(event("Offsite", "09:00", "23:59"))) })).toBeNull();
  });
});

describe("what is in the way", () => {
  const way = (time: string, out: unknown, hours: Row[] = []) => inTheWay({ date: DAY, time, hours, events: readEvents(out) }).replace(/\u00a0/g, " ");
  it("names the event and its times, and says nothing about a free hour", () => {
    const out = schedule(event("Design review", "10:00", "10:45"));
    expect(way("10:00", out)).toBe("Design review is 10:00 AM to 10:45 AM.");
    expect(way("09:30", out)).toBe("Design review is 10:00 AM to 10:45 AM.");
    expect(way("09:00", out)).toBe("");
    expect(way("11:00", out)).toBe("");
    expect(way("", out)).toBe("");
  });
  it("gives an event only the person can see its time and no words", () => {
    expect(way("10:00", schedule(event("Doctor", "10:00", "10:45", { private: true })))).toBe("Something on your schedule is 10:00 AM to 10:45 AM.");
  });
  it("counts the others, and leaves out an event that lasts the whole day", () => {
    expect(way("10:00", schedule(event("Design review", "10:00", "10:45"), event("Call", "10:30", "11:00")))).toBe("Design review is 10:00 AM to 10:45 AM, and 1 more event is in that hour.");
    expect(way("10:00", schedule(event("Conference", "00:00", "23:00")))).toBe("");
  });
  it("leaves out a teammate's event that Schedule says is not the person's", () => {
    const out = { events: [{ title: "Their review", start: `${DAY}T10:00`, end: `${DAY}T10:45`, yours: false }, { title: "My review", start: `${DAY}T10:15`, end: `${DAY}T10:45`, yours: true }] };
    expect(way("10:00", out)).toBe("My review is 10:15 AM to 10:45 AM.");
  });
  it("names an hour already planned in Capital", () => {
    expect(way("10:30", null, [hour("10:00")])).toBe("“Launch plan” is already at 10:00 AM. You can still save this one, and both are kept.");
  });
  it.each([null, "no", { events: "x" }, { events: [null, 3, {}, { title: "A", start: "later", end: "never" }, { title: "A", start: "2026-03-10T11:00", end: "2026-03-10T10:00" }] }])("reads an odd answer as no events (%j)", (out) => {
    expect(readEvents(out)).toEqual([]);
  });
});

describe("Board tasks for what is typed", () => {
  const task = (title: string, due = "", over: Partial<BoardTask> = {}): BoardTask => ({ title, due, changed: 0, done: false, ...over });
  const tasks = [task("Send the invoice", "2026-03-12"), task("Write the launch post", "2026-03-11"), task("Launch email", "2026-04-01"), task("Relaunch the café menu"), task("Old launch notes", "2026-03-01", { done: true }), task("Tidy", "2026-03-09"), task("Book the room", "2026-03-10")];
  const titles = (typed: string) => matchTasks(tasks, typed).map((t) => t.title);
  it("offers the five due soonest when nothing is typed, never one that is done", () => {
    expect(titles("")).toEqual(["Tidy", "Book the room", "Write the launch post", "Send the invoice", "Launch email"]);
  });
  it("puts a title that begins with the words first, and needs every word", () => {
    expect(titles("launch")).toEqual(["Launch email", "Write the launch post", "Relaunch the café menu"]);
    expect(titles("post LAUNCH")).toEqual(["Write the launch post"]);
    expect(titles("cafe")).toEqual(["Relaunch the café menu"]);
    expect(titles("nothing like it")).toEqual([]);
  });
  it("does not offer what is already typed in full", () => { expect(titles("launch email ")).toEqual([]); });
  it("says when a task is due", () => {
    expect(["2026-03-09", DAY, "2026-03-11", ""].map((d) => dueWords(d, DAY))).toEqual(["Overdue", "Due today", "Due tomorrow", ""]);
    expect(dueWords("2026-03-13", DAY)).toMatch(/^Due Fri/);
  });
  it("leaves out the samples a new board starts with", () => {
    expect(readBoard(board([{ title: "Move this card to Doing", columnId: "todo", starter: true }, { title: "Buy paint", columnId: "todo" }]))?.tasks.map((t) => t.title)).toEqual(["Buy paint"]);
  });
  it("reads Board's own answer, without a bot's tasks, and with the done column the board names", () => {
    const columns = [{ id: "todo", name: "To do" }, { id: "done", name: "Shipped" }, { id: "parked", name: "Parked" }];
    const real = (over: Partial<Task>) => slimTask({ id: "tsk_1", title: "A", notes: "secret", column: "todo", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "1", name: "Me" }, commentCount: 0, updatedAt: 5, ...over } as Task, columns);
    const read = readBoard({ board: { columns, doneColumn: "done" }, tasks: [real({}), real({ title: "B", column: "done" }), real({ title: "C", assignee: "bot:1/helper" as Task["assignee"] })] });
    expect(read).toEqual({ doneName: "Shipped", tasks: [{ title: "A", due: "", changed: 5, done: false }, { title: "B", due: "", changed: 5, done: true }] });
    for (const odd of [null, {}, { tasks: [] }, { board: { columns: [] }, tasks: [] }]) expect(readBoard(odd)).toBeNull();
  });
});

describe("what is known about an hour", () => {
  const h = hour("10:00", { id: "h1" }), none = { focus: null, schedule: null, board: null };
  const now = ms("11:20");
  it("puts Focus, meetings and Board in one short line", () => {
    expect(hourSuggestion(h, {
      focus: { digests: [block("Launch plan", "10:50", 45)] },
      schedule: schedule(event("Design review", "10:00", "10:30")),
      board: board([{ title: "Write the launch post", columnId: "done", updatedAt: ms("10:40") }]),
    }, now)).toBe("Focus: Launch plan, 45 min. Meeting: Design review. In Done, changed in this hour: Write the launch post.");
  });
  it("counts a block started for this hour that ran over it, and not one that belongs to another hour", () => {
    const digests = [block("Launch plan", "11:03", 60, { linkedHourId: "h1" }), block("The figures for it", "11:03", 20, { linkedHourId: "h1" }), block("Other", "10:20", 20, { linkedHourId: "h0" }), block("Later", "11:10", 5), block("Before", "10:00", 25)];
    expect(hourSuggestion(h, { ...none, focus: { digests } }, now)).toBe("Focus: The figures for it, 20 min.");
  });
  it("adds up blocks with one title and leaves out minutes Focus did not count", () => {
    expect(hourSuggestion(h, { ...none, focus: { digests: [block("Plan", "10:25", 25), block("Plan", "10:50", 20), block("Post.", "10:55", 0)] } }, now)).toBe("Focus: Plan, 45 min; Post.");
  });
  it("leaves out private events, events outside the hour, ones still to come, and tasks open or changed at another time", () => {
    expect(hourSuggestion(h, {
      focus: null,
      schedule: schedule(event("Doctor", "10:00", "10:30", { private: true }), event("Lunch", "12:00", "12:30"), event("Not yet", "10:50", "11:00")),
      board: board([{ title: "Open", columnId: "todo", updatedAt: ms("10:40") }, { title: "Earlier", columnId: "done", updatedAt: ms("09:59") }, { title: "Later", columnId: "done", updatedAt: ms("11:00") }]),
    }, ms("10:40"))).toBe("");
  });
  it("names three and counts the rest", () => {
    const tasks = ["A", "B", "C", "D", "E"].map((title) => ({ title, columnId: "done", updatedAt: ms("10:10") }));
    expect(hourSuggestion(h, { ...none, board: board(tasks) }, now)).toBe("In Done, changed in this hour: A; B; C; and 2 more.");
  });
  it("says nothing for odd answers or an hour with no time", () => {
    expect(hourSuggestion(h, { focus: { digests: [null, { completedAt: 5 }] }, schedule: "x", board: 4 }, now)).toBe("");
    expect(hourSuggestion({ id: "h1" }, { ...none, focus: { digests: [block("Plan", "10:25", 25)] } }, now)).toBe("");
  });
  it("goes after the person's own words and never in twice", () => {
    expect(withSuggestion("", "Focus: A.")).toBe("Focus: A.");
    expect(withSuggestion("Good hour", "Focus: A.")).toBe("Good hour. Focus: A.");
    expect(withSuggestion("Good hour. ", "Focus: A.")).toBe("Good hour. Focus: A.");
    expect(withSuggestion("Focus: A. And more", "Focus: A.")).toBe("Focus: A. And more");
  });
});

describe("asking the other apps", () => {
  const all = ["schedule.events.list.v1", "teamboard.tasks.list.v1", "focus.digest.list.v1"];
  const source = (ids: string[] | null, answer: (action: string) => Promise<unknown> = async () => ({ ok: 1 })) => {
    const at = { workspace: "local:one" }, invoke = vi.fn((action: string, _input: object) => answer(action));
    const src: DaySources = { actions: async () => (ids ? new Set(ids) : null), invoke, workspace: () => at.workspace };
    return { src, invoke, at };
  };
  it("sends days, counts and \"me\", and nothing else", async () => {
    const { src, invoke } = source(all);
    await askEvents(src, DAY, "2026-03-11");
    await askTasks(src, true);
    await askTasks(src, false);
    await askFocus(src, ms("10:00"), ms("11:00"));
    expect(invoke.mock.calls).toEqual([
      ["schedule.events.list.v1", { from: DAY, to: "2026-03-11", limit: 100 }],
      ["teamboard.tasks.list.v1", { limit: 500 }],
      ["teamboard.tasks.list.v1", { limit: 500, assignee: "me" }],
      ["focus.digest.list.v1", { sinceDays: 1, limit: 100 }],
    ]);
  });
  it("does not call an app that is not here, or any when that cannot be told", async () => {
    for (const ids of [[], null]) { const { src, invoke } = source(ids); expect(await askEvents(src, DAY, DAY)).toBeNull(); expect(invoke).not.toHaveBeenCalled(); }
  });
  it("is null for an app that refuses or is too slow", async () => {
    expect(await askEvents(source(all, async () => { throw new Error("no"); }).src, DAY, DAY)).toBeNull();
    expect(await ask(source(all, () => new Promise(() => {})).src, "schedule.events.list.v1", {}, 10)).toBeNull();
  });
  it("drops an answer that comes after the workspace changed", async () => {
    let finish!: (v: unknown) => void;
    const { src, at, invoke } = source(all, () => new Promise((r) => { finish = r; }));
    const asked = askEvents(src, DAY, DAY);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());
    at.workspace = "local:two";
    finish({ events: [1] });
    expect(await asked).toBeNull();
  });
  it("does not ask Focus for longer ago than it looks back", async () => {
    const { src, invoke } = source(all);
    expect(await askFocus(src, ms("10:00", "2025-01-01"), ms("10:00"))).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });
});

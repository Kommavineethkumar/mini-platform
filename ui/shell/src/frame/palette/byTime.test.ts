// What a phrase about when says back: the heading, when each row was, the plain line when there is nothing, and its place.
import { describe, expect, it } from "vitest";
import { readByTime, type ByTime, type ByTimeReading } from "../../state/byTime";
import type { TimedHit } from "../../state/byTimeAsk";
import { hitsFromTasks, type CrossHit, type CrossKind } from "../../state/crossSearch";
import { BYTIME_GROUP_KEY, BYTIME_ROWS, byTimeItems, byTimeOf, byTimeTitle, placeByTime } from "./byTime";
import { must } from "../../testSupport";
import type { PaletteItem } from "../../state/rank";
import type { PaletteGroup } from "./bar";
import { whyHere } from "./barWhy";
import { quickAddItems } from "./quickAdd";

const at = (d: number, h = 0, min = 0) => new Date(2026, 11, d, h, min).getTime();
const r: ByTimeReading = { now: at(24, 11, 20), order: "dmy", weekStart: 1, sessions: true };
const read = (typed: string): ByTime => { const b = readByTime(typed, r); if (!b) throw new Error(typed); return b; };
const hit = (kind: CrossKind, n: number, o: Partial<TimedHit> = {}, sub = "Here"): TimedHit => ({ hit: { id: `${kind}:${n}`, kind, title: `${kind} ${n}`, sub, appId: "a", ref: `${n}` }, at: at(23, 16, 20) - n * 60_000, what: "changed", ...o });
const make = (hits: readonly CrossHit[]) => hits.map((h) => ({ id: h.id, kind: h.kind, title: h.title, sub: h.sub, data: h }));
const items = (typed: string, found: TimedHit[], all = false, failed: string[] = []) => byTimeItems(read(typed), { workspace: "", found, failed }, r, all, make);

it("says in the heading what was understood", () => {
  const said = (typed: string) => byTimeTitle(read(typed), r.now).replace(/ /g, " ");
  expect(said("notes last week")).toBe("Notes from last week");
  expect(said("budget notes from last week")).toBe("Notes with “budget” from last week");
  expect(said("files edited today")).toBe("Files changed today");
  expect(said("pdfs from december")).toBe("PDFs from December");
  expect(said("pdfs from december 2025")).toBe("PDFs from December 2025");
  expect(said("tasks due this week")).toBe("Tasks due this week");
  expect(said("my tasks")).toBe("Your open tasks");
  expect(said("my overdue tasks")).toBe("Your overdue tasks");
  expect(said("done yesterday")).toBe("Your tasks finished yesterday");
  expect(said("pages I visited today")).toBe("Pages visited today");
  expect(said("bookmarks from last month")).toBe("Bookmarks from last month");
  expect(said("agent chats from monday")).toMatch(/^Agent chats from Monday (?:Dec 21|21 Dec)$/);
  expect(said("files changed on monday")).toMatch(/^Files changed on Monday /);
  expect(said("notes since monday")).toMatch(/^Notes since Monday /);
  expect(said("what did I do yesterday")).toBe("What you did yesterday");
  expect(said("sessions tomorrow")).toBe("Sessions tomorrow");
  expect(said("brainstorms last week")).toBe("Sessions with “brainstorm” last week");
  expect(said("notes from the past week")).toBe("Notes from the last 7 days");
});

describe("the rows", () => {
  const sub = (typed: string, t: TimedHit) => items(typed, [t])[0]?.sub?.replace(/ /g, " ");
  it("say when, and what happened where several kinds are listed", () => {
    expect(sub("notes from yesterday", hit("note", 0))).toMatch(/^Yesterday at (?:4:20 PM|16:20) · Here$/);
    expect(sub("what did I do yesterday", hit("note", 0))).toMatch(/^Edited yesterday at .* · Here$/);
    expect(sub("what did I do yesterday", hit("task", 0, { what: "done" }))).toMatch(/^Finished yesterday/);
    expect(sub("tasks due this week", hit("task", 0, { at: at(25), day: true, what: "due" }, "To do · due 2026-12-25"))).toBe("Due tomorrow · To do");
    expect(sub("tasks due this week", hit("task", 0, { at: at(21), day: true, what: "due" }, "To do · due 2026-12-21"))).toMatch(/^Was due Monday .* · To do$/);
    expect(sub("notes from yesterday", hit("note", 0, {}, "note 0 tiles and paint"))).toMatch(/ · tiles and paint$/);
    expect(sub("notes from 2025", hit("note", 0, { at: new Date(2025, 4, 2, 9).getTime() }))).toMatch(/2025 at /);
  });
  it("say of a session when it was, or what the search says of one that is on or to come", () => {
    const live = (time: number, line: string, on = false) => { const t = hit("live", 0, { at: time, what: "" }, line); return on ? { ...t, hit: { ...t.hit, facts: { on: { from: time, until: time + 1 } } } } : t; };
    expect(sub("sessions from yesterday", live(at(23, 16, 20), "Brainstorm · Yesterday"))).toMatch(/^Yesterday at (?:4:20 PM|16:20) · Brainstorm$/);
    expect(sub("what did I do yesterday", live(at(23, 16, 20), "Yesterday"))).toMatch(/^Yesterday at (?:4:20 PM|16:20)$/);
    expect(sub("sessions tomorrow", live(at(25, 9), "Tomorrow at 09:00 · Review"))).toBe("Tomorrow at 09:00 · Review");
    expect(sub("sessions this week", live(at(24, 11), "On now · 12 min left · Meeting", true))).toBe("On now · 12 min left · Meeting");
  });
  it("keep the found thing as the search has it, so nothing that depends on today is remembered with it", () => {
    expect(items("notes from yesterday", [hit("note", 0)])[0]?.data).toMatchObject({ sub: "Here" });
  });
  it("stay at ten, a few of each kind first, and show the rest when asked", () => {
    const found = [...Array.from({ length: 30 }, (_, i) => hit("history", i, { what: "opened" })), hit("note", 40), hit("file", 41), hit("chat", 42)];
    const rows = items("what did I do yesterday", found);
    expect(rows).toHaveLength(BYTIME_ROWS + 1);
    expect(rows.map((x) => x.kind)).toEqual(expect.arrayContaining(["note", "file", "chat"]));
    expect(rows.at(-1)).toMatchObject({ title: "Show 23 more" });
    expect(items("what did I do yesterday", found, true)).toHaveLength(33);
  });
  it("say plainly that there is nothing, and offer the wider time", () => {
    const [row, ...more] = items("notes from yesterday", []);
    expect(more).toEqual([]);
    expect(row?.title).toBe("Nothing from yesterday. Show the last 7 days");
    expect(byTimeOf(row)).toEqual({ byTime: "none", typed: "notes last 7 days" });
    expect(items("tasks due this week", [])[0]?.title).toBe("Nothing due this week. Show all open tasks");
    expect(items("sessions tomorrow", [])[0]?.title).toBe("Nothing tomorrow. Show the next 7 days");
    expect(items("my tasks", [])[0]?.title).toBe("No open tasks for you.");
  });
  it("say nothing of the kind when an app did not answer, or no kind was named", () => {
    expect(items("notes from yesterday", [], false, ["Notes"])).toEqual([]);
    expect(items("budget last week", [])).toEqual([]);
    expect(byTimeItems(read("budget last week"), null, r, false, make)).toEqual([]);
    expect(byTimeItems(read("notes last week"), null, r, false, make)[0]?.title).toBe("Looking…");
  });
});

it("leads the list and lists a thing once; words with no kind wait after what they name", () => {
  const groups = [{ kind: "command" as never, title: "Commands", items: [{ id: "c", kind: "command" as never, title: "C" }] }, { kind: "note" as const, title: "Notes", items: make([hit("note", 0).hit]) }, { kind: "agent" as const, title: "Agent", items: [{ id: "agent:ask", kind: "agent" as const, title: "Ask" }] }];
  const place = (typed: string) => placeByTime(groups as never, read(typed), items(typed, [hit("note", 0)]), r.now).map((g) => g.key ?? g.title);
  expect(place("notes from yesterday")).toEqual([BYTIME_GROUP_KEY, "Commands", "Agent"]);
  expect(place("budget last week")).toEqual(["Commands", BYTIME_GROUP_KEY, "Agent"]);
});

it("offers no new task for a question about the tasks there are", () => {
  const actions = [{ id: "teamboard.task.create.v1", appId: "b", appName: "Board", title: "Add a task", sideEffect: "local", input: {} }] as never;
  expect(quickAddItems("tasks due friday", actions, r.now)).toEqual([]);
  expect(quickAddItems("send invoice by friday", actions, r.now)).toHaveLength(1);
});

it("needs no reason beside it: the heading says why the rows are there", () => {
  const row = must(items("notes from yesterday", [])[0]);
  expect(whyHere(row, { query: "notes from yesterday", groupKey: BYTIME_GROUP_KEY, paneApp: null, first: true })).toEqual([]);
});

it("says once when a task is due", () => {
  const board = { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] };
  const [task] = hitsFromTasks({ board, tasks: [{ id: "1", title: "Send invoice", column: "To do", columnId: "todo", assignee: "Sam", due: "2026-12-25" }] }, "", "a", 5, r.now);
  expect(items("tasks due this week", [{ hit: must(task), at: at(25), day: true, what: "due" }])[0]?.sub).toBe("Due tomorrow · To do · Sam");
});
it("says that something private is there, and not what, while others may see the screen", () => {
  const mine = hit("event", 1, {}); mine.hit.facts = { private: true };
  const shown = (typed: string, found: TimedHit[]) => byTimeItems(read(typed), { workspace: "", found, failed: [] }, r, false, make, true).map((i) => i.title);
  expect(shown("meetings yesterday", [mine])).toEqual(["1 private thing stays hidden while you present or share your screen"]);
  expect(shown("meetings yesterday", [mine, hit("event", 2)])).toEqual(["event 2"]);
  expect(items("meetings yesterday", [mine]).map((i) => i.title)).toEqual(["event 1"]);
});

it("leaves a thing where the search has it when a year may be a part of its name", () => {
  const found = items("meeting notes 2026", [hit("note", 1), hit("note", 2)]);
  const search: PaletteGroup = { kind: "note", title: "Notes", items: found.slice(1) }, verbs: PaletteGroup = { kind: "web", title: "Web", items: [{ id: "web", kind: "web", title: "Search" }] };
  const ids = (list: PaletteItem[]) => placeByTime([search, verbs], read("meeting notes 2026"), list, r.now).map((g) => [g.key ?? g.kind, g.items.map((i) => i.id)]);
  expect(ids(found)).toEqual([["note", ["note:2"]], [BYTIME_GROUP_KEY, ["note:1"]], ["web", ["web"]]]);
  expect(ids(found.slice(1))).toEqual([["note", ["note:2"]], ["web", ["web"]]]);
});

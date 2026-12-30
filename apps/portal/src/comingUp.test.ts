// What is "coming up" in a project or a workspace: which dates and events count, in which order, and how a time is said.
import { describe, expect, it } from "vitest";
import { comingUp, datesSaid, eventsAsked, eventsIn, knowsPlace, whenWords, type Coming, type ComingInput } from "./comingUp";
import type { ProjectHere } from "./workspaceHome";
import type { MeWorkspace, Milestone } from "./types";

const TODAY = "2026-12-24", NOW = new Date(2026, 11, 24, 9, 30).getTime();
const project = { kind: "project" as const, id: "p1", workspaceId: "ws1" }, workspace = { kind: "workspace" as const, id: "ws1" };
const spring = { projectId: "p1", name: "Spring launch", status: "active" as const, targetDate: null as string | null };
const stone = (id: string, dueDate: string | null, o: object = {}) => ({ id, title: id, projectId: "p1", status: "open", dueDate, totalTasks: 0, doneTasks: 0, ...o }) as Milestone;
const event = (id: string, start: string, end: string, o: object = {}) => ({ id, title: id, start, end, day: start.slice(0, 10), ...o });
const events = (...list: unknown[]) => eventsIn({ events: list }, TODAY, NOW);
const list = (o: Partial<ComingInput>) => comingUp({ place: project, projects: [spring], milestones: [], events: [], today: TODAY, ...o });
const titles = (rows: readonly Coming[] | null) => rows?.map((r) => r.title);

describe("the events of the team", () => {
  it("asks for today and the next 14 days", () => { expect(eventsAsked(TODAY)).toEqual({ from: TODAY, to: "2027-01-07", limit: 100 }); });

  it("never takes one that only the person can see, with its words or without", () => {
    expect(titles(events(
      event("Review", "2026-12-24T10:00", "2026-12-24T11:00"),
      event("Dentist", "2026-12-24T10:00", "2026-12-24T11:00", { private: true }),
      { title: "A private event", start: "2026-12-24T10:00", end: "2026-12-24T11:00", busy: true },
      event("Busy", "2026-12-24T10:00", "2026-12-24T11:00", { busy: true }),
    ))).toEqual(["Review"]);
  });

  it("keeps one that is on now, not one that is over or past the last day, and a repeating one once", () => {
    expect(events(
      event("Standup", "2026-12-26T09:00", "2026-12-26T09:15"), event("Standup", "2026-12-25T09:00", "2026-12-25T09:15"),
      event("On", "2026-12-24T09:00", "2026-12-24T10:00"), event("Over", "2026-12-24T08:00", "2026-12-24T09:30"), event("Far", "2027-01-08T09:00", "2027-01-08T10:00"),
    )?.map((e) => [e.title, e.day])).toEqual([["Standup", "2026-12-25"], ["On", "2026-12-24"]]);
  });

  it("opens a repeating event by the day Schedule names it by, which can be another one where its clock is kept", () => {
    const row = events(event("Standup", "2026-12-25T21:30", "2026-12-25T22:00", { day: "2026-12-26" }))?.[0];
    expect([row?.day, row?.opens]).toEqual(["2026-12-25", { to: "event", id: "Standup", day: "2026-12-26" }]);
  });

  it("tells a whole day from one with a time", () => {
    expect(events(event("Fair", "2026-12-28T00:00", "2026-12-30T00:00"), event("Night", "2026-12-28T00:00", "2026-12-28T06:00"))?.map((e) => e.timed)).toEqual([false, true]);
  });

  it("believes nothing that is not an event, and cleans the title", () => {
    expect(events(
      null, "x", [], {}, event("", "2026-12-25T09:00", "2026-12-25T10:00"), event("a b", "2026-12-25T09:00", "2026-12-25T10:00"), event("bad-day", "2026-02-31T09:00", "2026-12-25T10:00"),
      event("backwards", "2026-12-25T10:00", "2026-12-25T09:00"), event("no-end", "2026-12-25T10:00", undefined as never), { ...event("num", "2026-12-25T10:00", "2026-12-25T11:00"), start: 5 },
      event("ok", "2026-12-25T09:00", "2026-12-25T10:00", { title: "Two\nlines\u202e here" }), event("untitled", "2026-12-25T09:00", "2026-12-25T10:00", { title: { a: 1 } }),
    )?.map((e) => e.title)).toEqual(["Two lines here", "An event"]);
  });

  it("is no answer when Schedule says it has a problem", () => {
    for (const bad of [null, "x", [], {}, { events: "x" }, { events: [], problem: "Mini is locked. Unlock it, then ask again." }]) expect(eventsIn(bad, TODAY, NOW)).toBeNull();
  });
});

describe("the list", () => {
  it("puts dates and events in one order, a date before what has a time that day", () => {
    const rows = list({ projects: [{ ...spring, targetDate: "2027-01-07" }], milestones: [stone("Beta", "2026-12-25")], events: events(event("Review", "2026-12-25T09:00", "2026-12-25T10:00"), event("Plan", "2026-12-24T10:00", "2026-12-24T11:00")) });
    expect(rows.map((r) => [r.title, r.line])).toEqual([["Plan", "Schedule"], ["Beta", "Milestone"], ["Review", "Schedule"], ["Target date", ""]]);
    expect(rows.map((r) => r.opens)).toEqual([{ to: "event", id: "Plan", day: TODAY }, { to: "milestone", project: "p1", id: "Beta" }, { to: "event", id: "Review", day: "2026-12-25" }, { to: "target", project: "p1" }]);
  });

  it("leaves out what is closed, past, too far, without a real day, or of another project", () => {
    expect(list({ projects: [{ ...spring, targetDate: "2027-01-08" }], milestones: [
      stone("closed", "2026-12-25", { status: "closed" }), stone("past", "2026-12-23"), stone("far", "2027-01-08"), stone("none", null), stone("odd", "2026-12-32"), stone("other", "2026-12-25", { projectId: "p2" }), stone("nowhere", "2026-12-25", { projectId: null }),
    ] })).toEqual([]);
    expect(list({ projects: [{ ...spring, status: "completed", targetDate: "2026-12-25" }], milestones: [stone("Beta", "2026-12-25")] })).toEqual([]);
  });

  it("names the project in a workspace, and leaves out a date its own line says", () => {
    const o = { place: workspace, projects: [{ ...spring, targetDate: "2026-12-30" }], milestones: [stone("Beta", "2026-12-27")] };
    expect(list(o).map((r) => [r.title, r.line])).toEqual([["Beta", "Milestone · Spring launch"], ["Target date", "Spring launch"]]);
    const here = [{ row: { projectId: "p1" }, fact: { text: "Milestone due in 3 days", day: "2026-12-27" } }] as ProjectHere[];
    expect(titles(list({ ...o, said: datesSaid(here) }))).toEqual(["Target date"]);
    expect(datesSaid([{ row: { projectId: "p1" }, fact: { text: "2 overdue", day: "2026-12-27" } }] as ProjectHere[]).size).toBe(0);
  });

  it("says a date once when someone made an event of it", () => {
    const made = events(event("e1", "2026-12-27T09:00", "2026-12-27T10:00", { title: "Beta · Spring launch" }), event("e2", "2026-12-28T09:00", "2026-12-28T10:00", { title: "Beta · Spring launch" }));
    expect(list({ milestones: [stone("Beta", "2026-12-27")], events: made }).map((r) => r.key)).toEqual(["milestone/Beta", "event/e2"]);
  });

  it("shows what is known when one part is not", () => { expect(titles(list({ milestones: null, events: events(event("Plan", "2026-12-24T10:00", "2026-12-24T11:00")) }))).toEqual(["Plan"]); });
});

it("asks only for a place in the person's own list", () => {
  const mine = [{ id: "acct/ws1", name: "Design", role: "member", projects: [{ id: "acct/p1", name: "Spring launch", role: "" }] }] as MeWorkspace[];
  expect([project, workspace, { ...project, id: "p2" }, { ...project, workspaceId: "ws2" }, { ...workspace, id: "ws2" }].map((p) => knowsPlace(mine, p))).toEqual([true, true, false, false, false]);
});

it("says when, in the reader's own way", () => {
  const at = (h: number, d = 24) => new Date(2026, 11, d, h).getTime(), clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const monday = new Date(2026, 11, 28).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  const said = (day: string, ms: number, timed = true) => whenWords({ day, at: ms, timed }, NOW);
  expect([said(TODAY, at(9)), said(TODAY, at(15)), said("2026-12-25", at(10, 25)), said("2026-12-28", at(10, 28))]).toEqual(["Now", `Today, ${clock(at(15))}`, `Tomorrow, ${clock(at(10))}`, `${monday}, ${clock(at(10))}`]);
  expect([said("2026-12-22", at(0, 22), false), said(TODAY, at(0), false), said("2026-12-28", at(0, 28), false)]).toEqual(["Today", "Today", monday]);
});

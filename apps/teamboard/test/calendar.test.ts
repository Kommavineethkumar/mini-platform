// The calendar without a screen: which days a page has, what stands on them, what fits, and where a key goes.
import { expect, it } from "vitest";
import { addMonths, dayFor, dayWords, fitDay, layCalendar, nearestDay, pageDays, pageName, readCalendar, turn, weekFrom } from "../src/calendar";
import type { Milestone, Task } from "../src/core";
import { nextView, parsePrefs } from "../src/table";
import { isPlain, readView, showingKey, takeView, viewProblem, viewWords, type BoardFacts, type Showing } from "../src/savedViews";

const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, order: 0, boardId: "b", workspaceId: "w", projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o });
const target = (id: string, dueDate: string | null) => ({ id, title: id, dueDate, status: "open" }) as Milestone;
const MON = { first: 1, off: [6, 7] }, SUN = { first: 7, off: [6, 7] };
const lay = (tasks: Task[], o: Partial<Parameters<typeof layCalendar>[0]> = {}) => layCalendar({ tasks, milestones: [], columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], doneColumn: "done", today: "2026-12-23", mode: "month", at: "2026-12-23", week: MON, ...o });

it("draws whole weeks around a month, from the person's own first day", () => {
  expect(pageDays("2026-12-23", "month", 1)).toEqual({ start: "2026-11-30", end: "2027-01-03" });
  expect(pageDays("2026-12-23", "month", 7)).toEqual({ start: "2026-11-29", end: "2027-01-02" });
  expect(pageDays("2027-02-10", "month", 1)).toEqual({ start: "2027-02-01", end: "2027-02-28" }); // four weeks to the day
  expect(pageDays("2026-08-31", "month", 1)).toEqual({ start: "2026-07-27", end: "2026-09-06" }); // six
  expect(pageDays("2026-12-23", "week", 6)).toEqual({ start: "2026-12-19", end: "2026-12-25" });
  const days = lay([], { week: SUN }).weeks.flat();
  expect([days.length, days[0]?.day, days[0]?.weekend, days[1]?.weekend, days[0]?.inside, days.find((d) => d.today)?.day]).toEqual([35, "2026-11-29", true, false, false, "2026-12-23"]);
});

it("puts open tasks before finished ones, leaves out other months, and keeps the ones without a date", () => {
  const cal = lay([task("d", { due: "2026-12-24", column: "done" }), task("b", { due: "2026-12-24", column: "doing" }), task("a", { due: "2026-12-24", order: 2 }), task("far", { due: "2027-03-01" }), task("odd", { due: "soon" }), task("none")], { milestones: [target("Beta", "2026-12-24"), target("Later", null)] });
  const day = cal.weeks.flat().find((d) => d.day === "2026-12-24");
  expect([day?.tasks.map((t) => t.id), day?.open, day?.milestones.map((m) => m.id)]).toEqual([["a", "b", "d"], 2, ["Beta"]]);
  expect(cal.none.map((t) => t.id)).toEqual(["odd", "none"]);
  // A day that is not there was accepted once: it is on no page, so it is shown where somebody can give it another.
  expect(lay([task("never", { due: "2026-02-31" })], { at: "2026-02-10" }).none.map((t) => t.id)).toEqual(["never"]);
  expect(day && dayWords(day)).toMatch(/Thursday.*, 3 tasks, 1 done, milestone Beta$/);
  expect(lay([task("a", { due: "2026-12-24" })], { dueOf: () => "2026-12-30" }).weeks.flat().find((d) => d.tasks.length)?.day).toBe("2026-12-30");
});

it("shows what fits, says how many more there are, and keeps the task that was just moved in sight", () => {
  const tasks = ["a", "b", "c", "d", "e"].map((id) => task(id)), ids = (r: ReturnType<typeof fitDay>) => [r.tasks.map((t) => t.id).join(""), r.milestones.length, r.more];
  expect(ids(fitDay({ tasks, milestones: [] }, 5))).toEqual(["abcde", 0, 0]);
  expect(ids(fitDay({ tasks, milestones: [] }, 3))).toEqual(["ab", 0, 3]);
  expect(ids(fitDay({ tasks, milestones: [] }, 3, "e"))).toEqual(["ae", 0, 3]);
  expect(ids(fitDay({ tasks, milestones: [target("m", null)] }, 3))).toEqual(["a", 1, 4]);
  expect(fitDay({ tasks: [], milestones: [target("m", null), target("n", null), target("o", null)] }, 2)).toMatchObject({ more: 2 });
});

it("goes about in days, weeks and pages, and a shorter month takes its last day", () => {
  expect(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", "x"].map((k) => dayFor(k, "2026-12-31", "month", 1))).toEqual(["2026-12-30", "2027-01-01", "2026-12-24", "2027-01-07", "2026-12-28", "2027-01-03", "2026-11-30", "2027-01-31", null]);
  expect([addMonths("2027-01-31", 1), addMonths("2028-01-31", 1), addMonths("2026-12-05", -12), turn("2026-12-31", "week", 1), weekFrom("2026-12-27", 1)]).toEqual(["2027-02-28", "2028-02-29", "2025-12-05", "2027-01-07", "2026-12-21"]);
  expect(nearestDay([task("a", { due: "2026-10-01" }), task("b", { due: "2027-02-02" })], [target("m", "2027-01-15")], "2026-12-01", "2026-12-31")).toBe("2027-01-15");
  expect(nearestDay([task("a", { due: "2026-10-01" })], [], "2026-12-01", "2026-12-31")).toBe("2026-10-01");
  expect(pageName("2026-12-23", "week", 1)).toContain("27");
});

it("is a view of its own, remembered with how it is set up", () => {
  expect([nextView("timeline"), nextView("calendar"), nextView("calendar", true)]).toEqual(["calendar", "board", "week"]);
  expect(parsePrefs({ view: "calendar", sort: null, calendar: { mode: "week", folded: true, x: 1 } })).toEqual({ view: "calendar", sort: null, calendar: { mode: "week", folded: true } });
  expect([readCalendar({ mode: "year" }), readCalendar(null), readCalendar({ folded: 1 })]).toEqual([undefined, undefined, undefined]);
});

it("is kept in a saved view, by week when it was", () => {
  const facts: BoardFacts = { filterDefs: [], groupDefs: [], milestones: [], milestonesRead: true, tasks: [], people: [] };
  const now: Showing = { who: "me", kind: "all", quick: [], words: "", field: null, milestone: "", group: "", as: "calendar", calendar: "week" };
  const shows = takeView(now, facts);
  expect(shows).toEqual({ who: "me", as: "calendar", calendar: "week" });
  expect(viewProblem("view.abcdef", { v: 1, name: "Plan", by: { id: "a", name: "A" }, at: 1, shows })).toBeNull();
  expect(viewProblem("view.abcdef", { v: 1, name: "Plan", by: { id: "a", name: "A" }, at: 1, shows: { ...shows, as: "board" } })).toContain("calendar");
  expect(viewWords(shows, false)).toBe("Your own tasks · As a calendar, by week");
  expect(showingKey(readView(shows, facts).showing)).toBe(showingKey(now));
  expect([showingKey(now) === showingKey({ ...now, calendar: undefined }), isPlain({ ...now, who: "everyone" })]).toEqual([false, true]);
});

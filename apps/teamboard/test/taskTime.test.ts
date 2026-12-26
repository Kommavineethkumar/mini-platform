// "Plan time": how Schedule's answers are read, which times go first, and the words.
import { describe, expect, it } from "vitest";
import { ADD_EVENT, OPEN_TIME, PLANNED, UNDO_EVENT, addInput, canPlan, eventTitle, offerOf, openDay, openForm, planTask, plannedWords, readLength, readPlanned, readTimes, slotWords, type Slot } from "../src/taskTime";

const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const two = (n: number) => String(n).padStart(2, "0");
const stamp = (day: number, hour: number) => `2026-12-${two(day)}T${two(hour)}:00`;
const slot = (day: number, hour: number, length = 1): Slot => ({ day: `2026-12-${two(day)}`, stamp: stamp(day, hour), start: at(day, hour), end: at(day, hour + length) });
const open = (day: number, hour: number) => ({ start: stamp(day, hour), end: stamp(day, hour + 1) });
/** Thursday 3 December 2026. */
const TODAY = "2026-12-03", NOW = at(3, 9, 30);
const task = { id: "t1", title: "Release checklist" };

describe("what Schedule answers", () => {
  it("is offered only by a Schedule that can do all of it", () => {
    const all = [OPEN_TIME, ADD_EVENT, UNDO_EVENT, PLANNED].map((id) => ({ id }));
    expect(canPlan({ actions: all })).toBe(true);
    expect(canPlan({ actions: all.slice(1) })).toBe(false);
    expect(canPlan({ actions: [{ id: ADD_EVENT }] })).toBe(false);
    for (const odd of [undefined, null, {}, { actions: "all" }, { actions: [null, 3] }]) expect(canPlan(odd)).toBe(false);
  });
  it("reads times it can use, at most four, and none that has gone by", () => {
    expect(readTimes({ times: [open(3, 8), open(3, 14), "x", { start: "soon" }, { start: stamp(4, 9), end: stamp(4, 9) }, open(4, 9)] }, NOW)).toEqual([slot(3, 14), slot(4, 9)]);
    expect(readTimes({ times: Array.from({ length: 9 }, (_, i) => open(4 + i, 9)) }, NOW)).toHaveLength(4);
    for (const odd of [null, {}, { times: "none" }, { times: [], problem: "Say how many" }]) expect(readTimes(odd, NOW)).toBeNull();
  });
  it("reads when this task is planned: soonest first, nothing over, nothing of another task", () => {
    const events = [{ task: "t1", eventId: "b", ...open(5, 9) }, { task: "t1", eventId: "a", ...open(4, 9) }, { task: "t2", eventId: "c", ...open(4, 9) }, { task: "t1", eventId: "d", ...open(3, 7) }, { task: "t1", ...open(6, 9) }, null];
    expect(readPlanned({ events }, "t1", NOW).map((e) => e.eventId)).toEqual(["a", "b"]);
    for (const odd of [null, {}, { events: 4 }]) expect(readPlanned(odd, "t1", NOW)).toEqual([]);
  });
  it("remembers a length it knows, else an hour", () => {
    expect([readLength("30"), readLength("120"), readLength("45"), readLength(undefined)]).toEqual(["30", "120", "60", "60"]);
  });
});

describe("what Board sends", () => {
  it("is the title, the time and which task it is for, and nothing else of the task", () => {
    const full = { ...task, notes: "Private notes", assignee: "Priya" };
    expect(addInput(full, slot(4, 14, 2))).toEqual({ title: "Release checklist", date: "2026-12-04", time: "14:00", minutes: 120, about: { app: "dev.mini.teamboard", task: "t1", title: "Release checklist" } });
    expect(openForm(full, "30", slot(4, 14), NOW)).toEqual({ app: "dev.mini.schedule", view: "main", params: { planFor: { app: "dev.mini.teamboard", task: "t1", title: "Release checklist", minutes: 30, start: "2026-12-04T14:00" }, at: NOW } });
    expect(openForm(full, "60", undefined, NOW).params.planFor).not.toHaveProperty("start");
    expect(openDay("2026-12-04", NOW)).toEqual({ app: "dev.mini.schedule", view: "main", params: { day: "2026-12-04", at: NOW } });
  });
  it("says in a team which project the task is in, or that it is on the workspace's own board", () => {
    const team = { account: "a", org: "a/o", workspace: "a/w1", project: "a/prj_9" }, of = (projectId: string | null) => planTask({ ...task, projectId }, team);
    expect(addInput(of("prj_1"), slot(4, 14)).about).toEqual({ app: "dev.mini.teamboard", task: "t1", title: "Release checklist", project: "prj_1" });
    expect(openForm(of(null), "30", undefined, NOW).params.planFor).toMatchObject({ task: "t1", project: "" });
    expect(planTask({ ...task, projectId: null }, { workspace: "local:ws_1" })).toEqual(task);
  });
  it("cuts a long title to what an event holds, never through a character", () => {
    expect(eventTitle(" Release\n checklist ")).toBe("Release checklist");
    expect(eventTitle(`${"x".repeat(119)}🎉`)).toBe("x".repeat(119));
    expect(eventTitle("x".repeat(200))).toHaveLength(120);
  });
});

describe("the words", () => {
  it("name the day as a person would", () => {
    expect(slotWords(slot(3, 14), TODAY)).toBe("Today 2:00 – 3:00 PM");
    expect(slotWords(slot(4, 9), TODAY)).toBe("Tomorrow 9:00 – 10:00 AM");
    expect(slotWords(slot(8, 11), TODAY)).toBe("Tue 11:00 AM – 12:00 PM");
    expect(slotWords(slot(14, 9), TODAY)).toBe("Mon, Dec 14, 9:00 – 10:00 AM");
  });
  it("say when the task is planned, and how many more times", () => {
    expect(plannedWords([slot(8, 14)], TODAY)).toBe("Planned Tue 2:00 – 3:00 PM");
    expect(plannedWords([slot(3, 14), slot(4, 9), slot(5, 9)], TODAY)).toBe("Planned today 2:00 – 3:00 PM and 2 more");
    expect(plannedWords([], TODAY)).toBe("");
  });
});

describe("offerOf", () => {
  const times = [slot(3, 14), slot(4, 9), slot(7, 9), slot(7, 12)];
  it("puts what is open up to the due day first, and says what comes after it", () => {
    expect(offerOf(times, "2026-12-04", TODAY)).toEqual({ first: times.slice(0, 2), later: times.slice(2), said: "After the due date" });
    expect(offerOf(times, "2026-12-20", TODAY)).toEqual({ first: times, later: [], said: "" });
  });
  it("says plainly when nothing is open before it is due, and offers the first one after", () => {
    expect(offerOf(times.slice(2), "2026-12-05", TODAY)).toEqual({ first: [], later: [slot(7, 9)], said: "Nothing is open before it is due (Sat, Dec 5). The first open time after that:" });
    expect(offerOf(times.slice(1), TODAY, TODAY).said).toContain("(today)");
    expect(offerOf([], TODAY, TODAY)).toEqual({ first: [], later: [], said: "" });
  });
  it("just offers the next ones when there is no due date or it has gone by", () => {
    for (const due of ["", "2026-12-01"]) expect(offerOf(times, due, TODAY)).toEqual({ first: times, later: [], said: "" });
  });
});

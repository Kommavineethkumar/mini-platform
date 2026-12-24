import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import { readDates, readEvents, readGlance, readReminders, readTasks, readTodos, together, type Glance, type Known } from "../../state/dayGlance";
import type { GlanceAnswer } from "../../state/dayGlanceAsk";
import type { PaletteItem } from "../../state/rank";
import { GLANCE_ID, glanceItems, glanceOf, glanceVerb, placeGlance, type Agenda, type GlanceData } from "./glance";

// Thursday 24 December 2026, 11:20.
const NOW = new Date(2026, 11, 24, 11, 20).getTime();
const act = (id: string, appId: string, appName: string) => ({ id, appId, appName, title: id, sideEffect: "none", input: {} }) as unknown as ActionInfo;
const ALL = [act("schedule.events.list.v1", "dev.mini.schedule", "Schedule"), act("teamboard.tasks.list.v1", "dev.mini.teamboard", "Board"), act("notes.todos.dated.v1", "dev.mini.notes", "Notes"), act("platform.reminder.list.v1", "dev.mini.platform", "Platform tools")];
const from = new Date(2026, 11, 24).getTime();
const ev = (id: string, title: string, d: string, a: string, b: string, more: object = {}) => ({ id, title, start: `2026-12-${d}T${a}`, end: `2026-12-${d}T${b}`, day: `2026-12-${d}`, ...more });
const events = (...list: object[]) => readEvents({ events: list }, "dev.mini.schedule", from, NOW);
const tasks = (...list: [string, string][]) => readTasks({ board: { workspace: null, columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: list.map(([title, due]) => ({ id: title, title, due, column: "To do", columnId: "todo", assignee: null })) }, undefined, "dev.mini.teamboard", NOW);
const look = (q: string, known: Known[], more: Partial<GlanceAnswer> = {}): PaletteItem[] => {
  const g = readGlance(q, { now: NOW, order: "dmy" }) as Glance;
  return glanceItems(g, { workspace: "w", known: together(known), failed: [], missing: [], now: NOW, ...more }, ALL, NOW);
};
const text = (items: PaletteItem[]) => items.map((i) => [i.title, i.sub]);
const agenda = (items: PaletteItem[]): Agenda => { const d = glanceOf(items[0]); if (d?.glance !== "sum") throw new Error("no summary"); return d.agenda; };

const DAY = [
  events(ev("over", "Breakfast", "24", "08:00", "09:00"), ev("r", "Design review", "24", "11:45", "12:30", { people: ["Sam", "Ana"] }), ev("p", "Planning", "24", "15:00", "16:00")),
  tasks(["Send invoice", "2026-12-24"], ["Old thing", "2026-12-21"]),
  readTodos({ todos: [{ id: "1", noteId: "n1", note: "Groceries", text: "Buy milk", due: "2026-12-24", open: "0:x" }] }, "dev.mini.notes", NOW),
  readReminders({ reminders: [{ id: "r1", text: "Call mum", nextAt: new Date(2026, 11, 24, 17).getTime() }] }, "dev.mini.platform", NOW),
];

describe("a day", () => {
  it("is summed up in one line, with the things as ordinary found rows under it", () => {
    const items = look("today", DAY);
    expect(text(items)).toEqual([
      ["Today: 2 more events, 1 task due, 1 overdue", "Also 1 to-do and 1 reminder"],
      ["Old thing", "Overdue, was due Monday Dec 21 · To do"],
      ["Send invoice", "Due today · To do"],
      ["Buy milk", "Due today · To-do in Groceries"],
      ["Design review", "11:45 AM to 12:30 PM · With Sam, Ana"],
      ["Planning", "3:00 to 4:00 PM"],
      ["Call mum", "Reminder at 5:00 PM"],
    ]);
    expect(items.map((i) => i.kind)).toEqual(["view", "task", "task", "note", "event", "event", "view"]);
    // The row's own thing, so its app opens it and its actions fit it.
    expect(items[3]?.data).toMatchObject({ kind: "note", title: "Groceries", params: { todo: "0:x" } });
    expect(glanceOf(items[0])).toMatchObject({ open: { appId: "dev.mini.schedule", day: from } });
  });
  it("the side is the whole day by the clock, with what is over still there", () => {
    expect(agenda(look("today", DAY)).parts.map((p) => [p.heading, p.lines.map((l) => `${l.when} ${l.what}${l.is ? ` (${l.is})` : ""}`)])).toEqual([
      ["Overdue", ["Dec 21 Old thing (late)"]],
      ["Today", ["Due Send invoice", "Due Buy milk", "8:00 AM Breakfast (over)", "11:45 AM Design review", "3:00 PM Planning", "5:00 PM Call mum"]],
    ]);
  });
  it("names the dates of the apps picked in Schedule, each opening in its own app", () => {
    const dates = readDates({ dates: [{ app: "dev.mini.bills", appName: "Bills", id: "b1", title: "Rent", day: "2026-12-24", detail: "Paid by itself", open: { view: "main", params: { bill: "b1" } } }, { app: "dev.mini.trips", appName: "Trips", icon: "map", id: "t1", title: "LH 1862", day: "2026-12-26", time: "09:40", minutes: 90 }] }, from, NOW);
    const today = look("today", [...DAY, dates]), rent = today.find((i) => i.title === "Rent");
    expect(today[0]?.title).toBe("Today: 2 more events, 1 from your apps, 1 overdue");
    expect([rent?.sub, rent?.kind, rent?.icon]).toEqual(["Bills · Paid by itself", "view", "cal"]);
    expect(glanceOf(rent)).toEqual({ glance: "date", open: { appId: "dev.mini.bills", name: "Bills", params: { bill: "b1" } } });
    expect(agenda(today).parts.at(-1)?.lines).toContainEqual({ when: "All day", what: "Rent", more: "Bills · Paid by itself" });
    expect(text(look("this week", [dates]))).toEqual([["This week: 2 from your apps", "Next: LH 1862 Saturday at 9:40 AM"], ["Rent", "Today · Bills · Paid by itself"], ["LH 1862", "Saturday, 9:40 to 11:10 AM · Trips"]]);
  });
  it("with nothing on it says so, and what comes next", () => {
    expect(text(look("tomorrow", [events(ev("d", "Dinner", "27", "19:00", "21:00"))]))).toEqual([["Nothing tomorrow", "Next: Dinner, Sunday at 7:00 PM"], ["Dinner", "Sunday, 7:00 to 9:00 PM"]]);
    expect(text(look("14 jan", [events()]))[0]).toEqual(["Nothing on Thursday Jan 14, 2027", "Nothing in the 30 days after it either."]);
  });
  it("never says a day is empty when an app did not answer", () => {
    const items = look("tomorrow", [], { failed: ["Schedule"], missing: ["event"] });
    expect(text(items)).toEqual([["Tomorrow", undefined]]);
    expect(agenda(items).says).toEqual(["Schedule did not answer, so this may not be all of it."]);
  });
  it("without a calendar says only that nothing is due", () => {
    const g = readGlance("tomorrow", { now: NOW, order: "dmy" }) as Glance;
    const items = glanceItems(g, { workspace: "w", known: together([]), failed: [], missing: [], now: NOW }, ALL.slice(1), NOW);
    expect(items[0]?.title).toBe("Nothing due tomorrow");
  });
  it("a week says which day each is on", () => {
    expect(text(look("this week", [events(ev("a", "Planning", "24", "15:00", "16:00"), ev("b", "Dinner", "26", "19:00", "21:00"))]))).toEqual([
      ["This week: 2 events", "Next: Planning in 3 hours 40 minutes"], ["Planning", "Today, 3:00 to 4:00 PM"], ["Dinner", "Saturday, 7:00 to 9:00 PM"],
    ]);
  });
});

describe("what's next", () => {
  const call = { link: "https://meet.test/x" };
  it("says how long until it, and offers Join once the call can be joined", () => {
    const near = look("what's next", [events(ev("r", "Design review", "24", "11:25", "12:00", call)), tasks(["Send invoice", "2026-12-25"])]);
    expect(text(near)).toEqual([["Next: Design review in 5 minutes", "11:25 AM to 12:00 PM"], ["Join Design review", "Opens its call"], ["Design review", "Today, 11:25 AM to 12:00 PM"], ["Send invoice", "Due tomorrow · To do"]]);
    const far = look("what's next", [events(ev("r", "Design review", "24", "15:00", "16:00", call))]);
    expect(far.map((i) => i.title)).toEqual(["Next: Design review in 3 hours 40 minutes", "Design review"]);
    expect(agenda(far).says).toEqual(["Design review has a call. You can join from 10 minutes before it starts."]);
  });
  it("names what is on now first, and says when nothing is coming", () => {
    expect(text(look("what's next", [events(ev("s", "Standup", "24", "11:00", "11:30"), ev("d", "Dinner", "27", "19:00", "21:00"))]))[0]).toEqual(["On now: Standup, until 11:30 AM", "Then Dinner, Sunday at 7:00 PM"]);
    expect(text(look("what's next", [events()]))).toEqual([["Nothing is coming up", "The next 30 days are clear."]]);
  });
});

describe("due and free", () => {
  it("due: late ones in words, then the week ahead, opening the board", () => {
    const items = look("due", [tasks(["Old thing", "2026-12-21"], ["Soon", "2026-12-28"], ["Far", "2027-01-20"])]);
    expect(text(items)).toEqual([["1 overdue, 1 due in the next 7 days", undefined], ["Old thing", "Overdue, was due Monday Dec 21 · To do"], ["Soon", "Due Monday · To do"]]);
    expect(glanceOf(items[0])).toMatchObject({ open: { appId: "dev.mini.teamboard" } });
    expect(text(look("overdue", [tasks(["Soon", "2026-12-28"])]))).toEqual([["Nothing is overdue", undefined]]);
  });
  it("free: the open stretches, each a row that opens the day", () => {
    const items = look("free today", [events(ev("p", "Planning", "24", "13:00", "14:00"))]);
    expect(text(items)).toEqual([["Free today: 11:30 AM to 1:00 PM and 2:00 to 6:00 PM", undefined], ["11:30 AM to 1:00 PM", "Today · 1 hour 30 minutes free"], ["2:00 to 6:00 PM", "Today · 4 hours free"]]);
    expect(agenda(items).parts[0]?.lines.map((l) => `${l.when} ${l.what}`)).toEqual(["11:30 AM Free until 1:00 PM", "1:00 PM Planning", "2:00 PM Free until 6:00 PM"]);
    expect(text(look("free saturday", [events()]))[0]).toEqual(["No working hours on Saturday Dec 26", "Next free time: Monday, 8:00 AM to 6:00 PM"]);
  });
  it("free: says whose hours it goes by, and calls the person's own day off one", () => {
    const working = new Map([["2026-12-24", { off: false, parts: [{ from: 600, to: 780 }, { from: 840, to: 1140 }] }], ["2026-12-25", { off: true, parts: [] }], ["2026-12-26", { off: false, parts: [{ from: 600, to: 780 }] }]]);
    const own = (q: string) => look(q, [], { known: { ...together([events()]), working } });
    expect(text(own("free today"))[0]).toEqual(["Free today: 11:30 AM to 1:00 PM and 2:00 to 7:00 PM", undefined]);
    expect(agenda(own("free today")).says).toEqual(["Your working hours are 10:00 AM to 1:00 PM and 2:00 to 7:00 PM."]);
    expect(text(own("free tomorrow"))[0]).toEqual(["No working hours tomorrow", "Next free time: Saturday, 10:00 AM to 1:00 PM"]);
    expect(agenda(own("free tomorrow")).says).toEqual(["It is a day off in your working hours."]);
    expect(agenda(own("free this week")).says).toEqual(["Goes by your working hours in Schedule."]);
    expect(agenda(look("free today", [events()])).says).toEqual(["Working hours are Monday to Friday, 8:00 AM to 6:00 PM."]);
  });
  it("does not offer free time when Schedule did not answer or is not here", () => {
    expect(text(look("free tomorrow", [], { failed: ["Schedule"], missing: ["event"] })).map((x) => x[0])).toEqual(["Free time"]);
    expect(glanceItems(readGlance("free", { now: NOW, order: "dmy" }) as Glance, null, ALL.slice(1), NOW)).toEqual([]);
  });
});

describe("in the list", () => {
  it("keeps its line's place while the apps are asked", () => {
    const items = glanceItems(readGlance("tomorrow", { now: NOW, order: "dmy" }) as Glance, null, ALL, NOW);
    expect(items.map((i) => [i.id, i.title, i.sub, glanceVerb(glanceOf(i) as GlanceData)])).toEqual([[GLANCE_ID, "Tomorrow", "Looking…", "open"]]);
  });
  it("leads, and an event the search found too is listed once, while a note called Today stays", () => {
    const items = look("today", DAY), g = readGlance("today", { now: NOW, order: "dmy" });
    const found: PaletteItem[] = [{ id: "event:x", kind: "event", title: "Planning", data: { ref: "p" } }, { id: "note:y", kind: "note", title: "Today", data: { ref: "n1" } }];
    const groups = placeGlance([{ kind: "calc", title: "Calculator", items: [{ id: "calc", kind: "calc", title: "1" }] }, { kind: "event", title: "Events", items: found.slice(0, 1) }, { kind: "note", title: "Notes", items: found.slice(1) }], g, items);
    expect(groups.map((x) => [x.title, x.items.length])).toEqual([["Calculator", 1], ["Your day", 7], ["Notes", 1]]);
  });
});

describe("while others may see the screen", () => {
  const hidden = (q: string, known: Known[]) => glanceItems(readGlance(q, { now: NOW, order: "dmy" }) as Glance, { workspace: "w", known: together(known), failed: [], missing: [], now: NOW }, ALL, NOW, true);
  const doctor = ev("d", "Doctor", "24", "15:00", "16:00", { private: true, link: "https://meet.test/d" });
  it("an event only the person sees is counted and not named, and its time stays taken", () => {
    const items = hidden("today", [events(doctor, ev("r", "Design review", "24", "11:45", "12:30"))]);
    expect(JSON.stringify(items)).not.toMatch(/Doctor|meet\.test\/d/);
    expect(text(items)[0]?.[0]).toBe("Today: 1 event");
    expect(agenda(items).says).toContain("1 private event stays hidden while you present or share your screen.");
    expect(JSON.stringify(hidden("free today", [events(doctor)])[0]?.title)).toContain("3:00");
  });
  it("a day with nothing else is not called empty", () => {
    expect(text(hidden("today", [events(doctor)]))).toEqual([["Today", "1 private event stays hidden while you present or share your screen."]]);
    expect(text(hidden("what's next", [events(doctor)]))[0]).toEqual(["What's next", "1 private event stays hidden while you present or share your screen."]);
  });
});
it("says the day an event ends on when that is days away", () => {
  const items = look("what's next", [events({ id: "t", title: "Trip", start: "2026-12-24T09:00", end: "2026-12-27T17:00", day: "2026-12-24" })]);
  expect(items[0]?.title).toMatch(/^On now: Trip, until Sunday at 5:00.PM$/);
  expect(items[1]?.sub).toMatch(/^Now, until Sunday at 5:00.PM$/);
});

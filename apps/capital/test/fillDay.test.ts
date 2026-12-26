import { describe, expect, it } from "vitest";
import type { Row } from "../src/core";
import { DAY, toMinutes, toTime } from "../src/dayTime";
import { blocksOn, eventsOn, fillOn, finishedOn, guessCategory, leftOf, lineWords, offersFor, pressWords, sameThing, type Took, toSave, withoutPlans } from "../src/fillDay";

const day = "2026-12-24";
const m = (t: string) => toMinutes(t) as number;
const took = (kind: Took["kind"], title: string, from: string, to: string, extra: Partial<Took> = {}): Took => ({ kind, title, from: m(from), to: m(to), ...extra });
const hour = (id: string, startTime: string, extra: Partial<Row> = {}): Row => ({ id, date: day, startTime, intention: `Hour ${id}`, category: "Learning", workMode: "human", status: "planned", createdAt: `${day}T00:00:00Z`, updatedAt: `${day}T00:00:00Z`, ...extra });
const offers = (t: Took[], hours: Row[] = [], until = DAY, left: string[] = []) => offersFor(t, hours, day, until, new Set(left));
const say = (t: Took[], hours: Row[] = [], until = DAY) => offers(t, hours, until).map(o => `${toTime(o.start)} ${o.title}${o.notes ? ` (${o.notes})` : ""}${o.hour ? " closes" : ""}${o.sure ? "" : " ?"}`);

describe("reading the day", () => {
  it("is off unless its own switch is on", () => {
    expect([fillOn(undefined), fillOn({ labsFillHours: 1 }), fillOn({ labsFillHours: true })]).toEqual([false, false, true]);
  });
  it("takes the person's events of that day, and says which are nameless or perhaps someone else's", () => {
    const e = (title: string, start: string, end: string, extra = {}) => ({ title, start: `${day}T${start}`, end: `${day}T${end}`, day, ...extra });
    const answer = { events: [
      e("Design\n review", "09:00", "10:00", { yours: true }), e("Theirs", "09:00", "10:00", { yours: false }), e("All hands", "11:00", "12:00"), e("A private event", "13:00", "14:00", { busy: true }),
      { title: "Night shift", start: "2026-12-23T22:00", end: `${day}T01:00`, yours: true }, { title: "Holiday", start: `${day}T00:00`, end: "2026-12-25T00:00", yours: true }, { title: "No time" }, null,
    ] };
    expect(eventsOn(answer, day, true)).toEqual([took("meeting", "Design review", "09:00", "10:00"), took("team", "All hands", "11:00", "12:00"), took("private", "A private event", "13:00", "14:00"), took("meeting", "Night shift", "00:00", "01:00")]);
    expect(eventsOn(answer, day, false)?.[1]?.kind).toBe("meeting");
    // Schedule's answer for Mini's own screens has titles: a team's workspace keeps an Only me one to itself, a personal one is all the person's.
    const own = { events: [e("Dentist", "15:00", "16:00", { yours: undefined, mine: true, private: true }), e("Theirs", "16:00", "17:00", { yours: undefined, mine: false })] };
    expect([eventsOn(own, day, true), eventsOn(own, day, false)]).toEqual([[took("private", "A private event", "15:00", "16:00")], [took("meeting", "Dentist", "15:00", "16:00")]]);
    expect(eventsOn({ events: [], problem: "Mini is locked." }, day, false)).toBeNull();
    expect(eventsOn("no", day, false)).toBeNull();
  });
  it("takes Focus's blocks with what they were for, and never guesses where a long pause was", () => {
    const at = (t: string) => new Date(`${day}T${t}:00`).toISOString();
    const answer = { digests: [
      { title: "Draft", startedAt: at("09:00"), completedAt: at("09:50"), focusedMin: 50, category: "Learning", linkedHourId: "h", linkedTaskId: "t", pauses: 2 },
      { title: "", startedAt: at("11:00"), completedAt: at("14:30"), focusedMin: 25 }, { title: "Tea in between", startedAt: at("15:00"), completedAt: at("15:32"), focusedMin: 25 },
      { title: "Other day", startedAt: "2026-12-20T09:00:00Z", completedAt: "2026-12-20T09:50:00Z", focusedMin: 50 }, { title: "Broken" }, 3,
    ] };
    expect(blocksOn(answer, day)).toEqual([
      took("focus", "Draft", "09:00", "09:50", { minutes: 50, category: "Learning", hourId: "h", taskId: "t", interruptions: 2 }),
      took("focus", "Focus block", "11:00", "11:25", { minutes: 25 }), took("focus", "Tea in between", "15:00", "15:32", { minutes: 25 }),
    ]);
    expect(blocksOn({}, day)).toBeNull();
  });
  it("takes the tasks finished that day from the done column, by their last change", () => {
    const at = (t: string) => new Date(`${day}T${t}:00`).getTime();
    const answer = { board: { columns: [{ id: "a" }, { id: "z" }] }, tasks: [
      { id: "1", title: "Send it", columnId: "z", updatedAt: at("15:40") }, { id: "2", title: "Open", columnId: "a", updatedAt: at("15:40") },
      { id: "3", title: "Bot's", columnId: "z", updatedAt: at("10:00"), assignee: "bot:x/y" }, { id: "4", title: "Old", columnId: "z", updatedAt: at("15:40") - 864e5 }, { id: "5", title: "No time", columnId: "z" },
    ] };
    expect(finishedOn(answer, day, true)).toEqual([took("task", "Send it", "15:10", "15:40", { taskId: "1" })]);
    expect(finishedOn({ ...answer, board: { columns: [{ id: "z" }] } }, day, true)).toEqual([]);
    expect(finishedOn(null, day, true)).toBeNull();
  });
});

describe("one entry for each clock hour", () => {
  it("gives the hour to what took most of it and names the rest", () => {
    expect(say([took("meeting", "Standup", "09:00", "09:15"), took("focus", "Draft", "09:20", "10:00"), took("task", "Send it", "09:10", "09:40")])).toEqual(["09:00 Draft (Also: Standup. Finished: Send it)"]);
  });
  it("counts a short block once, wherever it began, and a long one for as many hours as it lasted", () => {
    expect(say([took("focus", "Draft", "09:40", "10:30")])).toEqual(["10:00 Draft"]);
    expect(say([took("focus", "A", "09:40", "10:20"), took("focus", "B", "10:20", "11:00")])).toEqual(["09:00 A", "10:00 B (Also: A)"]);
    expect(say([took("meeting", "Workshop", "09:15", "10:45")])).toEqual(["09:00 Workshop", "10:00 Workshop"]);
    expect(say([took("meeting", "Call", "09:50", "10:10")])).toEqual(["09:00 Call"]);
    expect(say([took("meeting", "Hello", "09:00", "09:10")])).toEqual([]);
  });
  it("adds up several blocks on one thing", () => {
    const [o] = offers([took("focus", "Draft", "09:00", "09:25", { interruptions: 1 }), took("focus", "draft ", "09:30", "09:55", { interruptions: 1 }), took("meeting", "Call", "09:25", "09:55")]);
    expect(o).toMatchObject({ title: "Draft", from: "2 focus blocks, 50 minutes, 2 interruptions", interruptions: 2, notes: "Also: Call" });
  });
  it("offers only hours that are over, and nothing on top of what is planned or closed", () => {
    const list = [took("meeting", "A", "09:00", "10:00"), took("meeting", "B", "11:00", "13:00"), took("meeting", "C", "14:00", "15:00")];
    expect(say(list, [hour("x", "09:30")], m("12:59"))).toEqual(["11:00 B"]);
    expect(say(list, [hour("x", "11:30", { status: "completed" })])).toEqual(["09:00 A", "14:00 C"]);
  });
  it("leaves what it is not sure of unticked, never above what it knows, and never names it in the notes", () => {
    const list = [took("private", "A private event", "09:00", "11:00"), took("team", "All hands", "10:00", "11:00"), took("focus", "Draft", "10:30", "11:00"), took("task", "Send it", "12:10", "12:40")];
    expect(say(list)).toEqual(["09:00 A private event ?", "10:00 Draft", "12:00 Send it ?"]);
  });
  it("does not offer a finished task that was worked on in a block, or has its hour", () => {
    expect(say([took("focus", "Numbers", "09:00", "10:00", { taskId: "1" }), took("task", "Send the Q3 numbers", "14:00", "14:30", { taskId: "1" }), took("task", "Call the bank", "15:00", "15:30")], [hour("x", "08:00", { intention: "Call the bank", status: "completed" })])).toEqual(["09:00 Numbers"]);
  });
  it("offers a planned hour as closed when the day shows it, in its own place", () => {
    const rows = [hour("a", "09:00", { intention: "Design review" }), hour("b", "11:00", { intention: "Write" }), hour("c", "13:00", { intention: "Something else" })];
    const list = [took("meeting", "Design review with Ana", "09:00", "09:45"), took("focus", "Chapter one", "15:00", "15:50", { hourId: "b", interruptions: 1 }), took("meeting", "Budget", "13:00", "14:00")];
    expect(say(list, rows)).toEqual(["09:00 Design review with Ana closes", "11:00 Chapter one closes"]);
    expect(offers(list, rows)[1]).toMatchObject({ category: "Learning", from: "Planned. Focus block, 50 minutes, 1 interruption", interruptions: 1 });
    expect(offers(list, rows, m("09:59"))).toEqual([]);
    // One brought in from an old backup has no change stamp to close it by.
    expect(say(list, [{ ...rows[0], updatedAt: undefined } as Row]).some(x => x.includes("closes"))).toBe(false);
  });
  it("never takes an hour Capital put on the schedule itself as something that happened", () => {
    const at = (t: string) => new Date(`${day}T${t}:00`).getTime(), link = (title: string, from: string, to: string) => ({ eventId: title, title, start: at(from), end: at(to) });
    const list = [took("meeting", "Write", "09:00", "10:00"), took("private", "A private event", "10:00", "11:00"), took("meeting", "Review", "11:00", "12:00"), took("focus", "Write", "09:00", "09:50")];
    const links = { a: link("Write", "09:00", "10:00"), b: link("Read", "10:00", "11:00"), c: link("Review", "13:00", "14:00") };
    expect(withoutPlans(list, links, day)).toEqual([list[2], list[3]]);
    expect(withoutPlans(list, links, "2026-12-23")).toEqual(list);
  });
  it("does not offer again what was left out", () => {
    const list = [took("meeting", "A", "09:00", "10:00"), took("meeting", "B", "11:00", "12:00")];
    expect(offers(list, [], DAY, [`${day} 09:00`]).map(o => o.title)).toEqual(["B"]);
    expect(leftOf({ keys: [`${day} 09:00`, "2026-12-22 09:00", 4] }, day)).toEqual([`${day} 09:00`]);
    expect(leftOf("x", day)).toEqual([]);
  });
});

describe("names and words", () => {
  it("knows the same thing by its name", () => {
    expect([sameThing("Design review", "design-review"), sameThing("Design review", "Weekly design review"), sameThing("Call", "Call the bank"), sameThing("", "x")]).toEqual([true, true, false, false]);
  });
  it("guesses a category from the same title, then the block, then the last one used", () => {
    const rows = [hour("a", "09:00", { intention: "Mail", category: "Work & Domain Depth" }), hour("b", "10:00", { intention: "Mail", category: "Opportunity Development" }), hour("c", "11:00", { intention: "Mail", category: "Old one" })];
    expect(guessCategory("mail", rows, "Learning")).toBe("Opportunity Development");
    expect(guessCategory("New", rows, "Learning")).toBe("Learning");
    expect(guessCategory("New", [])).toBe("Work & Domain Depth");
  });
  it("says what is missing in one line", () => {
    const list = [took("meeting", "A", "09:00", "11:00"), took("meeting", "B", "11:00", "12:00"), took("focus", "C", "12:00", "13:00"), took("private", "A private event", "14:00", "15:00")];
    expect(lineWords(offers(list), "today")).toBe("5 hours of today are not here yet: 2 meetings, 1 focus block and 1 private event.");
    expect(lineWords(offers([list[2]]), "yesterday")).toBe("1 hour of yesterday is not here yet: 1 focus block.");
    expect(lineWords(offers([list[2]], [hour("x", "12:00", { intention: "C" })]), "today")).toBe("1 planned hour of today can be closed with what happened.");
  });
  it("saves each ticked hour whole, with the person's changes and no made-up rating", () => {
    const rows = [hour("p", "09:00", { intention: "Review", expectedOutput: "Notes" })];
    const list = offers([took("meeting", "Review", "09:00", "10:00"), took("focus", "Draft", "10:00", "11:00", { interruptions: 1 }), took("private", "A private event", "11:00", "12:00"), took("meeting", "Skip", "12:00", "13:00")], rows);
    expect(pressWords(list)).toBe("Add 3 hours and close 1");
    const steps = toSave(list, { [list[1].key]: { value: 4, title: " Draft two ", category: "Artifact Creation" }, [list[3].key]: { ticked: false } }, day, new Date("2026-12-24T18:00:00Z"));
    expect(steps).toEqual([
      { action: "hour.restore", input: { hour: { ...rows[0], status: "completed", actualActivity: "Review", output: "", interruptions: 0, notes: "", followUp: "" }, expectedUpdatedAt: rows[0].updatedAt } },
      { action: "hour.restore", input: { hour: { id: "fill-2026-12-24-1000", date: day, startTime: "10:00", intention: "Draft two", actualActivity: "Draft two", category: "Artifact Creation", workMode: "human", expectedOutput: "", output: "", interruptions: 1, notes: "", followUp: "", score: 4, status: "completed", createdAt: "2026-12-24T18:00:00.000Z" } } },
    ]);
  });
});

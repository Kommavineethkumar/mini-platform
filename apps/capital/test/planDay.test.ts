import { describe, expect, it } from "vitest";
import { type Row, USUAL_CATEGORY } from "../src/core";
import { toMinutes } from "../src/dayTime";
import { actionIds, backlogIdeas, dueNote, dueTasks, hoursToPlan, type Idea, inOrder, lastCategory, layOut, notYetToday, openStarts, pickedTasks, type Placed, planDayOn, sameAs, shift, shiftChoices } from "../src/planDay";

const today = "2026-12-24"; // a Thursday
const m = (t: string) => toMinutes(t) as number;
const hour = (id: string, startTime: string, extra: Partial<Row> = {}): Row => ({ id, date: today, startTime, intention: `Hour ${id}`, category: "Learning", workMode: "human", status: "planned", ...extra });
const idea = (key: string, extra: Partial<Idea> = {}): Idea => ({ key, title: key, ...extra });
const put = (...ideas: Idea[]): Placed[] => ideas.map(i => ({ idea: i, category: "Learning", start: null }));
const day = (list: Placed[]) => inOrder(list).map(p => `${p.idea.key} ${p.start === null ? "-" : p.start / 60}`);

describe("what the day can be made of", () => {
  it("is off unless its own switch is on", () => {
    expect(planDayOn(undefined)).toBe(false);
    expect(planDayOn({ labsPlanDayHours: "yes" })).toBe(false);
    expect(planDayOn({ labsPlanDayHours: true })).toBe(true);
  });
  it("reads which actions are there, whatever shape it gets", () => {
    expect([...actionIds({ actions: [{ id: "a.b.v1" }, {}, null] })]).toEqual(["a.b.v1"]);
    expect(actionIds("nothing").size).toBe(0);
  });
  it("takes the tasks picked for today in the person's order, without the done ones", () => {
    const answer = { day: today, tasks: [{ id: "2", title: " Call\n the bank ", minutes: 30, due: null, done: false }, { id: "1", title: "Slides", minutes: 60, due: today, done: false }, { id: "3", title: "Old", done: true }, { id: "", title: "x" }, 4] };
    expect(pickedTasks(answer, today)).toEqual([{ key: "task:2", title: "Call the bank", note: "30 minutes" }, { key: "task:1", title: "Slides", note: "60 minutes · Due today" }]);
    expect(pickedTasks({ error: 1 }, today)).toBeNull();
  });
  it("takes open tasks that are late or due within a week otherwise, by date", () => {
    const board = { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] };
    const t = (id: string, due: string | null, extra = {}) => ({ id, title: `Task ${id}`, due, columnId: "todo", ...extra });
    const answer = { board, tasks: [t("week", "2026-12-31"), t("late", "2026-12-20"), t("far", "2027-01-01"), t("none", null), t("finished", today, { columnId: "done" }), t("bot", today, { assignee: "agent:helper" })] };
    expect(dueTasks(answer, today, true)?.map(i => `${i.title}: ${i.note}`)).toEqual(["Task late: Overdue", "Task week: Due Thu"]);
    expect(dueTasks(answer, today, false)?.map(i => i.key)).toEqual(["task:late", "task:bot", "task:week"]);
    expect(dueTasks(null, today, true)).toBeNull();
    expect(dueNote("2026-12-25", today)).toBe("Due tomorrow");
  });
  it("says the date of a picked task that is due after the next week, never a weekday that reads as this week's", () => {
    const answer = { tasks: [{ id: "1", title: "Tax return", due: "2027-01-15", done: false }] }; // a Friday, three weeks on
    expect(pickedTasks(answer, today)?.[0]?.note).toBe(`Due ${new Date(2027, 0, 15).toLocaleDateString([], { month: "short", day: "numeric" })}`);
    expect(dueNote("2026-12-31", today)).toBe("Due Thu");
    expect(dueNote("2027-01-01", today)).not.toMatch(/Fri/);
  });
  it("takes the open backlog, the newest first, with its category", () => {
    const rows = [{ id: "a", title: "Read", category: "Learning", status: "open", minutes: 45, createdAt: "2026-12-01" }, { id: "b", title: "Post", category: "Unheard of", status: "open", createdAt: "2026-12-02" }, { id: "c", title: "Done", status: "completed" }] as Row[];
    expect(backlogIdeas(rows)).toMatchObject([{ key: "backlog:b", title: "Post", category: undefined }, { key: "backlog:a", category: "Learning", note: "45 minutes" }]);
  });
  it("offers yesterday and the same weekday last week, when they had hours", () => {
    const rows = [hour("p", "14:00", { date: "2026-12-23" }), hour("o", "09:00", { date: "2026-12-23", workMode: "agent" }), hour("w", "10:00", { date: "2026-12-17" })];
    const [yesterday, week] = sameAs(rows, today);
    expect([yesterday.label, week.label]).toEqual(["Same as yesterday", "Same as last Thursday"]);
    expect(yesterday.ideas).toMatchObject([{ title: "Hour o", prefer: 540, workMode: "agent" }, { title: "Hour p", prefer: 840 }]);
    expect(sameAs([rows[2]], today).map(s => s.label)).toEqual(["Same as last Thursday"]);
  });
  it("leaves out what already has an hour today, and guesses with the last category used", () => {
    expect(notYetToday([idea("Hour A"), idea("New")], [hour("a", "09:00")], today).map(i => i.title)).toEqual(["New"]);
    expect(lastCategory([])).toBe(USUAL_CATEGORY);
    expect(lastCategory([hour("a", "09:00", { createdAt: "2026-12-02", category: "Reflection & Optimization" }), hour("b", "10:00", { createdAt: "2026-12-01" })])).toBe("Reflection & Optimization");
  });
});

describe("laying the day out", () => {
  it("fills the free working hours from now, around what is planned", () => {
    expect(day(layOut(put(idea("a"), idea("b"), idea("c")), [hour("x", "12:00")], today, m("10:13")))).toEqual(["a 11", "b 13", "c 14"]);
    expect(openStarts([hour("x", "09:30")], today, m("07:00")).slice(0, 3)).toEqual([m("08:00"), m("10:30"), m("11:30")]);
  });
  it("gives an hour from another day its own time when that is free, else the first free one", () => {
    const list = put(idea("mail", { prefer: m("09:00") }), idea("call", { prefer: m("14:00") }), idea("late", { prefer: m("20:00") }));
    expect(day(layOut(list, [], today, m("10:13")))).toEqual(["mail 11", "late 12", "call 14"]);
  });
  it("keeps to the person's own hours, never over lunch, and has no place on a day off", () => {
    const work = [{ start: m("10:00"), end: m("13:00") }, { start: m("13:30"), end: m("19:00") }];
    expect(day(layOut(put(idea("a"), idea("b"), idea("c"), idea("d")), [], today, m("08:10"), [], work))).toEqual(["a 10", "b 11", "c 12", "d 13.5"]);
    expect(day(layOut(put(idea("early", { prefer: m("09:00") }), idea("lunch", { prefer: m("12:30") }), idea("late", { prefer: m("18:00") })), [], today, m("08:10"), [], work))).toEqual(["early 10", "lunch 11", "late 18"]);
    expect(openStarts([], today, m("17:20"), [], work)).toEqual([m("18:00")]);
    expect(openStarts([], today, m("08:00"), [], [])).toEqual([]);
    // Around an event as well.
    expect(openStarts([], today, m("08:00"), [{ start: m("10:00"), end: m("10:45"), title: "" }], work).slice(0, 3)).toEqual([m("11:00"), m("12:00"), m("13:30")]);
    expect(shiftChoices(layOut(put(idea("a")), [], today, m("16:00"), [], work), "a", [], today, m("16:00"), [], work)).toEqual([m("16:00"), m("17:00"), m("18:00")]);
    // Laid out before the hours were known: what is not worked after all is placed again.
    expect(day(layOut(layOut(put(idea("a")), [], today, m("08:00")), [], today, m("08:00"), [], work))).toEqual(["a 10"]);
  });
  it("says what does not fit instead of planning into the evening", () => {
    const list = layOut(put(idea("a"), idea("b")), [], today, m("16:20"));
    expect(day(list)).toEqual(["a 17", "b -"]);
    expect(hoursToPlan(list, today)).toHaveLength(1);
    expect(openStarts([], today, m("17:30"))).toEqual([]);
  });
  it("shifts one to a free hour, or changes places with the one there", () => {
    const list = layOut(put(idea("a"), idea("b")), [hour("x", "10:00")], today, m("08:00"));
    expect(day(list)).toEqual(["a 8", "b 9"]);
    expect(shiftChoices(list, "a", [hour("x", "10:00")], today, m("08:00")).map(x => x / 60)).toEqual([8, 9, 11, 12, 13, 14, 15, 16, 17]);
    expect(day(shift(list, "a", m("15:00")))).toEqual(["b 9", "a 15"]);
    expect(day(shift(list, "a", m("09:00")))).toEqual(["b 8", "a 9"]);
  });
  it("lays one out again when its hour has gone by or was taken", () => {
    const list = layOut(put(idea("a"), idea("b")), [], today, m("08:50"));
    expect(day(layOut(list, [], today, m("09:10")))).toEqual(["b 10", "a 11"]);
    expect(day(layOut(list, [hour("x", "09:00")], today, m("08:50")))).toEqual(["b 10", "a 11"]);
  });
  it("saves one hour each, in clock order", () => {
    const list = layOut([{ idea: idea("a", { expectedOutput: "Note", workMode: "agent" }), category: "Learning", start: null }], [], today, m("08:00"));
    expect(hoursToPlan(list, today)).toEqual([{ intention: "a", category: "Learning", workMode: "agent", expectedOutput: "Note", date: today, startTime: "08:00" }]);
  });
});

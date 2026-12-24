import { describe, expect, it } from "vitest";
import { categories, type Row } from "../src/core";
import { toMinutes, USUAL_WORK } from "../src/dayTime";
import { readWorkday } from "../src/workday";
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
    expect(lastCategory([])).toBe(categories[0]);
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
  it("goes by the working hours set in Schedule: the break is left out, and nothing before or after", () => {
    const stamp = (from: string, to: string) => ({ start: `${today}T${from}`, end: `${today}T${to}` });
    const { work } = readWorkday({ own: true, days: [{ day: today, off: false, hours: [stamp("10:30", "13:00"), stamp("14:00", "19:00")] }] }, today);
    expect(openStarts([], today, m("08:00"), [], work)).toEqual(["10:30", "11:30", "14:00", "15:00", "16:00", "17:00", "18:00"].map(m));
    expect(day(layOut(put(idea("a", { prefer: m("09:00") }), idea("b", { prefer: m("18:00") })), [], today, m("12:10"), [], work))).toEqual(["a 14", "b 18"]);
    // One that has its place already is laid out again when the hours turn out to be others.
    expect(day(layOut(layOut(put(idea("a")), [], today, m("08:00")), [], today, m("08:00"), [], work))).toEqual(["a 10.5"]);
  });
  it("counts 8 to 6 when Schedule does not say, and knows a day off they set", () => {
    const usual = { work: USUAL_WORK, dayOff: false };
    for (const bad of [null, "x", {}, { days: [] }, { days: [{ day: "2020-01-01", hours: [] }] }, { days: [{ day: today, hours: [{ start: `${today}T12:00`, end: `${today}T11:00` }] }] }]) expect(readWorkday(bad, today)).toEqual(usual);
    const off = (own: boolean) => readWorkday({ own, days: [{ day: today, off: true, hours: [{ start: `${today}T09:00`, end: `${today}T17:00` }] }] }, today);
    expect([off(true).dayOff, off(false).dayOff, off(true).work]).toEqual([true, false, [{ start: 540, end: 1020 }]]);
  });
  it("saves one hour each, in clock order", () => {
    const list = layOut([{ idea: idea("a", { expectedOutput: "Note", workMode: "agent" }), category: "Learning", start: null }], [], today, m("08:00"));
    expect(hoursToPlan(list, today)).toEqual([{ intention: "a", category: "Learning", workMode: "agent", expectedOutput: "Note", date: today, startTime: "08:00" }]);
  });
});

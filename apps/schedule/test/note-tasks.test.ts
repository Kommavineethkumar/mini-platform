// Dated to-dos from Notes in "Fit my tasks": what a to-do goes by, what an event for it says, quick ones in one block, and what
// has become of it.
import { describe, expect, it } from "vitest";
import { aboutSaid, boardTaskOf, isTaskId, plannedFor, thingsOf, todoKey, todosOf } from "../src/about";
import { fitTasks, type FitTask } from "../src/fitTasks";
import { MINUTE, addDays, dayKey, eventProblem, minuteOfDay, withoutAbout, type ScheduleEvent, type Span, type Stored } from "../src/model";
import { fitTogether, groupsOf, quickTitle } from "../src/quickThings";
import { blockSaid, blocksOf, fitBlock, freeable, keeping, leftOf, noteTasks, refOf, slippedBlocks, sortTasks, tickedTasks, withoutTime, type PlanTask } from "../src/taskBlocks";
import { USUAL } from "../src/workHours";

const NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard";
// Wednesday 7 February 2024, noon.
const at = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
const now = at(7, 12), me = { id: "u1", name: "Rico" };
const dated = (list: object[]) => ({ todos: list, more: false });
const line = (noteId: string, n: number, text: string, due: string, note = "Wedding") => ({ id: `${noteId}:${n}`, noteId, note, text, due, open: `${n}:${text} on ${due}` });
const read = (list: object[]) => noteTasks(dated(list)) ?? [];
const quickBlock = (titles: string[], start: number, o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ ...fitBlock({ of: titles.map((title) => ({ app: NOTES, task: "n1", title })), me, at: { start, end: start + titles.length * 15 * MINUTE } }) as ScheduleEvent, ...o });
const mine = (id: string, value: ScheduleEvent): Stored => ({ id, value, private: true, readOnly: false });

describe("what a to-do goes by", () => {
  it("is its note and its words, so a moved line, a new date and a renamed note change nothing", () => {
    const [was] = read([line("n1", 4, "Call the florist", "2024-02-08")]);
    const [now_] = read([line("n1", 19, "Call  the florist ", "2024-02-09", "Spring wedding")]);
    expect(now_?.id).toBe(was?.id);
    expect(now_?.note).toEqual({ id: "n1", title: "Spring wedding", at: "19:Call  the florist  on 2024-02-09" });
    expect(read([line("n1", 4, "Call the caterer", "2024-02-08")])[0]?.id).not.toBe(was?.id);
    // The same words in another note are another to-do; twice in one note they are one, since nothing tells them apart.
    expect(read([line("n1", 4, "Pay", "2024-02-08"), line("n2", 1, "Pay", "2024-02-08"), line("n1", 9, "Pay", "2024-02-09")]).map((t) => [t.note?.id, t.due])).toEqual([["n1", "2024-02-08"], ["n2", "2024-02-08"]]);
  });

  it("survives the event: long words, emoji on the cut and what is typed around it", () => {
    for (const words of ["x".repeat(300), `${"x".repeat(119)}😀 tail`, `${"x".repeat(119)} tail`, "Call\u202e the \u0007florist", "“Quote” — ünï"]) {
      const [t] = read([line("n1", 0, words, "2024-02-08")]);
      const e = t && fitBlock({ of: [refOf(t)], me, at: { start: at(8, 9), end: at(8, 9, 15) } });
      expect(e && eventProblem(e), words).toBeNull();
      expect(e && thingsOf(JSON.parse(JSON.stringify(e)) as ScheduleEvent)[0]?.key).toBe(t?.id);
      // It also is what a length is remembered under, without the words in it.
      expect(isTaskId(t?.id)).toBe(true);
      expect(t?.id).not.toContain("florist");
    }
  });

  it("takes nothing from an answer that is not one", () => {
    expect(noteTasks({})).toBeNull();
    expect(read([{}, { ...line("n1", 0, "x", "2024-02-31") }, { ...line("a b", 0, "x", "2024-02-08") }, { ...line("n1", 0, " ", "2024-02-08") }])).toEqual([]);
    expect(tickedTasks(null)).toEqual([]);
    expect(tickedTasks({ todos: [null, 3, { noteId: "n1" }, { noteId: "n1", text: "Done one", note: "Wedding" }] })).toEqual([{ id: todoKey("n1", "Done one"), title: "Done one", done: true, mine: true, note: { id: "n1", title: "Wedding" } }]);
  });
});

describe("the event", () => {
  const e = quickBlock(["Call the florist", "Pay the deposit", "Post the invitations"], at(8, 9));
  it("says each to-do it is for, and an older version, or a broken entry, still reads as an event", () => {
    expect(e.title).toBe("3 quick things");
    expect(e.about).toEqual({ app: NOTES, task: "n1", title: "Call the florist", also: [{ task: "n1", title: "Pay the deposit" }, { task: "n1", title: "Post the invitations" }] });
    expect(todosOf(e).map((t) => t.title)).toEqual(["Call the florist", "Pay the deposit", "Post the invitations"]);
    expect(boardTaskOf(e)).toBeNull();
    // Nothing about it is shown by the line every planned event has: that is the switch's own to show.
    expect(aboutSaid(e.about)).toBeNull();
    const { also: _, ...older } = e.about ?? { app: "", task: "", title: "" };
    expect(thingsOf({ about: older }).map((t) => t.title)).toEqual(["Call the florist"]);
    for (const also of ["no", [null, { task: "a b", title: "x" }, { task: "n2", title: "Fine" }], [{ task: "n1", title: "Call the florist" }], Array.from({ length: 50 }, (_x, i) => ({ task: `n${i}`, title: "x" }))]) {
      const odd = { ...e, about: { ...older, also: also as never } };
      expect(eventProblem(odd)).toBeNull();
      expect(todosOf(odd).length).toBeLessThanOrEqual(4);
    }
    expect(todosOf({ about: { ...older, also: [{ task: "n2", title: "Fine" }] } })).toHaveLength(2);
  });
  it("keeps the words out of its notes, so that none but the title stays with an event moved to a shared schedule", () => {
    expect(JSON.stringify(withoutAbout(e))).not.toMatch(/florist|deposit|invitations/);
  });
  it("is told to Notes by its note, once for each, and to no other app", () => {
    const two = quickBlock(["A", "B"], at(8, 9), { about: { app: NOTES, task: "n1", title: "A", also: [{ task: "n1", title: "B" }, { task: "n2", title: "C" }] } });
    expect(plannedFor([mine("q", two)], { app: NOTES, tasks: ["n1", "n2"] }, now).events.map((x) => x.task)).toEqual(["n1", "n2"]);
    expect(plannedFor([mine("q", two)], { app: BOARD, tasks: ["n1"] }, now).events).toEqual([]);
  });
});

describe("quick things together", () => {
  const q = (id: string, due?: string): FitTask => ({ id, minutes: 15, due });
  const span = (d: number, h1: number, h2: number): Span => ({ start: at(d, 0, h1 * 60), end: at(d, 0, h2 * 60) });
  const plan = (tasks: FitTask[], quick: string[], o: { busy?: Span[]; now?: number; from?: number } = {}) => {
    const f = fitTogether({ tasks, quick: new Set(quick), busy: o.busy ?? [], blocks: [], now: o.now ?? at(5, 7), from: o.from, hours: USUAL });
    return { f, said: f.placed.map((p) => `${(f.together.get(p.taskId) ?? [p.taskId]).join("+")} ${new Date(p.start).getDate()} ${minuteOfDay(p.start) / 60}-${minuteOfDay(p.end) / 60}`), short: f.short.map((s) => s.taskId) };
  };
  it("groups by date, at most four, as evenly as they go", () => {
    const sizes = (n: number) => groupsOf(Array.from({ length: n }, (_, i) => q(`t${i}`))).map((g) => g.length);
    expect([0, 1, 4, 5, 6, 9].map(sizes)).toEqual([[], [1], [4], [3, 2], [3, 3], [3, 3, 3]]);
    expect(groupsOf([q("late", "2024-02-09"), q("none"), q("soon", "2024-02-06")])[0]?.map((t) => t.id)).toEqual(["soon", "late", "none"]);
  });
  it("share one block beside the tasks, before the first of their dates", () => {
    expect(plan([{ id: "board", minutes: 60, due: "2024-02-05" }, q("a", "2024-02-06"), q("b", "2024-02-07"), q("c", "2024-02-06")], ["a", "b", "c"]).said).toEqual(["board 5 8-9", "a+c+b 5 9.25-10"]);
    // One past its date does not pull the others past theirs, and does not wait for a date of its own.
    expect(plan([q("old", "2024-01-30"), q("a", "2024-02-06")], ["old", "a"], { busy: [span(5, 8, 18)] }).said).toEqual(["old+a 6 8-8.5"]);
  });
  it("go as smaller groups when no open time holds them all, and one by one at last", () => {
    // Thirty minutes free on Monday and a quarter of an hour on Tuesday, all due Tuesday.
    const busy = [span(5, 8.5, 18), span(6, 8, 17.75)], due = "2024-02-06";
    const r = plan([q("a", due), q("b", due), q("c", due)], ["a", "b", "c"], { busy });
    expect(r.said).toEqual(["a+b 5 8-8.5", "c 6 17.75-18"]);
    expect(r.short).toEqual([]);
    expect(plan([q("a", due), q("b", due)], ["a", "b"], { busy: [span(5, 8, 18), span(6, 8, 18)] }).short).toEqual(["a", "b"]);
  });
  it("one alone, and none, are placed as any task is", () => {
    const tasks = [q("a", "2024-02-06"), { id: "b", minutes: 60 }];
    const plain = fitTasks({ tasks, busy: [], blocks: [], now: at(5, 7), hours: USUAL });
    expect(plan(tasks, ["a"]).f.placed).toEqual(plain.placed);
    expect(plan(tasks, []).f.placed).toEqual(plain.placed);
  });
  it("is never in two parts, starts on a quarter hour and ends before its date, over changes of clocks and weekends", () => {
    const prior = process.env.TZ;
    try {
      for (const zone of ["UTC", "Europe/Paris", "America/New_York", "Asia/Kolkata", "Australia/Lord_Howe"]) {
        process.env.TZ = zone;
        // The weeks around the changes of clocks of 2026.
        for (const start of [new Date(2026, 2, 5), new Date(2026, 2, 26), new Date(2026, 9, 22), new Date(2026, 3, 2)].map((d) => d.getTime())) {
          const tasks = Array.from({ length: 11 }, (_, i): FitTask => q(`t${i}`, dayKey(addDays(start, i % 6))));
          const f = fitTogether({ tasks, quick: new Set(tasks.map((t) => t.id)), busy: [{ start: new Date(start).setHours(8, 0), end: new Date(start).setHours(16, 45) }], blocks: [], now: new Date(start).setHours(9, 5), hours: USUAL });
          const placed = f.placed.flatMap((p) => { const ids = f.together.get(p.taskId) ?? [p.taskId]; expect(p.parts).toBe(1); expect(p.end - p.start).toBe(ids.length * 15 * MINUTE); expect(new Date(p.start).getMinutes() % 15).toBe(0); return ids.map((id) => ({ id, end: p.end })); });
          for (const p of placed) expect(dayKey(p.end) <= (tasks.find((t) => t.id === p.id)?.due ?? "")).toBe(true);
          expect([...placed.map((p) => p.id), ...f.short.map((s) => s.taskId)].sort()).toEqual(tasks.map((t) => t.id).sort());
        }
      }
    } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
  });
});

describe("the panel's list", () => {
  it("has the to-dos due in the week shown, and those up to two weeks past; none among the others", () => {
    const list = read([line("n", 1, "Three weeks ago", "2024-01-17"), line("n", 2, "Two weeks ago", "2024-01-24"), line("n", 3, "Sunday", "2024-02-11"), line("n", 4, "Next Monday", "2024-02-12")]);
    const { first, others } = sortTasks(list, { start: at(5), end: at(12) }, now);
    expect(first.map((t) => t.title)).toEqual(["Two weeks ago", "Sunday"]);
    expect(others).toEqual([]);
    // Next week shown: what is past stays, this week's is left where it is.
    expect(sortTasks(list, { start: at(12), end: at(19) }, now).first.map((t) => t.title)).toEqual(["Two weeks ago", "Next Monday"]);
    expect(withoutTime(list, [], { start: at(5), end: at(12) }, now)).toHaveLength(1);
  });
});

describe("what became of a block for to-dos", () => {
  const words = ["Call the florist", "Pay the deposit", "Post the invitations"];
  const open = (...titles: string[]): PlanTask[] => read(titles.map((t, i) => line("n1", i, t, "2024-02-08")));
  const done = (...titles: string[]): PlanTask[] => tickedTasks({ todos: titles.map((text) => ({ noteId: "n1", text })) });
  const said = (e: ScheduleEvent, tasks: PlanTask[]) => blockSaid(e, tasks, now)?.words;
  it("is said in the grid for one and for several, and only when it is known", () => {
    const one = quickBlock(["Call the florist"], at(6, 9)), three = quickBlock(words, at(6, 9)), ahead = quickBlock(words, at(8, 9));
    expect(one.title).toBe("Call the florist");
    expect([said(one, done(...words)), said(one, open(...words)), said(one, [])]).toEqual(["To-do done", "To-do not done", undefined]);
    expect([said(three, done(...words)), said(three, open(...words)), said(three, [...done("Call the florist"), ...open("Pay the deposit")])]).toEqual(["To-dos done", "To-dos not done", "Some to-dos not done"]);
    // One nobody can say anything of is never taken as done.
    expect(said(three, done("Call the florist", "Pay the deposit"))).toBeUndefined();
    expect([said(ahead, open(...words)), said(ahead, done(...words))]).toEqual([undefined, "To-dos done"]);
  });
  it("slips with what is still open, and goes on shorter with only that", () => {
    const [b] = blocksOf([mine("q", quickBlock(words, at(6, 9)))], false, now), tasks = [...done("Pay the deposit"), ...open("Call the florist", "Post the invitations")];
    if (!b) throw new Error("no block");
    expect(slippedBlocks([b], tasks, now)).toEqual([b]);
    expect(slippedBlocks([b], done(...words), now)).toEqual([]);
    const left = leftOf(b, [b], tasks, now);
    expect(keeping(b, left)).toMatchObject({ title: quickTitle(2), start: at(6, 9), end: at(6, 9, 30), about: { task: "n1", title: "Call the florist", also: [{ task: "n1", title: "Post the invitations" }] } });
    expect(keeping(b, left.slice(0, 1))).toMatchObject({ title: "Call the florist", end: at(6, 9, 15) });
    expect(keeping(b, left.slice(0, 1)).about).not.toHaveProperty("also");
    // A name and a length the person gave it are theirs.
    expect(keeping({ ...b, value: { ...b.value, title: "Errands in town", end: at(6, 11) } }, left)).toMatchObject({ title: "Errands in town", end: at(6, 11) });
    // Time ahead for one of them is enough for that one.
    const [later] = blocksOf([mine("l", quickBlock(["Call the florist"], at(8, 9)))], false, now);
    if (!later) throw new Error("no block");
    expect(leftOf(b, [b, later], tasks, now).map((t) => t.title)).toEqual(["Post the invitations"]);
  });
  it("is free only when all of it is ticked", () => {
    const blocks = blocksOf([mine("q", quickBlock(words, at(8, 9)))], false, now);
    expect(freeable(blocks, done(...words), now)).toHaveLength(1);
    expect(freeable(blocks, [...done("Call the florist", "Pay the deposit"), ...open("Post the invitations")], now)).toEqual([]);
    expect(freeable(blocks, done("Call the florist"), now)).toEqual([]);
  });
});

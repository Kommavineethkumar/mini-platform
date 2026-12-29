import { describe, expect, it } from "vitest";
import { doneId, outcomeId, stepId, taskId } from "../../../../apps/schedule/src/cameOfIt";
import { decidedWords } from "../../../../apps/notes/src/board/decided";
import { DECISION_LABEL } from "../../../../apps/teamboard/src/decisions";
import { pollKey, pollPickId, pollPickValue, pollValue } from "@mini/types/teamPolls";
import { workOf, type Goal } from "./goals";
import { chosen, latestRecap, likelyWeek, linesFor, mergeLines, oldRecaps, parseRecap, recapId, recapValue, recapsOf, saysNothing, startOff, weekChoices, weekKey, weekStart, type Lines } from "./weekRecap";

/** Thursday 24 December 2026, noon. Its Monday is the 21st. */
const NOW = new Date(2026, 11, 24, 12).getTime(), at = (d: number, h = 10) => new Date(2026, 11, d, h).getTime();
const NONE: Lines = { goals: [], done: [], decided: [], open: [] };
const entry = (week: string, value: unknown, seq = 1) => ({ id: recapId(week), value, seq, by: "u_x", at: NOW });
const task = (id: string, title: string, column: string, updatedAt: number, more: object = {}) => ({ id, title, column, updatedAt, assignee: "user:u_asha", assigneeLabel: "Asha", ...more });
const goal = (title: string, more: Partial<Goal> = {}): Goal => ({ id: title, title, tasks: [], milestones: [], shelf: [], pos: 1, at: 1, seq: 1, value: {}, ...more });
const day = (d: number) => new Date(2026, 11, d).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
const offer = (tasks: object[], more: { milestones?: object[]; open?: Goal[]; reached?: Goal[]; items?: { title: string; decided?: { text: string; at: number }[] }[] } = {}) => {
  const board = { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks }, milestones = { milestones: more.milestones ?? [] };
  return { board, milestones, work: workOf(board, milestones), goals: { open: more.open ?? [], reached: more.reached ?? [] }, items: (more.items ?? []) as never };
};

describe("what a recap holds", () => {
  it("is read back as it was kept, and cut to what may be shown", () => {
    const got = parseRecap(entry("2026-12-21", recapValue({ words: " A good\r\nweek\u0007 ", lines: { ...NONE, done: ["Copy", "Copy", "  Pictures "] } }, "Asha")));
    expect(got).toMatchObject({ week: "2026-12-21", by: "Asha", words: "A good\nweek", lines: { ...NONE, done: ["Copy", "Pictures"] } });
    const long = parseRecap(entry("2026-12-21", { v: 1, words: "x".repeat(5000), done: Array.from({ length: 200 }, (_, i) => `t${i}`), open: "no list", decided: [7, null, "b".repeat(999)] }));
    expect([long?.words.length, long?.lines.done.length, long?.lines.open, long?.lines.decided[0].length]).toEqual([1000, 30, [], 240]);
  });
  it("keeps marks of the team's apps and nothing else of them, and a recap of only those is one", () => {
    const mark = "0123456789abcdef", value = recapValue({ words: "", lines: NONE, made: [mark, mark, "Repair desk"] }, "Asha");
    expect(value.made).toEqual([mark]);
    expect(parseRecap(entry("2026-12-21", value))).toMatchObject({ made: [mark], words: "" });
    expect(recapValue({ words: "Hi", lines: NONE }, "Asha")).not.toHaveProperty("made");
  });
  it("is no recap when it says nothing, stands for no Monday, or is something else", () => {
    for (const e of [entry("2026-12-21", { v: 1, words: " ", done: [] }), entry("2026-12-22", { v: 1, words: "Hi" }), entry("nonsense", { v: 1, words: "Hi" }), entry("2026-12-21", { v: 2, words: "Hi" }), entry("2026-12-21", null), { ...entry("2026-12-21", { v: 1, words: "Hi" }), id: "goal-a" }])
      expect(parseRecap(e)).toBeNull();
    expect(saysNothing({ words: "", lines: NONE })).toBe(true);
  });
});

describe("which week", () => {
  it("means the one that is over on a Monday or Tuesday, and this one after", () => {
    expect([21, 22, 23, 24, 27].map((d) => likelyWeek(at(d)))).toEqual(["2026-12-14", "2026-12-14", "2026-12-21", "2026-12-21", "2026-12-21"]);
    expect(weekKey(at(27, 23))).toBe("2026-12-21");
    expect(weekStart("2026-12-21")).toBe(new Date(2026, 11, 21).getTime());
  });
  it("offers this week, the last, and earlier ones that have a recap", () => {
    const all = recapsOf(["2026-11-30", "2026-12-14", "2026-12-07"].map((w) => entry(w, { v: 1, words: "Hi" })));
    expect(weekChoices(all, NOW).map((c) => c.value)).toEqual(["2026-12-21", "2026-12-14", "2026-12-07", "2026-11-30"]);
    expect(weekChoices(all, NOW).slice(0, 2).map((c) => c.label)).toEqual(["This week", "Last week"]);
  });
  it("is news on Home while it is this week's or the last one's, and is thrown out after half a year", () => {
    const of = (...w: string[]) => recapsOf(w.map((x) => entry(x, { v: 1, words: "Hi" })));
    expect(latestRecap(of("2026-12-07", "2026-12-14"), NOW)?.week).toBe("2026-12-14");
    expect(latestRecap(of("2026-12-07"), NOW)).toBeNull();
    // Written by a clock that is ahead: not before that week has begun.
    expect(latestRecap(of("2026-12-28"), NOW)).toBeNull();
    expect(oldRecaps(["2026-05-04", "2026-12-14"].map((w) => entry(w, { v: 1, words: "Hi" })), NOW).map((r) => r.week)).toEqual(["2026-05-04"]);
  });
});

describe("the lines Mini offers", () => {
  it("says what was finished that week and nobody's name", () => {
    const o = offer([task("a", "Write the copy", "done", at(22)), task("b", "Take the pictures", "done", at(23)), task("c", "Old one", "done", at(16)), task("d", "Check phones", "todo", at(23))], { milestones: [{ id: "m", title: "Beta", status: "closed", updatedAt: at(22) }] });
    const now = linesFor(o, "2026-12-21", NOW);
    expect(now.done).toEqual(["Milestone: Beta", "Take the pictures", "Write the copy"]);
    expect(linesFor(o, "2026-12-14", NOW).done).toEqual(["Old one"]);
    expect(JSON.stringify(now)).not.toContain("Asha");
  });
  it("says what is late or due soon by its day, and the rest as a number", () => {
    const o = offer([task("a", "Late", "todo", at(1), { due: "2026-12-22" }), task("b", "Soon", "todo", at(1), { due: "2026-12-25" }), task("c", "Far", "todo", at(1), { due: "2027-03-01" }), task("d", "No day", "todo", at(1))], { milestones: [{ id: "m", title: "Beta", status: "open", dueDate: "2026-12-28" }] });
    expect(linesFor(o, "2026-12-21", NOW).open).toEqual([`Milestone: Beta, due ${day(28)}`, `Late, was due ${day(22)}`, `Soon, due ${day(25)}`, "2 more open tasks on the board"]);
    expect(linesFor(offer([task("d", "No day", "todo", at(1))]), "2026-12-21", NOW).open).toEqual(["1 open task on the board"]);
    expect(linesFor(offer([]), "2026-12-21", NOW)).toEqual(NONE);
  });
  it("says what was decided that week, with what it is about", () => {
    const o = offer([], { items: [{ title: "Pricing note", decided: [{ text: "Yearly plans only", at: at(23) }, { text: "Old", at: at(9) }] }, { title: "Launch", decided: [{ text: "We go in January", at: at(21) }] }, { title: "Quiet" }] });
    expect(linesFor(o, "2026-12-21", NOW).decided).toEqual(["Launch: We go in January", "Pricing note: Yearly plans only"]);
  });
  it("says what a meeting decided, by the meeting, and nothing of one that is gone", () => {
    const start = at(22), place = { event: "e1", start, of: start }, event = { title: "Design review", kind: "meeting", start, end: start + 36e5, host: { id: "u_asha", name: "Asha" }, attendees: [] };
    const row = (id: string, value: unknown) => ({ id, value, seq: 1, by: "u_asha", at: NOW }), o = (key: string, text: string, t: number, more: object = {}) => row(outcomeId(`p~${key}~u_asha`, start), { ...place, text, at: t, name: "Asha", ...more });
    const talk = [o("aaaaaaaa", "We open on a Tuesday", at(22), { about: "Which day?" }), o("bbbbbbbb", "From last week", at(16)), o("cccccccc", "Of an event that is gone", at(22), { event: "e2" }), row("p~dddddddd~u_asha", { ...place, text: "Only a point", at: at(22), name: "Asha" }), row("o~x~nonsense", 4)];
    const got = linesFor({ ...offer([]), events: [row("e1", event), row("e3", null)], talk }, "2026-12-21", NOW);
    expect(got).toEqual({ ...NONE, decided: ["Design review: We open on a Tuesday"] });
    expect(JSON.stringify(got)).not.toContain("Asha");
  });
  it("has a meeting's next steps that are no task and that nobody ticked off as still open, and never whose they are", () => {
    const start = at(22), place = { event: "e1", start, of: start }, event = { title: "Design review", kind: "meeting", start, end: start + 36e5, host: { id: "u_asha", name: "Asha" }, attendees: [] };
    const row = (id: string, value: unknown) => ({ id, value, seq: 1, by: "u_asha", at: NOW }), id = (n: number) => stepId(`aaaaaaa${n}`, "u_asha");
    const step = (n: number, text: string, more: object = {}) => row(id(n), { ...place, text, at: at(22) + n, name: "Asha", who: { id: "u_ben", name: "Ben" }, ...more });
    const talk = [step(1, "Book the room"), step(2, "Ask legal", { due: "2026-12-29" }), step(3, "On the Board"), step(4, "Ticked off"), step(5, "Said the week after", { at: at(29) }), step(6, "Of an event that is gone", { event: "e2" }),
      row(taskId(id(3)), { state: "made", name: "Asha", task: "t1" }), row(doneId(id(4)), { done: true, at: at(23), name: "Ben" })];
    const o = { ...offer([task("t1", "On the Board", "todo", at(22))]), events: [row("e1", event)], talk }, got = linesFor(o, "2026-12-21", NOW);
    expect(got.open).toEqual(["Design review: Book the room", `Design review: Ask legal, due ${day(29)}`, "1 open task on the board"]);
    expect(JSON.stringify(got)).not.toMatch(/Asha|Ben/);
  });
  it("says what a poll came to in the week it closed, and nothing of one that is open or level", () => {
    const poll = (id: string, text: string, picks: number[], closed: number | null, asked = at(20)) => {
      const q = { id, by: "u_ben", asked, question: { text, answers: ["Soup", "Pizza"], several: false } };
      return [...picks.map((n, i) => ({ id: pollPickId(q, `u_${i}`), by: `u_${i}`, seq: i + 1, at: at(20, 11), value: pollPickValue(q, [n]) })),
        { id: pollKey(id, q.by), by: q.by, seq: 9, at: closed ?? asked, value: pollValue({ ...q, byName: "Ben", ...(closed ? { closed: { people: picks.length } } : {}) }) }];
    };
    const asked = [...poll("a", "Where do we eat?", [1, 1, 0], at(22)), ...poll("b", "Level?", [0, 1], at(22)), ...poll("c", "Nobody?", [], at(22)), ...poll("d", "Open?", [1], null), ...poll("e", "Last week?", [0], at(20, 15))];
    expect(linesFor({ ...offer([]), asked }, "2026-12-21", NOW).decided).toEqual(["Poll: Where do we eat? Pizza"]);
    expect(linesFor({ ...offer([]), asked }, "2026-12-14", NOW).decided).toEqual(["Poll: Last week? Soup"]);
  });
  it("takes a decision on the board as decided once it says so, and not as work that is open or finished", () => {
    const made = { labels: ["decision"], createdAt: at(22) }, note = decidedWords("2026-12-22", "Launch meeting", "2026-12-24");
    const o = offer([
      task("a", "Yearly plans only", "todo", at(23), { labels: [DECISION_LABEL], createdAt: at(22), notes: note }), task("b", "Which name?", "todo", at(23), made), task("c", "We rent the room", "done", at(23), made),
      task("d", "Ship in two steps", "todo", at(23), { labels: ["Decision", "Workshop"], createdAt: at(23, 12) }), task("e", "Of last week", "todo", at(23), { ...made, createdAt: at(16), notes: note }), task("f", "Call the printer", "done", at(23), { notes: "Decided on the phone" }),
    ]);
    expect(linesFor(o, "2026-12-21", NOW)).toEqual({ ...NONE, done: ["Call the printer"], decided: ["Yearly plans only", "We rent the room", "Ship in two steps"], open: ["1 open task on the board"] });
  });
  it("says how far each goal is, and which one was reached", () => {
    const o = offer([task("a", "A", "done", at(22)), task("b", "B", "todo", at(22))], { open: [goal("Open the beta", { tasks: ["a", "b"], day: "2026-12-23" }), goal("Learn")], reached: [goal("Hire", { reached: at(22) }), goal("Old", { reached: at(2) })] });
    expect(linesFor(o, "2026-12-21", NOW).goals).toEqual(["Hire: reached", `Open the beta: 1 of 2 done, was due ${day(23)}`, "Learn"]);
  });
});

it("a recap that is there keeps its lines, and what is new beside it waits for a tick", () => {
  const kept = { ...NONE, done: ["Copy"] }, offered = { ...NONE, done: ["Pictures", "Copy"], open: ["Phones"] };
  const all = mergeLines(kept, offered);
  expect(all.done).toEqual(["Copy", "Pictures"]);
  expect(chosen(all, startOff(kept, offered))).toEqual(kept);
  expect(chosen(mergeLines(null, offered), startOff(null, offered))).toEqual(offered);
});

import { describe, expect, it } from "vitest";
import { madeWords, rowProblem, sortOut, turned, withoutWhen, type SortContext } from "../src/sortout/model";
import type { BoardNow } from "../src/board/model";

// Thursday 24 December 2026, 10:00.
const NOW = new Date(2026, 11, 24, 10).getTime();
const board = (over: Partial<BoardNow> = {}): BoardNow => ({ personal: true, name: null, people: [{ id: "me", name: "You" }], tasks: [], whole: true, needs: [], ...over });
const ctx = (over: Partial<SortContext> = {}): SortContext => ({ now: NOW, written: NOW, me: "me", board: board(), sent: [], planned: [], ...over });
const of = (text: string, over: Partial<SortContext> = {}) => sortOut(`# Launch meeting\n\n${text}`, ctx(over)).rows;
const short = (text: string, over: Partial<SortContext> = {}) => of(text, over).map((r) => [r.is, r.as, r.title, ...(r.is === "event" ? [`${r.date} ${r.time} ${r.minutes}`] : r.is === "task" ? [r.due] : [])]);

const NOTE = `Talked for an hour with everyone.

## Decisions
- We open on Saturday 6 March
- One stage, not two

## Actions
- Maya: send the guest list by 12 January
- Book the photographer

- [ ] Order the chairs by Monday
- [x] Pay the deposit
- Site visit Tuesday 3pm
- Dry run on 5 Jan, 10:00-11:30
- Press day 9 Jan
Who brings the extra chairs?
`;

describe("a meeting note", () => {
  it("becomes tasks, events, and what stays, in the note's own order", () => {
    expect(short(NOTE)).toEqual([
      ["stay", "Decision", "We open on Saturday 6 March"],
      ["stay", "Decision", "One stage, not two"],
      ["task", "To-do", "Maya: send the guest list", "2027-01-12"],
      ["task", "To-do", "Book the photographer", null],
      ["task", "To-do", "Order the chairs", "2026-12-28"],
      ["event", "To-do", "Site visit", "2026-12-29 15:00 60"],
      ["event", "To-do", "Dry run", "2027-01-05 10:00 90"],
      ["task", "To-do", "Press day", "2027-01-09"],
      ["stay", "Open question", "Who brings the extra chairs?"],
    ]);
  });
  it("says nothing of plain sentences, headings, tables, quotes, code and what is done", () => {
    expect(of("Good energy today.\n\n| a | b |\n| - | - |\n| Mon 3pm | x |\n\n> Call Tuesday 3pm\n\n```\n- [ ] not this\n```\n- [x] Done")).toEqual([]);
  });
  it("reads a deadline with an hour as a deadline, and an hour with a day as a place to be", () => {
    expect(short("- [ ] Send the deck by Friday 5pm\n- [ ] Call Theo Monday at 4\n- [ ] Lunch tomorrow 12:30 for 45 min")).toEqual([
      ["task", "To-do", "Send the deck", "2026-12-25"], ["event", "To-do", "Call Theo", "2026-12-28 16:00 60"], ["event", "To-do", "Lunch", "2026-12-25 12:30 45"]]);
  });
  it("keeps a plain line with a day and no time in the note, and says what to press", () => {
    const [r] = of("Press day is 9 January");
    expect([r?.is, r?.as, r?.hint]).toEqual(["stay", "Date", "It names a day and no time. Choose Event to give it one."]);
  });
  it("goes by the day the note was written, while that is not long ago, and leaves out a time that is over", () => {
    const written = new Date(2026, 11, 21, 9).getTime();
    expect(of("- Call tomorrow 3pm", { written })[0]).toMatchObject({ is: "stay", date: "2026-12-22", hint: "That time has gone by." });
    expect(of("- Call tomorrow 3pm", { written: NOW - 90 * 86_400_000 })[0]).toMatchObject({ is: "event", date: "2026-12-25" });
  });
});

describe("the people and the board", () => {
  const team = board({ personal: false, people: [{ id: "u1", name: "Maya Ode" }, { id: "u2", name: "Theo Lind" }] });
  it("gives a task to the one person a name fits, and says when none does", () => {
    const [maya, sam] = of("- [ ] Maya: send the list\n- [ ] Sam: book it", { board: team });
    expect([maya?.who, maya?.title]).toEqual(["u1", "Send the list"]);
    expect([sam?.who, sam?.title]).toEqual([null, "Sam: book it"]);
    expect(sam?.hint).toContain("Nobody here is called “Sam”");
  });
  it("never offers again what is on Board or on Schedule, boxes and plain lines alike", () => {
    const sent = [{ key: "a", board: "b", words: "Book the photographer", title: "Book the photographer", id: "tsk_1", at: 1 }, { key: "b", board: "b", words: "Order chairs", title: "Order chairs", id: "tsk_2", at: 1 }];
    const on = board({ tasks: [{ id: "tsk_1", title: "Book the photographer", column: "Doing", done: false, who: null }, { id: "tsk_2", title: "Order chairs", column: "Done", done: true, who: null }] });
    const rows = of("## Actions\n- Book the photographer\n- [ ] Order chairs\n- Site visit Tuesday 3pm", { board: on, sent, planned: [{ id: "e1", start: "2026-12-29T15:00" }] });
    expect(rows.map((r) => r.there)).toEqual([{ app: "board", id: "tsk_1", column: "Doing" }, { app: "board", id: "tsk_2", column: "Done" }, { app: "schedule", day: "2026-12-29" }]);
  });
  it("a task there with the same title is asked about, not made again", () => {
    const on = board({ tasks: [{ id: "tsk_9", title: "Order chairs", column: "To do", done: false, who: null }] });
    expect(of("- [ ] Order chairs", { board: on })[0]).toMatchObject({ is: "stay", hint: "A task on Board already has this title." });
  });
  it("without Board or Schedule what would go there stays, or goes to the one that is here", () => {
    expect(of("- [ ] Order chairs", { board: null })[0]?.is).toBe("stay");
    expect(of("- [ ] Call Theo Monday at 4", { planned: null })[0]).toMatchObject({ is: "task", due: "2026-12-28" });
  });
});

describe("words and checks", () => {
  it("takes the day and time out of a name and never leaves it empty", () => {
    expect(withoutWhen("Review with Ana on Tuesday 5 Jan at 3pm")).toBe("Review with Ana");
    expect(withoutWhen("Tuesday 3pm: kick-off")).toBe("Kick-off");
    expect(withoutWhen("Tuesday 3pm")).toBe("Tuesday 3pm");
    expect(withoutWhen("Call 24 people")).toBe("Call 24 people");
  });
  it("an event needs a time that is still to come", () => {
    const [r] = of("Press day is 9 January");
    if (!r) throw new Error("no row");
    expect(rowProblem(r, NOW)).toBeNull();
    const event = turned(r, "event");
    expect([rowProblem(event, NOW), rowProblem({ ...event, time: "09:00" }, NOW), rowProblem({ ...event, date: "2026-12-24", time: "09:00" }, NOW), rowProblem({ ...event, title: " " }, NOW)]).toEqual(["Choose a time.", null, "That time has gone by.", "Give it a name."]);
    expect([madeWords(3, 1), madeWords(0, 2), madeWords(0, 0)]).toEqual(["3 tasks and 1 event", "2 events", ""]);
  });
});

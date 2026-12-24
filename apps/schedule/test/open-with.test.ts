// "Open with Asha": whose a task is, what is asked of Notes and Board, and the words of a row.
import { describe, expect, it, vi } from "vitest";
import { ABOUT_TODOS, BOARD_PEOPLE, BOARD_TASKS, askOpenWith, dueWords, factSaid, headSaid, noteRows, noteWords, othersWith, ownBoardRows, severalPeople, teamBoardRows, titleFor, together } from "../src/openWith";
import { need, row } from "./labsHarness";

const NOW = new Date(2026, 11, 24, 9).getTime();
const me = { id: "u1", name: "Rico Sol" }, asha = { id: "u2", name: "Asha Rao" }, ben = { id: "u3", name: "Ben Ode" };
const names = [asha.name, ben.name];
const board = { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] };
const task = (id: string, title: string, o: object = {}) => ({ id, title, column: "To do", columnId: "todo", assignee: null, due: null, createdBy: me.name, ...o });
const people = { people: [me, asha, ben] };
const todo = (o: object = {}) => ({ noteId: "n_a", note: "Trip", text: "Send the slides", open: "2:Asha: send the slides", person: asha.name, date: "2026-12-17", ...o });

describe("the people on an event", () => {
  it("are the host and who is on it, once each, never the person", () => {
    const e = (row("a", { host: asha, attendees: [me, ben, { id: "x", name: "asha rao" }] }).value) as Parameters<typeof othersWith>[0];
    expect(othersWith(e, me)).toEqual([asha, ben]);
    expect(othersWith({ host: me, attendees: [] }, me)).toEqual([]);
  });
});

describe("a name at the start of a task's title", () => {
  it("is read as Notes reads a to-do", () => {
    expect(titleFor("Asha: send the slides", names)).toEqual({ who: asha.name, words: "Send the slides" });
    expect(titleFor("@Asha Rao send the slides", names)).toEqual({ who: asha.name, words: "Send the slides" });
    expect(titleFor("Lena and Ben: book it", names)).toEqual({ who: ben.name, words: "Lena and Ben: book it" });
    for (const t of ["Ashanti: call", "@Ashanti call", "Asha Patel: call", "Call Asha", "Asha", "Asha's slides: check"]) expect(titleFor(t, names), t).toBeNull();
    expect(titleFor("Asha: send it", ["Asha Rao", "Asha Patel"])).toBeNull();
    expect(titleFor("Asha Patel: send it", ["Asha Rao", "Asha Patel"])?.who).toBe("Asha Patel");
  });
});

describe("the Board", () => {
  it("in a personal space gives open tasks that start with a name, by date", () => {
    const out = { board, tasks: [task("t1", "Ben: later"), task("t2", "Asha: contract", { due: "2026-12-25" }), task("t3", "Asha: over", { column: "Done", columnId: "done" }), task("t4", "Buy milk")] };
    expect(ownBoardRows(out, names, NOW).map((r) => [r.id, r.words, r.who, r.fact])).toEqual([["board:t2", "Contract", asha.name, "Board, due tomorrow"], ["board:t1", "Later", ben.name, "Board"]]);
    expect(ownBoardRows(out, names, NOW)[0]).toMatchObject({ open: { app: "dev.mini.teamboard", view: "main", params: { task: "t2" } }, bring: { text: "Asha: contract", from: { app: "dev.mini.teamboard", label: "Board", params: { task: "t2" } } } });
  });
  it("in a team gives what the person made for them, and what of theirs waits on them", () => {
    const out = { board, tasks: [
      task("t1", "Prepare the demo", { assignee: asha.name, due: "2026-12-20" }),
      task("t2", "Somebody else's ask", { assignee: asha.name, createdBy: "Lena" }),
      task("t3", "Finished", { assignee: asha.name, column: "Done", columnId: "done" }),
      task("t4", "Launch post", { assignee: me.name, createdBy: "Lena", blocked: true, blockedBy: ["Somebody else's ask"] }),
      task("t5", "Two of that name", { assignee: me.name, blocked: true, blockedBy: ["Twin"] }), task("t6", "Twin", { assignee: asha.name, createdBy: "Lena" }), task("t7", "Twin", { assignee: "Lena", createdBy: "Lena" }),
      task("t8", "Not mine", { assignee: "Lena", createdBy: "Lena", blocked: true, blockedBy: ["Somebody else's ask"] }),
      task("t9", "An agent's", { assignee: "agent:Asha Rao" }),
    ] };
    expect(teamBoardRows(out, people, [asha, ben], me, NOW).map((r) => [r.id, r.who, r.fact])).toEqual([["board:t1", asha.name, "Board, was due Dec 20"], ["board:t4", asha.name, "Board, waits on Asha"]]);
    // Two people of one name on the board: a name in the list says neither.
    expect(teamBoardRows(out, { people: [me, asha, ben, { id: "u9", name: "Asha Rao" }] }, [asha], me, NOW)).toEqual([]);
    // The person is not known there, so what they made is not either.
    expect(teamBoardRows(out, { people: [asha] }, [asha], me, NOW)).toEqual([]);
  });
  it("finds someone who was typed by first name, while only one there has it", () => {
    const out = { board, tasks: [task("t1", "Prepare the demo", { assignee: asha.name })] }, typed = { id: "asha", name: "Asha" };
    expect(teamBoardRows(out, people, [typed], me, NOW)).toMatchObject([{ who: "Asha" }]);
    expect(teamBoardRows(out, { people: [me, asha, { id: "u9", name: "Asha Patel" }] }, [typed], me, NOW)).toEqual([]);
  });
});

describe("Notes", () => {
  it("gives rows that open the note at the line; anything odd is left out", () => {
    const [r] = noteRows({ todos: [todo(), todo({ noteId: "../x" }), todo({ person: "Lena" }), todo({ open: "x" }), todo({ text: 5 }), null] }, names, NOW);
    expect(noteRows({ todos: [todo(), null] }, names, NOW)).toHaveLength(1);
    expect(r).toEqual({ id: "notes:n_a:2:Asha: send the slides", words: "Send the slides", who: asha.name, fact: "from Trip, Dec 17",
      open: { app: "dev.mini.notes", view: "main", params: { noteId: "n_a", todo: "2:Asha: send the slides" } },
      bring: { text: "Asha: Send the slides", from: { app: "dev.mini.notes", label: "Notes", params: { noteId: "n_a" } } } });
    for (const bad of [null, "x", { todos: {} }]) expect(noteRows(bad, names, NOW)).toEqual([]);
  });
});

describe("what is asked", () => {
  const all = new Set([ABOUT_TODOS, BOARD_TASKS, BOARD_PEOPLE]);
  const ask = async (o: Partial<Parameters<typeof askOpenWith>[1]>, answer: (a: string) => unknown = () => ({ todos: [todo()] })) => {
    const invoke = vi.fn(async (action: string, _input: unknown) => answer(action));
    const { notes, board } = askOpenWith({ invoke }, { people: [asha, ben], me, team: false, here: all, now: NOW, ...o });
    return { notes: await notes, board: await board, asked: invoke.mock.calls };
  };
  it("is the names alone, and nothing of an app that is not here", async () => {
    expect((await ask({})).asked).toEqual([[ABOUT_TODOS, { people: names, limit: 50 }], [BOARD_TASKS, { limit: 500 }]]);
    expect((await ask({ team: true })).asked.map(([a]) => a)).toEqual([ABOUT_TODOS, BOARD_TASKS, BOARD_PEOPLE]);
    expect((await ask({ here: new Set() })).asked).toEqual([]);
    expect((await ask({ team: true, here: new Set([BOARD_TASKS]) })).asked).toEqual([]);
    expect((await ask({ people: [] })).asked).toEqual([]);
  });
  it("one app that fails leaves the other's", async () => {
    const got = await ask({}, (a) => { if (a === BOARD_TASKS) throw new Error("no"); return { todos: [todo()] }; });
    expect([got.notes.length, got.board.length]).toEqual([1, 0]);
  });
  it("a first name the person has too is nobody's", async () => {
    const own = { id: "u1", name: "Asha Kim" };
    const got = await ask({ me: own }, (a) => (a === BOARD_TASKS ? { board, tasks: [task("t1", "Asha: send it"), task("t2", "Asha Kim: mine"), task("t3", "Asha Rao: hers")] } : { todos: [todo({ person: own.name })] }));
    expect(got.asked[0]).toEqual([ABOUT_TODOS, { people: [...names, own.name], limit: 50 }]);
    expect(got.notes).toEqual([]);
    expect(got.board.map((r) => r.id)).toEqual(["board:t3"]);
  });
});

describe("the words", () => {
  const rows = noteRows({ todos: [todo(), todo({ open: "3:Ben: x", person: ben.name, text: "Book it" })] }, names, NOW), first = need(rows[0], "a row");
  it("names who something is open with, and whose a row is only when there are several", () => {
    expect(headSaid(rows, names)).toBe("Open with Asha and Ben: 2");
    expect(headSaid(rows.slice(0, 1), names)).toBe("Open with Asha: 1");
    expect(headSaid(rows.slice(0, 1), ["Asha Rao", "Asha Patel"])).toBe("Open with Asha Rao: 1");
    expect(headSaid([...rows, ...["C X", "D X"].map((who) => ({ ...first, who }))], [...names, "C X", "D X"])).toBe("Open with Asha, Ben and 2 others: 4");
    expect(factSaid(first, severalPeople(rows), names)).toBe("Asha · from Trip, Dec 17");
    expect(factSaid(first, false, names)).toBe("from Trip, Dec 17");
    expect(factSaid({ ...first, fact: "Board, waits on Asha" }, true, names)).toBe("Board, waits on Asha");
  });
  it("says a day in short, and the day in a note's title once", () => {
    expect(["2026-12-24", "2026-12-25", "2026-12-28", "2027-01-09", "2026-12-20"].map((d) => dueWords(d, NOW))).toEqual(["due today", "due tomorrow", "due Mon", "due Jan 9, 2027", "was due Dec 20"]);
    const full = new Date(2026, 11, 17).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
    expect(noteWords(`Design review, ${full}`, "2026-12-17", NOW)).toBe("from Design review, Dec 17");
    expect(noteWords("Standup, 17. Dezember 2026", "2026-12-17", NOW)).toBe("from Standup, 17. Dezember 2026");
    expect(noteWords("Trip", undefined, NOW)).toBe("from Trip");
  });
  it("a to-do that is a task on the Board too is said once", () => {
    const tasks = ownBoardRows({ board, tasks: [task("t1", "Asha: send the slides")] }, names, NOW);
    expect(together(tasks, rows).map((r) => r.id)).toEqual(["board:t1", rows[1]?.id]);
  });
});

// To-dos from notes in Plan today: what is trusted of Notes' answer and of what was kept, and how a picked one stands.
import { describe, expect, it } from "vitest";
import { datedAsk, lineOf, noteBeside, openTodo, readDated, readTicked, standing, todoId } from "../src/noteTodos";
import type { NotesSaid } from "../src/noteTodos";
import { addPicks, boardLine, goneTodos, leftOver, markTodo, parseKept, picksOn, setLength, todayTasks } from "../src/todayPicks";
import type { Kept, Planned } from "../src/todayPicks";

const DAY = "2026-12-24";
const answer = (o: object = {}) => ({ id: "n1:2", noteId: "n1", note: "Home", text: "Call the bank", due: DAY, open: "2:Call the bank by Dec 24", ...o });
const said = (todos: unknown[], more = false): NotesSaid => { const r = readDated({ todos, more }, DAY); if (!r) throw new Error("no answer"); return { ...r, ticked: new Set() }; };
const picked = (o: object = {}, done?: true): Planned & { todo: NonNullable<Planned["todo"]> } => {
  const t = answer(o), id = todoId({ noteId: t.noteId, at: t.open });
  return { id: id ?? "", minutes: 30, todo: { noteId: t.noteId, at: t.open, title: t.text, due: t.due, ...(done ? { done } : {}) } };
};
const keep = (...picks: unknown[]) => ({ v: 1, days: { [DAY]: { picks } } });

describe("what Notes answers", () => {
  it("is asked for today and before, in one ask", () => expect(datedAsk(DAY)).toEqual({ today: DAY, from: "2025-12-23", to: DAY }));
  it("keeps the words, the note, the date and the line, and leaves out what is odd or dated later", () => {
    const s = said([answer(), answer({ noteId: "n2", due: "2026-12-25" }), answer({ noteId: "n 3" }), answer({ open: "no line" }), answer({ text: " " }), answer({ due: "soon" }), answer({ open: `1:${"x".repeat(3000)}` }), null, 4]);
    expect([...s.open.values()]).toEqual([{ id: picked().id, noteId: "n1", at: "2:Call the bank by Dec 24", title: "Call the bank", due: DAY, note: "Home" }]);
    for (const odd of [null, "x", [], {}, { todos: "no" }]) expect(readDated(odd, DAY)).toBeNull();
  });
  it("knows a to-do by its note and words, wherever its line is", () => {
    expect(picked({ open: "9:Call the bank by Dec 24" }).id).toBe(picked().id);
    expect(picked({ open: "2:Call the bank by Dec 23" }).id).not.toBe(picked().id);
    expect(picked({ noteId: "n2" }).id).not.toBe(picked().id);
    expect(lineOf("12:Buy 3: eggs")).toEqual({ line: 12, text: "Buy 3: eggs" });
  });
  it("opens the note at the line, and names the note only when that says more than the to-do", () => {
    expect(openTodo(picked().todo)).toEqual({ app: "dev.mini.notes", view: "main", params: { noteId: "n1", todo: "2:Call the bank by Dec 24" } });
    expect([noteBeside({ title: "Call the bank", note: "Home" }), noteBeside({ title: "Call the bank", note: "Call the bank by Dec 24" })]).toEqual(["Home", ""]);
  });
});

describe("what is kept", () => {
  it("comes back as it was, with its length and its tick, and is left out when it was damaged", () => {
    const p = picked();
    expect(picksOn(parseKept(keep(p, { id: "tsk_1", minutes: 45 }), DAY), DAY)).toEqual([p, { id: "tsk_1", minutes: 45 }]);
    expect(picksOn(parseKept(keep({ ...p, id: "tsk_1" }, { ...p, todo: { ...p.todo, at: "2:Something else" } }, { ...p, todo: 1 }), DAY), DAY)).toEqual([]);
    let k: Kept = addPicks(parseKept(null, DAY), DAY, [p]);
    k = markTodo(setLength(k, DAY, p.id, 90), DAY, p.id, true);
    expect(picksOn(parseKept(k, DAY), DAY)).toEqual([{ ...p, minutes: 90, todo: { ...p.todo, done: true } }]);
    expect(picksOn(markTodo(k, DAY, p.id, false), DAY)).toEqual([{ ...p, minutes: 90 }]);
  });
  it("is still a list a Board from before this can read: ids and minutes", () => {
    for (const p of addPicks(parseKept(null, DAY), DAY, [picked()]).days[DAY]?.picks ?? []) expect([typeof p.id, p.id.length <= 200, p.minutes]).toEqual(["string", true, 30]);
  });
});

describe("how a picked one stands", () => {
  const p = picked(), none = said([]);
  it("is open, done or gone, and is not called gone when Notes did not list everything", () => {
    expect(standing(p, said([answer({ open: "7:Call the bank by Dec 24" })]))).toBe("open");
    expect(standing(picked({}, true), none)).toBe("done");
    expect(standing(picked({}, true), said([answer()]))).toBe("open"); // opened again in Notes
    expect(standing(p, { ...none, ticked: readTicked({ todos: [{ noteId: "n1", text: "Call the bank" }] }, [p]) })).toBe("done");
    expect(standing(p, { ...none, ticked: readTicked({ todos: [{ noteId: "n2", text: "Call the bank" }] }, [p]) })).toBe("gone");
    expect(standing(p, said([], true))).toBe("open");
    expect(readTicked("x", [p]).size).toBe(0);
  });
  it("counts in the day's list with the line as it is now, and is left out without Notes or once it is gone", () => {
    const now = said([answer({ open: "7:Call the bank by Dec 24" })]);
    const list = todayTasks([p, picked({ noteId: "n9" })], [], "done", now);
    expect(list.map((x) => [x.task.title, x.minutes, x.done, x.todo?.at])).toEqual([["Call the bank", 30, false, "7:Call the bank by Dec 24"]]);
    expect(boardLine(list)).toEqual({ text: "Today: 0 of 1 done", next: "Call the bank" });
    expect(todayTasks([p], [], "done")).toEqual([]);
    expect(goneTodos([p, picked({ noteId: "n9" })], now).map((x) => x.todo.noteId)).toEqual(["n9"]);
    expect(goneTodos([p], null)).toEqual([]);
  });
  it("is brought along from the last plan while it is open", () => {
    const k: Kept = { v: 1, days: { "2026-12-23": { picks: [p] } } };
    expect(leftOver(k, DAY, (id) => said([answer()]).open.has(id))?.picks).toEqual([p]);
  });
});

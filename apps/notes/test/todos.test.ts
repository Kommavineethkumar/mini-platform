import { describe, expect, it } from "vitest";
import { addDays, countTodos, dueOf, filterTodos, findTodo, groupTodos, plainWords, setTodo, todosIn, weekEnd } from "../src/todos/model";

const TODAY = "2026-12-24"; // a Thursday
const due = (s: string) => dueOf(s, TODAY);

describe("the date a to-do names", () => {
  it("reads ISO dates and month names both ways round", () => {
    expect(due("Send the report 2026-01-12")).toBe("2026-01-12");
    expect(due("Book the room by 12 Jan")).toBe("2027-01-12");
    expect(due("Jan 12: book the room")).toBe("2027-01-12");
    expect(due("Renew on 3rd of March 2028")).toBe("2028-03-03");
    expect(due("Launch January 5, 2027, then rest")).toBe("2027-01-05");
    expect(due("Sept. 9 review")).toBe("2026-09-09");
  });
  it("takes the nearest year when none is written", () => {
    expect(due("20 Dec pay the invoice")).toBe("2026-12-20");
    expect(due("2 Jan call back")).toBe("2027-01-02");
    expect(dueOf("30 Dec wrap up", "2027-01-03")).toBe("2026-12-30");
  });
  it("leaves alone what is not an explicit date", () => {
    for (const s of ["Pay by 12/01", "Dec 2026 budget", "31 Feb party", "we may 5 times ask", "Mars 12 poster", "version 1.12 Decks", "see https://example.com/2026-01-12/notes", "`2026-01-12`", "[log](a/2026-01-12)", "Marching 5 miles", "ticket 2026-01-123", "standup Jan 12:30"]) {
      expect(due(s), s).toBeNull();
    }
  });
  it("takes the first of two dates", () => { expect(due("Book by 28 Dec for 14 Feb")).toBe("2026-12-28"); });
});

describe("weeks", () => {
  it("ends the week by its first day", () => {
    expect(weekEnd(TODAY, 1)).toBe("2026-12-27");
    expect(weekEnd(TODAY, 7)).toBe("2026-12-26");
    expect(weekEnd("2026-12-27", 1)).toBe("2026-12-27");
    expect(weekEnd("2026-12-27", 7)).toBe("2027-01-02");
  });
  it("adds days across a month and a year", () => { expect(addDays("2026-12-31", 1)).toBe("2027-01-01"); });
});

const notes = [
  { id: "a", text: "Launch\n- [ ] Write **notes** for [[Press|the press]]\n- [x] Done one\n```\n- [ ] in code\n```\n- [ ] Ship 2026-12-20\n- [ ] Demo 26 Dec" },
  { id: "b", text: "- [ ] Milk\n- [ ] Call Ana 24 Dec\n* [ ] Fair 2027-02-02" },
  { id: "c", text: "Nothing here" },
];

describe("the list", () => {
  const items = todosIn(notes, TODAY);
  it("finds every open checkbox outside code", () => {
    expect(items.map((t) => t.shown)).toEqual(["Write notes for the press", "Ship 2026-12-20", "Demo 26 Dec", "Milk", "Call Ana 24 Dec", "Fair 2027-02-02"]);
    expect(items.map((t) => t.line)).toEqual([1, 6, 7, 0, 1, 2]);
    expect(countTodos(notes)).toBe(6);
    expect(items[3]?.note).toBe("Milk");
  });
  it("groups by when, and the undated under their note, in the order given", () => {
    const g = groupTodos(items, TODAY, "2026-12-27", (id) => (id === "b" ? 0 : 1));
    expect(g.map((x) => [x.id, x.count])).toEqual([["overdue", 1], ["today", 1], ["week", 1], ["later", 1], ["none", 2]]);
    expect(g[4]?.parts.map((p) => p.note)).toEqual(["Milk", "Launch"]);
  });
  it("filters by the words and by the note's title", () => {
    expect(filterTodos(items, "launch ship").map((t) => t.shown)).toEqual(["Ship 2026-12-20"]);
    expect(filterTodos(items, "  ")).toHaveLength(6);
  });
  it("keeps the words when only marks are left out", () => { expect(plainWords("`npm test` and *soon* 2*3*4")).toBe("npm test and soon 2*3*4"); });
});

describe("ticking a line of a note that may have changed", () => {
  const todo = { line: 1, text: "Milk" };
  it("changes only that line, keeping line endings, and goes back exactly", () => {
    const text = "Shop\r\n- [ ] Milk\r\n- [ ] Bread\r\n";
    const on = setTodo(text, todo, true);
    expect(on).toEqual({ text: "Shop\r\n- [x] Milk\r\n- [ ] Bread\r\n", line: 1 });
    expect(setTodo(on?.text ?? "", todo, false)?.text).toBe(text);
  });
  it("follows the words when lines moved, nearest first", () => {
    const text = "Shop\n- [ ] Eggs\nx\n- [ ] Milk\nx\nx\nx\n- [ ] Milk";
    expect(findTodo(text, todo, false)).toBe(3);
    expect(findTodo(text, { line: 6, text: "Milk" }, false)).toBe(7);
  });
  it("says it is not there when the words changed, it is done already, or it sits in code", () => {
    expect(setTodo("Shop\n- [ ] Oat milk", todo, true)).toBeNull();
    expect(setTodo("Shop\n- [x] Milk", todo, true)).toBeNull();
    expect(setTodo("```\n- [ ] Milk\n```", todo, true)).toBeNull();
  });
});

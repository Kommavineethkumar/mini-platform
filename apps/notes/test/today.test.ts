import { describe, expect, it } from "vitest";
import { extractActionItems, type Note } from "../src/core";
import { addTodos, dayBook, dayName, dayNotes, dayTitle, giveBack, markMoved, takeOut, takeTodos } from "../src/today/model";

const TODAY = "2026-12-24";
const at = (day: string) => new Date(`${day}T09:00:00`).getTime();
const note = (id: string, text: string, day: string): Note => ({ id, text, pinned: false, createdAt: at(day), updatedAt: at(day) });

describe("days in words", () => {
  it("titles a day's note the way the person writes dates", () => {
    expect(dayTitle(TODAY, "en-GB").replace(",", "")).toBe("Thursday 24 December 2026");
    expect(dayTitle(TODAY, "en-US")).toBe("Thursday, December 24, 2026");
    expect(dayTitle(TODAY, "de-DE")).toBe("Donnerstag, 24. Dezember 2026");
  });
  it("names an earlier day in a sentence", () => {
    expect(["2026-12-23", "2026-12-22", "2026-12-12"].map((d) => dayName(d, TODAY, "en-GB"))).toEqual(["yesterday", "Tuesday", "12 December"]);
    expect(dayName("2025-12-12", TODAY, "en-GB")).toBe("12 December 2025");
  });
});

describe("which note is a day's note", () => {
  it("keeps only what is a date and an id", () => {
    expect(dayBook({ notes: { "2026-12-24": "n_1", nope: "n_2", "2026-12-23": 4 }, later: "2026-12-24" })).toEqual({ notes: { "2026-12-24": "n_1" }, later: "2026-12-24" });
    expect(dayBook(null)).toEqual({ notes: {} });
  });
  it("takes the book first, a renamed note included, then notes titled with the day they were made", () => {
    const notes = [note("a", "Renamed\nx", "2026-12-23"), note("b", `${dayTitle("2026-12-21")}\nx`, "2026-12-21"), note("c", `${dayTitle("2026-12-20")}`, "2026-12-24")];
    expect(dayNotes({ notes: { "2026-12-23": "a", "2026-12-22": "deleted" } }, notes, (id) => id === "deleted")).toEqual([{ day: "2026-12-21", id: "b" }, { day: "2026-12-23", id: "a" }]);
  });
});

const OLD = "Tuesday\n\n- [x] Post the letters\n- [ ] Order paper\n  - [ ] Ask for A5 too\n  the thick kind\n- [x] Clean up\n  - [ ] Wipe the board\n```\n- [ ] code\n```\n1. [ ] Call Ana\r\nend";

describe("bringing to-dos over", () => {
  const { text, moved } = takeTodos(OLD, "Thursday 24");
  it("leaves every word in the old note, says where each went, and leaves none open", () => {
    expect(extractActionItems(text)).toEqual([]);
    expect(text).toBe("Tuesday\n\n- [x] Post the letters\n- Order paper (moved to [[Thursday 24]])\n  - Ask for A5 too (moved to [[Thursday 24]])\n  the thick kind\n- [x] Clean up\n  - Wipe the board (moved to [[Thursday 24]])\n```\n- [ ] code\n```\n1. Call Ana (moved to [[Thursday 24]])\r\nend");
  });
  it("lands them unticked, one under another only when both came", () => {
    expect(moved.map((m) => m.added)).toEqual(["- [ ] Order paper", "  - [ ] Ask for A5 too", "- [ ] Wipe the board", "- [ ] Call Ana"]);
  });
  it("does not link a title a link could not hold", () => { expect(takeTodos("- [ ] a", "x [y]").text).toBe("- a (moved to x [y])"); });
  it("adds after an empty line, or right under a list", () => {
    expect(addTodos("Today\n\n", ["- [ ] a"])).toBe("Today\n\n- [ ] a\n");
    expect(addTodos("Today\n- [ ] z", ["- [ ] a"])).toBe("Today\n- [ ] z\n- [ ] a\n");
    expect(addTodos("- [ ] Only line", ["- [ ] a"])).toBe("- [ ] Only line\n\n- [ ] a\n");
  });

  const before = "Today\n\nHello\n", after = addTodos(before, moved.map((m) => m.added));
  it("undoes both notes exactly when neither changed", () => {
    expect(markMoved(OLD, moved).text).toBe(text);
    expect(giveBack(text, moved)).toEqual({ text: OLD, done: moved });
    expect(takeOut(after, moved, before, after)).toEqual({ text: before, out: moved });
  });
  it("undoes line by line when they did, leaving what was ticked or reworded", () => {
    const now = after.replace("- [ ] Call Ana", "- [x] Call Ana").replace("Hello", "Hello there");
    const r = takeOut(now, moved, before, after);
    expect(r.out.map((m) => m.added)).toEqual(["- [ ] Order paper", "  - [ ] Ask for A5 too", "- [ ] Wipe the board"]);
    expect(r.text).toBe("Today\n\nHello there\n\n- [x] Call Ana\n");
    const g = giveBack(`New first line\n${text.replace("Order paper (", "Order card (")}`, moved);
    expect(g.done.map((m) => m.added)).toEqual(["  - [ ] Ask for A5 too", "- [ ] Wipe the board", "- [ ] Call Ana"]);
    expect(g.text).toContain("Order card (moved to");
  });
});

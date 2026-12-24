import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { TODO_CHANGED, laterDays, movedWords, rewordIn } from "../src/todos/move";
import { fakeCtx } from "./fake-ctx";

const TODAY = "2026-12-24"; // a Thursday
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 24, 10)); });
afterEach(() => { vi.useRealTimers(); });

describe("moving the date of a to-do", () => {
  it("writes the new day the way the old one was written, and touches nothing else", () => {
    const to = (text: string, day = "2026-12-25") => movedWords(text, TODAY, day);
    expect(to("Ship 2026-12-20 (**v2**)")).toBe("Ship 2026-12-25 (**v2**)");
    expect(to("Call Ana 24 Dec at 10:00")).toBe("Call Ana 25 Dec at 10:00");
    expect(to("Call Ana by 1st December, then rest", "2026-12-28")).toBe("Call Ana by 28th December, then rest");
    expect(to("Pay on the 21st of December 2026")).toBe("Pay on the 25th of December 2026");
    expect(to("Pay Dec 24, 2026.", "2027-01-04")).toBe("Pay Jan 4, 2027.");
    expect(to("PAY 24 DEC", "2027-01-01")).toBe("PAY 1 JAN");
    expect(to("Pay 24 dec")).toBe("Pay 25 Dec");
    expect(movedWords("Post it 30 June", "2026-06-30", "2026-07-01")).toBe("Post it 1 July");
    expect(movedWords("Post it 30 Sept", "2026-09-30", "2026-10-01")).toBe("Post it 1 Oct");
  });
  it("moves the weekday written before the date too", () => {
    expect(movedWords("Dentist Thu 24 Dec", TODAY, "2026-12-28")).toBe("Dentist Mon 28 Dec");
    expect(movedWords("Dentist, Thursday, 24 December", TODAY, "2026-12-25")).toBe("Dentist, Friday, 25 December");
  });
  it("finds the date in the words, not in a link, code or picture before it", () => {
    expect(movedWords("Read [this](https://a.io/2026-12-01) and `2026-12-02` by 24 Dec", TODAY, "2026-12-25")).toBe("Read [this](https://a.io/2026-12-01) and `2026-12-02` by 25 Dec");
  });
  it("leaves a line alone that has two dates or none, or a date in a picture's name", () => {
    expect(movedWords("Away 20 Dec to 24 Dec", TODAY, "2026-12-25")).toBeNull();
    expect(movedWords("No day", TODAY, "2026-12-25")).toBeNull();
    expect(movedWords("![2026-12-01](a.png) Look by 24 Dec", TODAY, "2026-12-25")).toBeNull();
    expect(movedWords("Pay 25 Dec", TODAY, "2026-12-25")).toBeNull();
  });
  it("knows tomorrow and next week's Monday, whatever day it is", () => {
    expect(laterDays(TODAY)).toEqual({ tomorrow: "2026-12-25", monday: "2026-12-28" });
    expect(laterDays("2026-12-27")).toEqual({ tomorrow: "2026-12-28", monday: "2026-12-28" });
    expect(laterDays("2026-12-28").monday).toBe("2027-01-04");
  });
});

describe("changing the words of a to-do in its note", () => {
  const note = "Launch\r\n- [ ] Ship 20 Dec\r\n  * [ ] Ship 20 Dec  \r\n- [x] Ship 20 Dec";
  it("changes the open line nearest to the one it was, and keeps the rest of the note to the letter", () => {
    expect(rewordIn(note, { id: "n", line: 2, text: "Ship 20 Dec", words: "Ship 25 Dec" })).toBe(note.replace("  * [ ] Ship 20 Dec  ", "  * [ ] Ship 25 Dec  "));
    expect(rewordIn(note, { id: "n", line: 9, text: "Ship 20 Dec", words: "Ship 25 Dec" })).toContain("* [ ] Ship 25 Dec");
  });
  it("refuses what it cannot find and what is not one line of words", () => {
    expect(() => rewordIn(note, { id: "n", line: 1, text: "Ship 21 Dec", words: "x" })).toThrow(TODO_CHANGED);
    // Pressed twice: the other line with the same words stays on its day.
    const twins = "- [ ] Pay 24 Dec\n- [ ] Pay 24 Dec", move = { id: "n", line: 0, text: "Pay 24 Dec", words: "Pay 25 Dec" }, moved = rewordIn(twins, move);
    expect(moved).toBe("- [ ] Pay 25 Dec\n- [ ] Pay 24 Dec");
    expect(() => rewordIn(moved, move)).toThrow(TODO_CHANGED);
    for (const words of ["", " x", "a\nb", 3 as unknown as string]) expect(() => rewordIn(note, { id: "n", line: 1, text: "Ship 20 Dec", words })).toThrow('"words"');
  });

  it("is what the widget's rows offer, for a to-do that is due before that day, and Undo puts the line back", async () => {
    const { ctx } = fakeCtx();
    const text = "Launch\n- [ ] No day\n- [ ] Ship 2026-12-20\n- [ ] Call Ana 24 Dec\n- [ ] Pack 25 Dec\n- [ ] Book it 29 Dec\n- [ ] Away 20 Dec to 22 Dec";
    const { id } = await worker["notes.create.v1"]({ text }, ctx);
    const w = await worker["notes.widget.todos.v1"](undefined, ctx);
    expect(checkWidgetData(w)).toBeNull();
    const own = new Set(manifest.actions.map((a) => a.id));
    expect(Object.fromEntries((w.items ?? []).map((i) => [i.title, i.more?.map((a) => a.label)]))).toEqual(Object.fromEntries([
      ["Call Ana", ["Move to tomorrow", "Move to next week"]], ["Away 20 Dec to 22 Dec", undefined], ["Ship", ["Move to tomorrow", "Move to next week"]],
      ["Pack", ["Move to next week"]], ["Book it", undefined], ["No day", undefined],
    ]));
    expect(w.items?.find((i) => i.title === "Ship")?.more?.map((a) => a.hint)).toEqual(["Fri 25 Dec", "Mon 28 Dec"]);
    const move = w.items?.find((i) => i.title === "Ship")?.more?.[0];
    if (!move) throw new Error("no move");
    expect(own.has(move.id)).toBe(true);
    const on = await worker["notes.todo.reword.v1"](move.input, ctx);
    expect(on.note.text).toBe(text.replace("2026-12-20", "2026-12-25"));
    await expect(worker["notes.todo.reword.v1"](move.input, ctx)).rejects.toThrow(TODO_CHANGED);
    if (!on.undo) throw new Error("no undo");
    expect(on.undo.action).toBe("notes.todo.reword.v1");
    const off = await worker["notes.todo.reword.v1"](on.undo.input as unknown as typeof move.input, ctx);
    expect(off.note.text).toBe(text);
    await worker["notes.delete.v1"]({ id }, ctx);
    await expect(worker["notes.todo.reword.v1"](move.input, ctx)).rejects.toThrow(/Trash/);
  });
});

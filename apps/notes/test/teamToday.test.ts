// A team note for today (labs): the day's one id, whose line is whose, and lines two people add at the same moment.
import { describe, expect, it } from "vitest";
import { NOTES_ROOM, validNote } from "../src/collab";
import { newId } from "../src/core";
import { isNoteId } from "../src/kinOpen";
import { mergeNotes } from "../src/mergeNotes";
import { addTodos, dayWord } from "../src/today/model";
import { lineName, myLineEnd, newLine, teamDayId, teamDayOf, teamDays } from "../src/today/team";

const add = (text: string, name: string) => { const e = newLine(text, name); return text.slice(0, e.from) + e.insert; };

describe("the day's note", () => {
  it("has one id made from the date, which Notes and the room take", () => {
    const id = teamDayId("2026-12-24");
    expect(id).toBe("n_day20261224");
    expect(isNoteId(id)).toBe(true);
    expect(validNote(id, { id, text: "x", pinned: false, createdAt: 1, updatedAt: 1 })).toBeNull();
    expect(NOTES_ROOM).toBe("notes");
  });
  it("is known again by its id, and no other note is", () => {
    expect(teamDayOf("n_day20261224")).toBe("2026-12-24");
    for (const id of ["n_day20261324", "n_day20260230", "n_day2026122", "n_day202612245", "n_daybook1", "n_x", newId()]) expect(teamDayOf(id)).toBeNull();
    expect(teamDays([{ id: "n_day20261224" }, { id: "n_x" }, { id: "n_day20261222" }]).map((d) => d.day)).toEqual(["2026-12-22", "2026-12-24"]);
  });
  it("says which day it is, a teammate's tomorrow too", () => {
    const word = (day: string) => dayWord(day, "2026-12-24", "en-GB");
    expect(["2026-12-24", "2026-12-23", "2026-12-21", "2026-12-12", "2026-12-25", "2026-12-27"].map(word)).toEqual(["Today", "Yesterday", "Monday", "12 December", "Tomorrow", "27 December"]);
  });
});

describe("my line", () => {
  it("goes at the end: after an empty line, or right under a list", () => {
    expect(add("Thursday\n\n", "Asha")).toBe("Thursday\n\n- Asha: ");
    expect(add("Thursday\n\n- Ben: copy\n\n", "Asha")).toBe("Thursday\n\n- Ben: copy\n- Asha: ");
    expect(add("Thursday\n\nBring cake", "Asha")).toBe("Thursday\n\nBring cake\n\n- Asha: ");
    expect(add("", "Asha")).toBe("- Asha: ");
  });
  it("is found again with what is written under it, however it is written", () => {
    const text = "T\n\n- Ben: copy\n  - first screen\n- **Asha:** pictures\n  - two left\n\nLater";
    expect(text.slice(0, myLineEnd(text, "Asha"))).toBe("T\n\n- Ben: copy\n  - first screen\n- **Asha:** pictures\n  - two left");
    expect(text.slice(0, myLineEnd(text, "ben"))).toBe("T\n\n- Ben: copy\n  - first screen");
    expect(myLineEnd(text, "As")).toBe(-1);
    expect(myLineEnd(text, "")).toBe(-1);
    expect(myLineEnd("T\n\n```\n- Asha: x\n```", "Asha")).toBe(-1);
    expect(myLineEnd("T\n\nAsha: not a list", "Asha")).toBe(-1);
  });
  it("keeps a name to one plain line", () => {
    expect(lineName(" Asha\nRao: *lead* ")).toBe("Asha Rao lead");
    expect(lineName(undefined)).toBe("");
    const odd = lineName("[Asha] R_a_o");
    expect(myLineEnd(add("T", odd), odd)).toBeGreaterThan(0);
  });
  it("two people adding theirs at the same moment both keep them, also while the one above is being typed", () => {
    const base = "Thursday\n\n";
    const both = mergeNotes(base, `${add(base, "Asha")}pictures`, `${add(base, "Ben")}copy`);
    expect(both).toBe("Thursday\n\n- Ben: copy\n- Asha: pictures");
    // Ben pressed and has typed nothing yet; the space after his name is his.
    const started = add(base, "Ben");
    expect(mergeNotes(started, `${started}copy`, add(started, "Asha"))).toBe("Thursday\n\n- Ben: copy\n- Asha: ");
  });
  it("leaves the personal note's way of adding to-dos as it was", () => {
    expect(addTodos("T\n\n- [ ] a\n\n", ["- [ ] b"])).toBe("T\n\n- [ ] a\n- [ ] b\n");
    expect(addTodos("T", ["- [ ] b"])).toBe("T\n\n- [ ] b\n");
  });
});

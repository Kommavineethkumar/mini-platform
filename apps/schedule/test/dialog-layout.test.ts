// What stands where in the event dialog (dialogLayout.ts), and what its folded lines say (foldSaid.ts).
import { describe, expect, it } from "vitest";
import { NOTHING, type Left } from "../src/cameOfIt";
import { ROW_MAX, extrasSaid, foldsInOrder, hasExtras, menuOf, opensMore, questionOf, roomFor, rowOf, type ActId } from "../src/dialogLayout";
import { comingSaid, leadSaid, talkSaid } from "../src/foldSaid";
import { newDraft } from "../src/form";
import type { Attending, Turnout } from "../src/replies";

const EVERY: ActId[] = ["recipe", "board", "links", "focus", "sendLeft", "followUp", "notes", "duplicate", "send", "toTask", "askTimes", "several", "readyThere"];
const draft = (o: object = {}) => ({ ...newDraft(new Date(2026, 11, 8, 10).getTime()), title: "Planning", ...o });

describe("the row and the menu", () => {
  it("shows three buttons at most, whatever is there, and every other one is in the menu once", () => {
    const row = rowOf(EVERY, []), menu = menuOf(EVERY, row).flat();
    expect(row).toEqual(["notes", "followUp", "sendLeft"]);
    expect(row).toHaveLength(ROW_MAX);
    expect([...row, ...menu].sort()).toEqual([...EVERY].sort());
    // The rule for menus holds too, with everything there is.
    expect(menu.length).toBeLessThanOrEqual(10);
  });
  it("offers what gets a meeting ready while it is still to come", () => expect(rowOf(["recipe", "board", "links", "notes"], [])).toEqual(["notes", "links", "board"]));
  it("never moves a button for one that comes later: it stands after the others, or in the menu when the row is full", () => {
    expect(rowOf(["links", "board", "notes"], ["links", "board"])).toEqual(["links", "board", "notes"]);
    const full = rowOf(["links", "board", "focus", "notes"], ["focus", "links", "board"]);
    expect(full).toEqual(["focus", "links", "board"]);
    expect(menuOf(["links", "board", "focus", "notes"], full)).toEqual([["notes"]]);
  });
  it("closes the gap of a button that went away", () => expect(rowOf(["board"], ["links", "board"])).toEqual(["board"]));
  it("keeps what never belongs in the row in the menu, the event's own things first", () => {
    expect(rowOf(["recipe", "duplicate", "send"], [])).toEqual([]);
    expect(menuOf(["recipe", "send", "duplicate"], [])).toEqual([["duplicate", "send"], ["recipe"]]);
    expect(menuOf([], [])).toEqual([]);
  });
  it("asks one question at a time, the one about a meeting that is there first", () => {
    expect(questionOf(["askTimes", "several"])).toBe("several");
    expect(questionOf(["askTimes", "several", "readyThere"])).toBe("readyThere");
    expect(questionOf([])).toBeNull();
  });
  it("has one order for the folded lines", () => expect(foldsInOrder([{ id: "ready" }, { id: "earlier" }, { id: "away" }, { id: "people" }, { id: "talk" }]).map((f) => f.id)).toEqual(["people", "away", "talk", "earlier", "ready"]));
  it("keeps room only for what may come", () => {
    expect(roomFor({ acts: false, notes: false, repeats: true, people: false })).toEqual({ row: false, line: false, late: 0 });
    expect(roomFor({ acts: false, notes: true, repeats: true, people: true })).toEqual({ row: true, line: true, late: 2 });
  });
});

describe("More options", () => {
  const plain = { notesInSight: false, meeting: false, readOnly: false };
  it("starts open when it holds something, and closed for a meeting, whose line says what it holds", () => {
    expect(opensMore(draft(), plain)).toBe(false);
    expect(opensMore(draft({ repeat: "weekly" }), plain)).toBe(true);
    expect(opensMore(draft({ people: "Ana" }), { ...plain, meeting: true })).toBe(false);
    expect(opensMore(draft({ people: "Ana" }), { ...plain, meeting: true, readOnly: true })).toBe(true);
  });
  it("names every field that has a value, and otherwise what there is to fill in", () => {
    expect(extrasSaid(draft(), { notesInSight: false, oneDate: false })).toBe("Repeat, people, place, join link, live session, notes");
    expect(extrasSaid(draft(), { notesInSight: true, oneDate: true })).toBe("People, place, join link, live session");
    expect(extrasSaid(draft({ repeat: "weekly", every: "2", people: "Asha, Ben, Priya, Lena", link: "https://x.example", live: true, notes: "Read" }), { notesInSight: false, oneDate: false }))
      .toBe("Every 2 weeks · Asha, Ben and 2 more · join link · live session · notes");
    expect(extrasSaid(draft({ link: "https://x.example" }), { notesInSight: false, oneDate: false })).toBe("Join link");
    expect(hasExtras(draft({ notes: "Read" }), true)).toBe(false);
  });
});

describe("the folded lines", () => {
  const who = (answers: (Attending["answer"])[], asks = false) => ({ people: answers.map((answer) => ({ answer })), asks }) as unknown as Turnout;
  it("counts the answers, and says first when this person's is missing", () => {
    expect(comingSaid(who(["yes", "yes", null]), leadSaid("Ben", false, true))).toBe("2 coming, 1 no answer, Ben led");
    expect(comingSaid(who(["yes", "maybe", "no", null], true), null)).toBe("You have not answered, 1 coming, 1 maybe, 1 can’t, 1 no answer");
    expect(comingSaid(null, leadSaid("Rico", true, false))).toBe("you lead");
  });
  const p = (id: string, done = false) => ({ id, done });
  const left = { outcomes: [{ point: "a" }], steps: [{ id: "s" }] } as unknown as Left;
  it("says how much there is to talk about, and afterwards what came of it", () => {
    expect(talkSaid([], NOTHING, false)).toEqual({ title: "What to talk about" });
    expect(talkSaid([p("a"), p("b")], NOTHING, false)).toEqual({ title: "What to talk about", said: "2 points" });
    expect(talkSaid([p("a")], NOTHING, false, "Since last time: 2 done")).toEqual({ title: "What to talk about", said: "Since last time: 2 done · 1 point" });
    expect(talkSaid([], NOTHING, false, "Since last time: 1 still open")).toEqual({ title: "What to talk about", said: "Since last time: 1 still open" });
    expect(talkSaid([p("a", true), p("b")], NOTHING, false)).toEqual({ title: "What to talk about", said: "2 points, 1 still open" });
    expect(talkSaid([p("a", true), p("b"), p("c")], left, true)).toEqual({ title: "What came of it", said: "1 decided, 1 next step, 2 not talked about" });
    expect(talkSaid([], NOTHING, true)).toEqual({ title: "What came of it" });
  });
});

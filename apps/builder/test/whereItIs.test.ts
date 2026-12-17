// Where this app is (Trail, Labs; core/whereItIs.ts): which places Builder knows for an app, the words of each row and its one
// action, in a fixed order: the board, the review session, the sketch it was made from.
import { describe, expect, it } from "vitest";
import type { WorkFeedback } from "@mini/sdk";
import type { AskedQuestion } from "../src/core/ask";
import { sketchNoteKey, type SketchRecord } from "../src/core/arrivedSketch";
import type { HomeNote } from "../src/core/feedback";
import {
  actionWords, BOARD_NAME, inStepPlace, notesPerPlace, sentState, SESSION_NAME, SHOWS_OLDER, SHOWS_THIS, SKETCHED_HERE, waitingPerPlace,
  waitingWords, whereLabel, wherePlaces, WHERE_TITLE, type WhereInput,
  notesFrom, notesFromLabel, notesFromLine, placeOfNote, rowUpdated, SHOW_ALL_NOTES, stateParts, updatingLabel,
} from "../src/core/whereItIs";

const BOARD: WorkFeedback = { notes: [], place: { title: "Launch board", back: { go: "f1:3" } } };
const SESSION: WorkFeedback = { notes: [], place: { title: "Spring launch review", back: { session: "s1", title: "Spring launch review", kind: "review" } } };
const SKETCH: SketchRecord = { project: "p1", at: 5, title: "Tally sketch", screen: [{ k: "button", t: "Add" }], back: { go: "f9:1" } };
const note = (key: string, from: "canvas" | "creative", o: Partial<HomeNote> = {}): HomeNote => ({ key, from, text: "x", at: 1, place: { title: "t" }, ...o });
const none = { sent: false, behind: false, answer: null };
const input = (o: Partial<WhereInput> = {}): WhereInput => ({ board: none, session: none, sketch: null, notes: [], questions: [], ...o });

describe("Where this app is: the places", () => {
  it("knows no place: nothing, so the chip stays plain words", () => {
    expect(wherePlaces(input())).toEqual([]);
  });

  it("lists the board, the review session and the sketch, always in that order, by their names there", () => {
    const places = wherePlaces(input({
      sketch: SKETCH,
      session: { sent: true, behind: false, answer: SESSION },
      board: { sent: true, behind: false, answer: BOARD },
    }));
    expect(places.map((p) => [p.kind, p.app, p.name])).toEqual([
      ["board", "canvas", "Launch board"], ["session", "creative", "Spring launch review"], ["sketch", "canvas", "Tally sketch"],
    ]);
    expect(places.map((p) => p.state)).toEqual([SHOWS_THIS, SHOWS_THIS, SKETCHED_HERE]);
    expect(places.map((p) => p.action)).toEqual(["open", "open", "open"]);
    expect(places[0]?.back).toEqual({ app: "canvas", params: { go: "f1:3" } });
    expect(places[1]?.back).toEqual({ app: "creative", params: { session: "s1", title: "Spring launch review", kind: "review" } });
    expect(places[2]?.back).toEqual({ app: "canvas", params: { go: "f9:1" } });
  });

  it("a place that is behind offers Update, never Open, and says so", () => {
    const [board, session] = wherePlaces(input({ board: { sent: true, behind: true, answer: BOARD }, session: { sent: true, behind: false, answer: SESSION } }));
    if (!board || !session) throw new Error("expected two places");
    expect(board.action).toBe("update");
    expect(board?.state).toBe(SHOWS_OLDER);
    expect(session?.action).toBe("open");
    expect(actionWords(board)).toEqual({ text: "Update", label: "Update the board" });
    expect(actionWords({ kind: "session", app: "creative", name: "x", action: "update" })).toEqual({ text: "Update", label: "Update the review session" });
    expect(actionWords(session)).toEqual({ text: "Open", label: "Open Spring launch review in Creative" });
  });

  it("a place sent from here that has not answered is named for what it is, and has no way to open it", () => {
    const [board, session] = wherePlaces(input({ board: { sent: true, behind: false, answer: null }, session: { sent: true, behind: true, answer: undefined } }));
    if (!board) throw new Error("expected the board");
    expect(board).toMatchObject({ name: BOARD_NAME, state: SHOWS_THIS, action: null });
    expect(board.back).toBeUndefined();
    expect(actionWords(board)).toBeNull();
    // Behind still updates: Update needs no way back.
    expect(session).toMatchObject({ name: SESSION_NAME, state: SHOWS_OLDER, action: "update" });
  });

  it("a place that answered but was sent from another device says it was sent there, with nothing to compare", () => {
    const [board] = wherePlaces(input({ board: { sent: false, behind: false, answer: BOARD } }));
    expect(board?.state).toBe("Sent here");
  });

  it("a way back Builder would not open is left off, and the row has no action", () => {
    const [board] = wherePlaces(input({ board: { sent: true, behind: false, answer: { notes: [], place: { title: "Board", back: { go: "../../x" } } } } }));
    expect(board?.back).toBeUndefined();
    expect(board?.action).toBeNull();
  });

  it("a sketch with no way back is still listed, with no action", () => {
    const { back: _b, ...bare } = SKETCH;
    expect(wherePlaces(input({ sketch: bare }))).toMatchObject([{ kind: "sketch", action: null, state: SKETCHED_HERE }]);
  });
});

describe("Where this app is: each place's state", () => {
  const notes = [
    note("canvas:n1", "canvas"), note("canvas:n2", "canvas"), note("canvas:n3", "canvas"),
    note("creative:c1", "creative"),
    note(sketchNoteKey(SKETCH), "canvas"),
  ];
  const questions: AskedQuestion[] = [
    { id: "q1", text: "Sign-up first?", at: 1, to: "canvas" },
    { id: "q2", text: "Sign-up first?", at: 1 },
    { id: "q3", text: "Dark mode?", at: 2 },
    { id: "q4", text: "Answered one", at: 3, answered: true },
  ];

  it("counts the notes per place, the sketch's own note with the sketch", () => {
    expect(notesPerPlace(notes)).toEqual({ board: 3, session: 1, sketch: 1 });
  });

  it("counts the questions still waiting per place they went to", () => {
    expect(waitingPerPlace(questions, [])).toEqual({ board: 1, session: 2, sketch: 0 });
    // An answer that came back takes its question off.
    expect(waitingPerPlace(questions, [note("creative:a", "creative", { answers: "q3" })])).toEqual({ board: 1, session: 1, sketch: 0 });
  });

  it("says the version first, then the notes, else the questions waiting: two short items at most", () => {
    expect(sentState({ sent: true, behind: false }, 3, 1)).toBe("Shows this version · 3 notes");
    expect(sentState({ sent: true, behind: true }, 0, 1)).toBe("Shows an older version · 1 question waiting");
    expect(sentState({ sent: true, behind: false }, 1, 0)).toBe("Shows this version · 1 note");
    expect(sentState({ sent: false, behind: false }, 0, 2)).toBe("2 questions waiting");
    expect(sentState({ sent: false, behind: false }, 0, 0)).toBe("Sent here");
    expect(waitingWords(1)).toBe("1 question waiting");
  });

  it("puts it together for every row", () => {
    const places = wherePlaces(input({
      board: { sent: true, behind: false, answer: BOARD }, session: { sent: true, behind: false, answer: SESSION }, sketch: SKETCH, notes, questions,
    }));
    expect(places.map((p) => p.state)).toEqual(["Shows this version · 3 notes", "Shows this version · 1 note", "Sketched here · 1 note"]);
    expect(places.map((p) => [p.notes, p.waiting])).toEqual([[3, 1], [1, 2], [1, 0]]);
  });
});

describe("Where this app is: words", () => {
  it("names the chip and the panel for the app", () => {
    expect(whereLabel("Tally")).toBe("Where Tally is");
    expect(whereLabel("  ")).toBe(WHERE_TITLE);
  });
  it("maps a row to the place Update brings up to date", () => {
    expect(inStepPlace("board")).toBe("canvas");
    expect(inStepPlace("session")).toBe("creative");
    expect(inStepPlace("sketch")).toBeNull();
  });
});

describe("Notes from one place", () => {
  it("knows which place each note came back from, and keeps only that place's notes in order", () => {
    const sketchNote = note(sketchNoteKey(SKETCH), "canvas");
    const notes = [note("canvas:a", "canvas"), note("creative:b", "creative"), sketchNote, note("canvas:c", "canvas")];
    expect(notes.map(placeOfNote)).toEqual(["board", "session", "sketch", "board"]);
    expect(notesFrom(notes, "board").map((n) => n.key)).toEqual(["canvas:a", "canvas:c"]);
    expect(notesFrom(notes, "session").map((n) => n.key)).toEqual(["creative:b"]);
    expect(notesFrom(notes, "sketch")).toEqual([sketchNote]);
  });

  it("names the place and reads the count out with it", () => {
    expect(notesFromLine("Launch board")).toBe("Notes from Launch board");
    expect(SHOW_ALL_NOTES).toBe("Show all notes");
    expect(notesFromLabel(3, "Launch board")).toBe("3 notes from Launch board");
    expect(notesFromLabel(1, "Tally sketch")).toBe("1 note from Tally sketch");
  });

  it("splits a row's state around its count, so the count can be a link", () => {
    expect(stateParts({ state: "Shows an older version · 3 notes", notes: 3 })).toEqual({ lead: "Shows an older version", count: "3 notes" });
    expect(stateParts({ state: "1 note", notes: 1 })).toEqual({ lead: "", count: "1 note" });
    expect(stateParts({ state: `${SKETCHED_HERE} · 1 note`, notes: 1 })).toEqual({ lead: SKETCHED_HERE, count: "1 note" });
    // No notes, or a phrase that says questions instead: no count part.
    expect(stateParts({ state: SHOWS_THIS, notes: 0 })).toEqual({ lead: SHOWS_THIS, count: null });
    expect(stateParts({ state: "Shows this version · 1 question waiting", notes: 2 })).toEqual({ lead: "Shows this version · 1 question waiting", count: null });
  });
});

describe("What a row's Update did", () => {
  it("says it in a few words, naming the app that could not be reached", () => {
    expect(rowUpdated("board", { state: "updated", added: 1, gone: 0 })).toEqual({ text: "Updated", ok: true });
    expect(rowUpdated("board", { state: "absent" })).toEqual({ text: "Couldn't reach Canvas", ok: false });
    expect(rowUpdated("session", { state: "absent" })).toEqual({ text: "Couldn't reach Creative", ok: false });
    expect(rowUpdated("board", { state: "refused" })).toEqual({ text: "Canvas couldn't update the board", ok: false });
    expect(rowUpdated("session", { state: "refused" })).toEqual({ text: "Creative couldn't tell the review session", ok: false });
  });

  it("reads out that an Update is on its way", () => {
    expect(updatingLabel("Update the board")).toBe("Updating the board");
    expect(updatingLabel("Update the review session")).toBe("Updating the review session");
  });
});

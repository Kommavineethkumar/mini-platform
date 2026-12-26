// Where this app is (Trail, Labs; core/whereItIs.ts): which places Builder knows for an app, the words of each row and its one
// action, in a fixed order: the board, the review session, the talk about the differences from the sketch, the sketch it was made
// from.
import { describe, expect, it } from "vitest";
import { TRAIL_BOARD_NOT_CONFIRMED, TRAIL_REVIEW_NOT_CONFIRMED } from "@mini/kit";
import type { WorkFeedback, WorkTalk, WorkTalkKey, WorkTalkLive } from "@mini/sdk";
import type { AskedQuestion } from "../src/core/ask";
import { sketchNoteKey, type SketchRecord } from "../src/core/arrivedSketch";
import type { HomeNote } from "../src/core/feedback";
import {
  actionWords, BOARD_NAME, inStepPlace, notesPerPlace, sentState, SESSION_NAME, SHOWS_OLDER, SHOWS_THIS, SKETCHED_HERE, waitingPerPlace,
  waitingWords, whereLabel, wherePlaces, WHERE_TITLE, type WhereInput,
  notesFrom, notesFromLabel, notesFromLine, placeOfNote, rowUpdated, SHOW_ALL_NOTES, stateParts, updatingLabel,
  askReviewLive, askTalk, askTalkLive, liveOn, reviewKeyOf, reviewLiveAt, TALK_NAME, TALK_NOT_CONFIRMED, TALK_OPEN_LABEL, TALK_STARTED, talkAfter, talkOf, talkState, WHERE_ORDER,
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
    expect(notesPerPlace(notes)).toEqual({ board: 3, session: 1, talk: 0, sketch: 1 });
  });

  it("counts the questions still waiting per place they went to", () => {
    expect(waitingPerPlace(questions, [])).toEqual({ board: 1, session: 2, talk: 0, sketch: 0 });
    // An answer that came back takes its question off.
    expect(waitingPerPlace(questions, [note("creative:a", "creative", { answers: "q3" })])).toEqual({ board: 1, session: 1, talk: 0, sketch: 0 });
  });

  it("says the version first, then the notes, else the questions waiting: two short items at most", () => {
    expect(sentState({ sent: true, behind: false }, 3, 1)).toBe("Sent this version · 3 notes");
    expect(sentState({ sent: true, behind: true }, 0, 1)).toBe("Sent an older version · 1 question waiting");
    expect(sentState({ sent: true, behind: false }, 1, 0)).toBe("Sent this version · 1 note");
    expect(sentState({ sent: false, behind: false }, 0, 2)).toBe("2 questions waiting");
    expect(sentState({ sent: false, behind: false }, 0, 0)).toBe("Sent here");
    expect(waitingWords(1)).toBe("1 question waiting");
  });

  it("puts it together for every row", () => {
    const places = wherePlaces(input({
      board: { sent: true, behind: false, answer: BOARD }, session: { sent: true, behind: false, answer: SESSION }, sketch: SKETCH, notes, questions,
    }));
    expect(places.map((p) => p.state)).toEqual(["Sent this version · 3 notes", "Sent this version · 1 note", "Sketched here · 1 note"]);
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
    expect(inStepPlace("talk")).toBeNull();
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

  it("reads a name Builder gave a place lower-case mid-sentence; a place's own name keeps its case", () => {
    expect(notesFromLine(BOARD_NAME)).toBe("Notes from the board");
    expect(notesFromLabel(2, SESSION_NAME)).toBe("2 notes from the review session");
    expect(notesFromLine("The Board Room")).toBe("Notes from The Board Room");
    const open = (name: string, kind: "board" | "session" = "board") => actionWords({ kind, app: kind === "board" ? "canvas" : "creative", name, action: "open" })?.label;
    expect(open(BOARD_NAME)).toBe("Open the board in Canvas");
    expect(open(SESSION_NAME, "session")).toBe("Open the review session in Creative");
    expect(open("Launch board")).toBe("Open Launch board in Canvas");
    expect(open("The Board Room")).toBe("Open The Board Room in Canvas");
    expect(open("Copy of the board")).toBe("Open copy of the board in Canvas");
    // On screen the action stays one word.
    expect(actionWords({ kind: "board", app: "canvas", name: BOARD_NAME, action: "open" })?.text).toBe("Open");
  });

  it("splits a row's state around its count, so the count can be a link", () => {
    expect(stateParts({ state: "Sent an older version · 3 notes", notes: 3 })).toEqual({ lead: "Sent an older version", count: "3 notes" });
    expect(stateParts({ state: "1 note", notes: 1 })).toEqual({ lead: "", count: "1 note" });
    expect(stateParts({ state: `${SKETCHED_HERE} · 1 note`, notes: 1 })).toEqual({ lead: SKETCHED_HERE, count: "1 note" });
    // No notes, or a phrase that says questions instead: no count part.
    expect(stateParts({ state: SHOWS_THIS, notes: 0 })).toEqual({ lead: SHOWS_THIS, count: null });
    expect(stateParts({ state: "Sent this version · 1 question waiting", notes: 2 })).toEqual({ lead: "Sent this version · 1 question waiting", count: null });
  });
});

describe("What a row's Update did", () => {
  it("says it in a few words: the place's answer, or with none, the kit's words that it is not confirmed", () => {
    expect(rowUpdated("board", { state: "updated", added: 1, gone: 0 })).toEqual({ text: "Updated", ok: true });
    expect(rowUpdated("board", { state: "absent" })).toEqual({ text: TRAIL_BOARD_NOT_CONFIRMED, ok: false });
    expect(rowUpdated("session", { state: "absent" })).toEqual({ text: TRAIL_REVIEW_NOT_CONFIRMED, ok: false });
    expect(TRAIL_BOARD_NOT_CONFIRMED).toBe("Canvas board not confirmed");
    expect(rowUpdated("board", { state: "refused" })).toEqual({ text: "Canvas couldn't update the board", ok: false });
    expect(rowUpdated("session", { state: "refused" })).toEqual({ text: "Creative couldn't tell the review session", ok: false });
  });

  it("reads out that an Update is on its way", () => {
    expect(updatingLabel("Update the board")).toBe("Updating the board");
    expect(updatingLabel("Update the review session")).toBe("Updating the review session");
  });
});

describe("The talk in Where this app is", () => {
  const KEY = "a1b2c3d4e5f6g7h8";
  const TALK_BACK = { session: "c1abc", title: "Talk: Tally", kind: "review" };

  it("sits after the review session and before the sketch, in Creative, with one Open", () => {
    expect(WHERE_ORDER).toEqual(["board", "session", "talk", "sketch"]);
    const places = wherePlaces(input({
      board: { sent: true, behind: false, answer: BOARD }, session: { sent: true, behind: false, answer: SESSION }, sketch: SKETCH,
      talk: { cards: 4, done: 1, back: { app: "creative", params: TALK_BACK } },
    }));
    expect(places.map((p) => p.kind)).toEqual(["board", "session", "talk", "sketch"]);
    const talk = places[2];
    expect(talk).toEqual({ kind: "talk", app: "creative", name: TALK_NAME, state: "1 of 4 cards done", action: "open", back: { app: "creative", params: TALK_BACK }, notes: 0, waiting: 0 });
    if (!talk) throw new Error("expected the talk");
    expect(actionWords(talk)).toEqual({ text: "Open", label: TALK_OPEN_LABEL });
    expect(TALK_NAME).toBe("Talk about the differences");
    // Its cards stay in Creative: no notes count, so no link to a list of them.
    expect(stateParts(talk)).toEqual({ lead: "1 of 4 cards done", count: null });
  });

  it("with no talk, or none known yet, there is no row; with no way back, a row with no action", () => {
    expect(wherePlaces(input({ sketch: SKETCH })).map((p) => p.kind)).toEqual(["sketch"]);
    expect(wherePlaces(input({ sketch: SKETCH, talk: null })).map((p) => p.kind)).toEqual(["sketch"]);
    const [talk] = wherePlaces(input({ talk: {} }));
    expect(talk).toMatchObject({ kind: "talk", state: TALK_STARTED, action: null });
    expect(talk?.back).toBeUndefined();
  });

  it("says how the talk is going in a few words", () => {
    expect(talkState({ cards: 4, done: 1 })).toBe("1 of 4 cards done");
    expect(talkState({ cards: 4, done: 4 })).toBe("All 4 cards done");
    expect(talkState({ cards: 1, done: 1 })).toBe("1 of 1 card done");
    expect(talkState({ cards: 1, done: 0 })).toBe("0 of 1 card done");
    expect(talkState({ cards: 3, done: 7 })).toBe("All 3 cards done");
    // Creative confirmed the talk started but has nothing to count: the same words Canvas uses for it.
    expect(talkState({})).toBe("Review started in Creative");
    expect(talkState({ cards: 0, done: 0 })).toBe("Review started in Creative");
    // No answer to the latest ask: never the counts it had.
    expect(talkState({ cards: 4, done: 1, unconfirmed: true })).toBe("Creative review not confirmed");
    expect(talkState({ unconfirmed: true })).toBe(TALK_NOT_CONFIRMED);
  });

  it("no answer leaves a talk named before as not confirmed, with its way back; an answer always wins", () => {
    const back = { app: "creative" as const, params: TALK_BACK };
    const before = { cards: 4, done: 1, back };
    expect(talkAfter(before, undefined)).toEqual({ cards: 4, done: 1, back, unconfirmed: true });
    expect(talkAfter(null, undefined)).toBeNull();
    expect(talkAfter(undefined, undefined)).toBeNull();
    expect(talkAfter({ ...before, unconfirmed: true }, { cards: 4, done: 2, back })).toEqual({ cards: 4, done: 2, back });
    expect(talkAfter(before, null)).toBeNull();
    // The row: still the talk, still Open, saying only that Creative did not confirm it now.
    const [row] = wherePlaces(input({ talk: talkAfter(before, undefined) }));
    expect(row).toMatchObject({ kind: "talk", state: "Creative review not confirmed", action: "open", back });
  });

  it("reads Creative's answer: only a started talk is a place, its way back only by Builder's own rule", () => {
    expect(talkOf({ state: "started", cards: 4, done: 1, back: TALK_BACK })).toEqual({ cards: 4, done: 1, back: { app: "creative", params: TALK_BACK } });
    expect(talkOf({ state: "started" })).toEqual({});
    // A way back Builder would not open is left off: the row stays, with no action.
    expect(talkOf({ state: "started", back: { session: "../x", title: "t", kind: "review" } })).toEqual({});
    expect(talkOf({ state: "started", back: { go: "f:1" } })).toEqual({});
    expect(talkOf({ state: "none" })).toBeNull();
    expect(talkOf({ state: "absent" })).toBeNull();
    expect(talkOf(null)).toBeNull();
  });

  it("asks Canvas for the key, then Creative with the key alone and back: true; no answer is no answer", async () => {
    const calls: unknown[] = [];
    const ask = (k: WorkTalkKey, t: WorkTalk) => ({
      talkKey: async (p: string) => { calls.push(["talkKey", p]); return k; },
      talk: async (key: string, o?: { back?: boolean }) => { calls.push(["talk", key, o]); return t; },
    });
    const started: WorkTalk = { state: "started", cards: 2, done: 2, back: TALK_BACK };
    expect(await askTalk(ask({ state: "known", key: KEY }, started), "p1")).toEqual({ cards: 2, done: 2, back: { app: "creative", params: TALK_BACK } });
    expect(calls).toEqual([["talkKey", "p1"], ["talk", KEY, { back: true }]]);
    calls.length = 0;
    // No talk about the sketch here: none, and Creative is not asked.
    expect(await askTalk(ask({ state: "none" }, started), "p1")).toBeNull();
    expect(calls).toEqual([["talkKey", "p1"]]);
    // Creative never started one (the start sheet was closed): none.
    expect(await askTalk(ask({ state: "known", key: KEY }, { state: "none" }), "p1")).toBeNull();
    // Canvas or Creative not there, older or late: no answer.
    expect(await askTalk(ask({ state: "absent" }, started), "p1")).toBeUndefined();
    expect(await askTalk(ask({ state: "known", key: KEY }, { state: "absent" }), "p1")).toBeUndefined();
    expect(await askTalk({}, "p1")).toBeUndefined();
    expect(await askTalk({ talkKey: () => Promise.reject(new Error("gone")), talk: async () => started }, "p1")).toBeUndefined();
  });

  it("hands the talk's key to whoever asked, only when Canvas named one", async () => {
    const seen: string[] = [];
    const ask = (k: WorkTalkKey) => ({ talkKey: async () => k, talk: async (): Promise<WorkTalk> => ({ state: "started" }) });
    await askTalk(ask({ state: "known", key: KEY }), "p1", (k) => seen.push(k));
    await askTalk(ask({ state: "none" }), "p1", (k) => seen.push(k));
    await askTalk(ask({ state: "absent" }), "p1", (k) => seen.push(k));
    expect(seen).toEqual([KEY]);
  });
});

describe("Live across apps: who is in the talk now, as a count only", () => {
  const KEY = "a1b2c3d4e5f6g7h8";
  it("asks Creative by the talk's key alone; a count of 1 or more, else nothing", async () => {
    const calls: unknown[] = [];
    const live = (a: WorkTalkLive | Promise<WorkTalkLive>) => ({ talkLive: async (key: string) => { calls.push(key); return a; } });
    expect(await askTalkLive(live({ state: "known", here: 3 }), KEY)).toBe(3);
    expect(calls).toEqual([KEY]);
    expect(await askTalkLive(live({ state: "known", here: 1 }), KEY)).toBe(1);
    // No one there, nothing seen, no answer, an older Creative, or a failing link: nothing, never "nobody".
    expect(await askTalkLive(live({ state: "known", here: 0 }), KEY)).toBeNull();
    expect(await askTalkLive(live({ state: "unseen" }), KEY)).toBeNull();
    expect(await askTalkLive(live({ state: "absent" }), KEY)).toBeNull();
    expect(await askTalkLive({}, KEY)).toBeNull();
    expect(await askTalkLive({ talkLive: () => Promise.reject(new Error("gone")) }, KEY)).toBeNull();
  });

  it("only the talk's row carries the count, and only a whole number of 1 or more", () => {
    expect(liveOn({ kind: "talk" }, 3)).toBe(3);
    for (const kind of ["board", "session", "sketch"] as const) expect(liveOn({ kind }, 3)).toBeNull();
    // The talk's count never lands on the review's row, nor the review's on the talk's.
    expect(liveOn({ kind: "talk" }, null, 2)).toBeNull();
    for (const n of [0, -2, 2.5, Number.NaN, null, undefined, "3"]) expect(liveOn({ kind: "talk" }, n)).toBeNull();
  });
});

describe("Live in the review too: who is in the sketch's review now, as a count only", () => {
  const SKETCH_KEY = "sk3tchK3yABCDEFG";
  const reviewed: SketchRecord = { ...SKETCH, review: { sketchKey: SKETCH_KEY }, reviewTold: true };
  it("asks by the sketch's key only for the app's own sketch, reviewed in Creative, once Creative was told", () => {
    expect(reviewKeyOf(reviewed, "p1")).toBe(SKETCH_KEY);
    expect(reviewKeyOf(reviewed, "p2")).toBeNull();
    expect(reviewKeyOf(reviewed, null)).toBeNull();
    expect(reviewKeyOf({ ...reviewed, reviewTold: undefined }, "p1")).toBeNull();
    expect(reviewKeyOf(SKETCH, "p1")).toBeNull();
    expect(reviewKeyOf(null, "p1")).toBeNull();
  });

  it("asks about the session the review row names now, and only with a review row that has a way back", () => {
    const places = wherePlaces(input({ session: { sent: true, behind: false, answer: SESSION }, sketch: reviewed }));
    expect(reviewLiveAt(places, SKETCH_KEY)).toEqual({ sketch: SKETCH_KEY, session: "s1" });
    expect(reviewLiveAt(places, null)).toBeNull();
    // Sent from here but no answer now: no way back, so nothing to say it on.
    expect(reviewLiveAt(wherePlaces(input({ session: { sent: true, behind: false, answer: null }, sketch: reviewed })), SKETCH_KEY)).toBeNull();
    expect(reviewLiveAt(wherePlaces(input({ board: { sent: true, behind: false, answer: BOARD }, sketch: reviewed })), SKETCH_KEY)).toBeNull();
  });

  it("asks Creative with the key and the session; a count of 1 or more, else nothing", async () => {
    const calls: unknown[] = [];
    const live = (a: WorkTalkLive) => ({ reviewLive: async (sketch: string, session?: string) => { calls.push([sketch, session]); return a; } });
    expect(await askReviewLive(live({ state: "known", here: 2 }), SKETCH_KEY, "s1")).toBe(2);
    expect(calls).toEqual([[SKETCH_KEY, "s1"]]);
    for (const a of [{ state: "known", here: 0 }, { state: "unseen" }, { state: "absent" }] as WorkTalkLive[]) expect(await askReviewLive(live(a), SKETCH_KEY, "s1")).toBeNull();
    expect(await askReviewLive({}, SKETCH_KEY, "s1")).toBeNull();
    expect(await askReviewLive({ reviewLive: () => Promise.reject(new Error("gone")) }, SKETCH_KEY, "s1")).toBeNull();
  });

  it("only the review session's row carries the review's count, and only a whole number of 1 or more", () => {
    expect(liveOn({ kind: "session" }, null, 2)).toBe(2);
    expect(liveOn({ kind: "session" }, 3, 2)).toBe(2);
    for (const kind of ["board", "sketch"] as const) expect(liveOn({ kind }, 3, 2)).toBeNull();
    for (const n of [0, -2, 2.5, Number.NaN, null, undefined, "3"]) expect(liveOn({ kind: "session" }, 3, n)).toBeNull();
  });
});

describe("Every device knows where the app came from", () => {
  // A third device: Builder there has the app but neither sent the review nor made the app here, so it keeps no sketch of it and
  // no book of what it sent. Creative there finds the review by the app its listing names, and answers `notes` for the app.
  const third = input({ session: { sent: false, behind: false, answer: SESSION }, sketch: null });

  it("lists the review session from Creative's answer alone, with Open, saying it was not sent from here", () => {
    const places = wherePlaces(third);
    expect(places.map((p) => [p.kind, p.name, p.state, p.action])).toEqual([["session", "Spring launch review", "Sent here", "open"]]);
    expect(places[0]?.back).toEqual({ app: "creative", params: { session: "s1", title: "Spring launch review", kind: "review" } });
    expect(actionWords(places[0] ?? { kind: "session", app: "creative", name: "", action: null })?.label).toBe("Open Spring launch review in Creative");
  });

  it("asks who is in it only with the sketch's key, which only the device that made the app has: nothing is guessed", () => {
    expect(reviewKeyOf(null, "p1")).toBeNull();
    expect(reviewLiveAt(wherePlaces(third), reviewKeyOf(null, "p1"))).toBeNull();
  });

  it("with no answer from Creative there, no row: nothing claimed", () => {
    expect(wherePlaces(input({ session: { sent: false, behind: false, answer: null } }))).toEqual([]);
    expect(wherePlaces(input({ session: { sent: false, behind: false, answer: undefined } }))).toEqual([]);
  });
});

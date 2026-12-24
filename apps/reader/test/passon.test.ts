// Turn words into a task, event or card (Labs: `labsPassOn`), the rules: what the words say, what goes to each app, how their
// answers are read, what is kept, and the pen.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "@mini/types";
import {
  ACTIONS, addWords, boardHere, cardInput, eventInput, eventsToAsk, eventStatuses, noteWords, openThere, readMade, readOpenTimes, taskInput, taskStatuses, whenWords, whoSees, type From,
} from "../src/passon/apps";
import { inOrder, itemId, LIMITS, markId, nextMark, passKey, pathOf, readMarks, withMark, withoutMark, writeMarks, type Mark } from "../src/passon/model";
import { penOf, ring, under } from "../src/passon/pen";
import { blockFor, notesBeside } from "../src/passon/place";
import { openTask, passOnOn } from "../src/passon/switch";
import { clipWords, tidy } from "../src/passon/text";
import { dayIn, eventNotes, passageOf, pdfName, startIn, taskNotes, termIn, timeIn, titleOf } from "../src/passon/words";

// Thursday 7 January 2027, five past nine in the morning.
const NOW = new Date(2027, 0, 7, 9, 5);
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected a value"); return x; };
const mark = (over: Partial<Mark> = {}): Mark => ({ id: "p000000000a", kind: "task", page: 3, quote: "Send the report", nth: 0, title: "Send the report", item: "tsk_1", board: "", at: 1, ...over });

describe("what the words say", () => {
  it("takes the first sentence as the title, without its number or its full stop, cut between words", () => {
    expect(titleOf("4.2 The supplier shall send the report. Late reports cost extra.")).toBe("The supplier shall send the report");
    expect(titleOf("• Send it")).toBe("Send it");
    expect(titleOf("(a) Pay the fee; then wait")).toBe("Pay the fee; then wait");
    expect(titleOf("2027 budget")).toBe("2027 budget");
    const long = titleOf("word ".repeat(80));
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long).toMatch(/word…$/);
  });
  it("joins the lines of a page, and a word its line cut, and drops what hides or turns text", () => {
    expect(passageOf("Send the re-\nport to\n  Asha")).toBe("Send the report to Asha");
    expect(tidy("a\u202eb\u0000c\u200bd")).toBe("ab cd");
    expect(clipWords("one two three", 9)).toBe("one two…");
  });
  it("fills in a day only when the words name one certain one that is not over", () => {
    expect(dayIn("Submit by 12 March 2027.", NOW)).toBe("2027-03-12");
    expect(dayIn("Due 12 March 2027. As said, 12 March 2027 is the last day.", NOW)).toBe("2027-03-12");
    expect(dayIn("Due today, 7 January 2027", NOW)).toBe("2027-01-07");
    for (const none of ["Signed on 12 March 2020.", "Between 3 March 2027 and 12 March 2027.", "Due 03/04/2027.", "Within 30 days of receipt.", "Due in March 2027.", "Submit by 12 March.", "Section 3.4 applies."]) expect(dayIn(none, NOW), none).toBe("");
  });
  it("fills in the one time they name, and nine o'clock on a day with none", () => {
    expect(timeIn("Meet at 2 pm sharp")).toBe("14:00");
    expect(timeIn("Doors 12:15 a.m.")).toBe("00:15");
    expect(timeIn("at 14:30")).toBe("14:30");
    expect(timeIn("From 2 pm to 3 pm")).toBe("");
    expect(timeIn("ratio 1:2:30, clause 14.2")).toBe("");
    expect(startIn("The hearing is on 12 March 2027 at 2:30 PM", NOW)).toEqual({ date: "2027-03-12", time: "14:30" });
    expect(startIn("The hearing is on 12 March 2027", NOW)).toEqual({ date: "2027-03-12", time: "09:00" });
    // Nine has gone by today: the next half hour, and none late at night.
    expect(startIn("Due 7 January 2027", NOW)).toEqual({ date: "2027-01-07", time: "09:30" });
    expect(startIn("Due 7 January 2027", new Date(2027, 0, 7, 23, 40))).toEqual({ date: "2027-01-07", time: "" });
    expect(startIn("Call them back", NOW)).toEqual({ date: "", time: "" });
  });
  it("finds the term a passage explains, and nothing in a plain sentence", () => {
    expect(termIn("“Escrow” means money held by a third party.")).toBe("Escrow");
    expect(termIn("An idempotent request is one that can be sent twice.")).toBe("Idempotent request");
    expect(termIn("The term SLA (service level agreement) refers to the promise.")).toBe("SLA");
    for (const none of ["This is the last page.", "It means nothing.", "There are three ways.", "Pay the fee.", "What is asked of the parties here is quite another thing."]) expect(termIn(none), none).toBe("");
  });
  it("names the PDF by its title, and never by where it was made", () => {
    expect(pdfName("Lease", "lease.pdf")).toBe("Lease");
    expect(pdfName("", "lease.pdf")).toBe("lease.pdf");
    expect(pdfName("Microsoft Word - C:\\Users\\vin\\Secret plans\\lease.docx", "x.pdf")).toBe("lease.docx");
    expect(pdfName("/home/vin/lease.pdf", "x.pdf")).toBe("lease.pdf");
    expect(pdfName("Income and/or costs", "x.pdf")).toBe("Income and/or costs");
  });
});

describe("what goes to each app", () => {
  const from: From = { pdf: "Lease", page: 3, passage: "Send the report by 12 March 2027. Late reports cost extra." };
  it("a task: its title, where it is from, and the passage only when the title does not hold it", () => {
    expect(taskInput(from, "Send the report", "2027-03-12")).toEqual({ title: "Send the report", notes: `From “Lease”, page 3\n\n${from.passage}`, due: "2027-03-12" });
    expect(taskInput({ ...from, passage: "Send it" }, "Send it", "")).toEqual({ title: "Send it", notes: "From “Lease”, page 3" });
    expect(taskNotes(from, "x ".repeat(3000), "x").length).toBeLessThan(2100);
  });
  it("an event: half an hour, for this mark, with the passage and where it is from", () => {
    expect(eventInput(from, "p000000000a", "Send the report", "2027-03-12", "09:00")).toEqual({
      title: "Send the report", date: "2027-03-12", time: "09:00", minutes: 30, notes: `${from.passage}\n\n“Lease”, page 3`, about: { app: "dev.mini.reader", task: "pass:p000000000a", title: "Send the report" },
    });
    expect(eventNotes(from, "y ".repeat(3000)).length).toBeLessThan(2000);
  });
  it("a card: its two sides and nothing else", () => {
    expect(cardInput(" Escrow ", "Money\nheld")).toEqual({ front: "Escrow", back: "Money held" });
    expect(cardInput("a", "z ".repeat(2000)).back.length).toBeLessThanOrEqual(1000);
  });
  it("says where it goes, and that a team's board is read by everyone there", () => {
    expect([addWords("task", true), addWords("task", false), addWords("event", true), addWords("card", true)]).toEqual(["Add to the team board", "Add to your board", "Add to your schedule", "Add to Flashcards"]);
    expect(whoSees("task", true)).toMatch(/^Everyone there can see it/);
    expect(whoSees("task", false)).toMatch(/^Only you see it/);
    expect(whoSees("event", true)).toMatch(/^Only you see it/);
  });
});

describe("what comes back", () => {
  beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
  afterEach(() => { vi.useRealTimers(); });
  const at = NOW.getTime();
  it("reads what was made, and only the ways back it knows", () => {
    expect(readMade("task", { task: { id: "tsk_9", column: "To do" } }, at)).toEqual({ item: "tsk_9", status: { word: "To do" }, said: "Added to Board" });
    expect(readMade("event", { created: true, id: "e1", start: "2027-01-07T14:00", end: "2027-01-07T14:30", version: 4 }, at))
      .toEqual({ item: "e1", said: "Added to Schedule, Today 2:00 PM", start: "2027-01-07T14:00", end: "2027-01-07T14:30", undo: { action: ACTIONS.undoEvent, input: { id: "e1", version: 4 } } });
    // Flashcards' way back is to delete the card, which the Reader never asks for: it only says which card was made.
    const card = { deck: { id: "d1", name: "Law" }, added: 1, skipped: [], undo: { action: "flashcards.cards.delete.v1", input: { deck: "d1", cards: ["c1"], emptyDeckToo: true }, title: "Take it back" } };
    expect(readMade("card", card, at)).toEqual({ item: "c1", deck: "d1", said: "Added to Law" });
    for (const undo of [null, {}, { input: { cards: "c1" } }, { input: { cards: [{ id: "c1" }] } }]) expect(readMade("card", { ...card, undo }, at)).toEqual({ item: "d1", deck: "d1", said: "Added to Law" });
  });
  it("says why nothing was made, and is not fooled by an odd answer", () => {
    expect(readMade("event", { created: false, message: "That time has already passed." }, at)).toEqual({ problem: "That time has already passed." });
    // Sent again after a late answer: Schedule says it is there already, and names it.
    expect(readMade("event", { created: false, id: "e1", message: "That is already on your schedule." }, at)).toEqual({ item: "e1", said: "Added to Schedule" });
    expect(readMade("card", { deck: { id: "d1", name: "Law" }, added: 0, skipped: [{}] }, at)).toEqual({ problem: "Law has this card already." });
    for (const odd of [null, "ok", {}, { task: { id: "two words" } }, []]) expect(readMade("task", odd, at)).toHaveProperty("problem");
  });
  it("reads open times, three at most, and none of an answer that has none", () => {
    expect(readOpenTimes({ times: [{ start: "2027-01-08T10:00" }, { start: "soon" }, { start: "2027-01-08T14:00" }, { start: "2027-01-09T10:00" }, { start: "2027-01-10T10:00" }] }))
      .toEqual([{ date: "2027-01-08", time: "10:00" }, { date: "2027-01-08", time: "14:00" }, { date: "2027-01-09", time: "10:00" }]);
    expect(readOpenTimes({ times: [], problem: "x" })).toEqual([]);
    expect(readOpenTimes(null)).toEqual([]);
  });
  it("says where a task stands: its column, done in the last one or the review's, and gone only when the whole list was seen", () => {
    const board = { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Shipped" }] };
    const [a, b, c] = [mark({ id: "p00000000a1", item: "tsk_a" }), mark({ id: "p00000000b1", item: "tsk_b" }), mark({ id: "p00000000c1", item: "tsk_c" })];
    const tasks = [{ id: "tsk_a", title: "Send it on", column: "Doing", columnId: "doing" }, { id: "tsk_b", title: "B", column: "Shipped", columnId: "done" }];
    expect(Object.fromEntries(taskStatuses({ board, tasks }, [a, b, c]))).toEqual({
      p00000000a1: { word: "Doing", title: "Send it on" }, p00000000b1: { word: "Done", done: true, title: "B" }, p00000000c1: { word: "no longer on the board", gone: true },
    });
    expect(taskStatuses({ board: { ...board, doneColumn: "doing" }, tasks }, [a]).get(a.id)).toMatchObject({ done: true });
    const full = Array.from({ length: 500 }, (_, i) => ({ id: `tsk_x${i}`, column: "Doing", columnId: "doing" }));
    expect(taskStatuses({ board, tasks: full }, [c]).size).toBe(0);
    for (const odd of [null, {}, { tasks: "none" }]) expect(taskStatuses(odd, [a]).size).toBe(0);
  });
  it("says when an event is now, and is honest about one that Schedule does not name", () => {
    const ev = (id: string, start: string, end: string) => mark({ id, kind: "event", item: "e", start, end, board: undefined });
    const [moved, over, gone] = [ev("p00000000a1", "2027-01-08T10:00", "2027-01-08T10:30"), ev("p00000000b1", "2027-01-05T10:00", "2027-01-05T10:30"), ev("p00000000c1", "2027-01-09T10:00", "2027-01-09T10:30")];
    const answer = { events: [{ task: "pass:p00000000a1", eventId: "e", start: "2027-01-11T14:00", end: "2027-01-11T14:30" }, { task: "pass:p00000000a1", eventId: "e", start: "2027-01-12T14:00", end: "x" }] };
    expect(Object.fromEntries(eventStatuses(answer, [moved, over, gone], at))).toEqual({
      p00000000a1: { word: "Mon 2:00 PM", start: "2027-01-11T14:00" }, p00000000b1: { word: "was Tue, Jan 5, 10:00 AM", start: "2027-01-05T10:00" }, p00000000c1: { word: "no longer coming up", gone: true },
    });
    expect(eventStatuses({ ...answer, incomplete: true }, [gone], at).size).toBe(0);
    expect(eventStatuses(null, [gone], at).size).toBe(0);
    expect(eventsToAsk([over, gone, mark()], at).map((m) => m.id)).toEqual([gone.id, over.id]);
    expect(eventsToAsk(Array.from({ length: 150 }, (_, i) => ({ ...gone, id: `x${i}` })), at)).toHaveLength(100);
  });
  it("puts a time in words by how far off it is", () => {
    expect(whenWords("2027-01-07T14:00", at)).toBe("Today 2:00 PM");
    expect(whenWords("2027-01-12T09:30", at)).toBe("Tue 9:30 AM");
    expect(whenWords("2027-01-14T09:30", at)).toBe("Thu, Jan 14, 9:30 AM");
    expect(noteWords("card", undefined)).toBe("Card");
    expect(noteWords("task", { word: "To do" })).toBe("Task · To do");
  });
  it("opens each thing in its own app, and a task of another project's board in that project", () => {
    const team = { account: "acme", org: "acme/o", workspace: "acme/w", project: "p1" } as Context;
    expect(boardHere(team)).toBe("p1");
    expect(boardHere({ workspace: "ws-a", project: "p1" } as Context)).toBe("");
    expect(openThere(mark({ board: "p1" }), undefined, at, team)).toEqual({ app: "dev.mini.teamboard", view: "main", params: { task: "tsk_1" } });
    expect(openThere(mark({ board: "p2" }), undefined, at, team)).toMatchObject({ context: { workspace: "acme/w", project: "p2" } });
    expect(openThere(mark({ board: "" }), undefined, at, team).context).not.toHaveProperty("project");
    expect(openThere(mark({ kind: "event", start: "2027-01-08T10:00" }), { word: "", start: "2027-01-11T14:00" }, at, team)).toEqual({ app: "dev.mini.schedule", view: "main", params: { day: "2027-01-11", at } });
    expect(openThere(mark({ kind: "card", deck: "d1" }), undefined, at, team)).toEqual({ app: "dev.mini.flashcards", view: "main", params: { deck: "d1" } });
  });
});

describe("what is kept", () => {
  it("one key for each workspace and PDF, and back again", () => {
    const key = passKey("acme/w:1", "a b/é.pdf");
    expect(pathOf(key, "acme/w:1")).toBe("a b/é.pdf");
    expect(pathOf(key, "acme/w")).toBeNull();
    expect(pathOf(passKey("w", "../secret.pdf"), "w")).toBeNull();
    expect(pathOf(passKey("w", "a.txt"), "w")).toBeNull();
  });
  it("reads back what it wrote, and leaves out what is not a mark", () => {
    const event = mark({ id: "p000000000b", kind: "event", board: undefined, start: "2027-01-08T10:00", end: "2027-01-08T10:30" }), card = mark({ id: "p000000000c", kind: "card", board: undefined, deck: "d1", nth: 2 });
    const all = [mark(), event, card];
    expect(readMarks(JSON.parse(JSON.stringify(writeMarks(all))))).toEqual(JSON.parse(JSON.stringify(all)));
    const bad = [null, 7, {}, { ...mark(), id: "x" }, { ...mark(), page: 0 }, { ...mark(), quote: "\n " }, { ...mark(), item: "a b" }, { ...mark(), kind: "note" }, mark(), mark()];
    expect(readMarks({ v: 1, marks: bad })).toHaveLength(1);
    expect(readMarks({ v: 2, marks: [mark()] })).toEqual([]);
    expect(readMarks("x")).toEqual([]);
    expect(readMarks({ v: 1, marks: [{ ...mark(), title: "a\u0000b".repeat(200), nth: -1, at: "x", board: 4 }] })[0]).toMatchObject({ nth: 0, at: 0, board: "" });
  });
  it("is bounded, and puts a mark back where it was", () => {
    const many = Array.from({ length: 250 }, (_, i) => mark({ id: `p${String(i).padStart(10, "0")}` }));
    expect(readMarks({ v: 1, marks: many })).toHaveLength(LIMITS.marks);
    expect(withMark(many.slice(0, 200), mark({ id: "pzzzzzzzzzz" }))).toHaveLength(200);
    const [a, b, c] = many as [Mark, Mark, Mark], three = [a, b, c];
    expect(withMark(withoutMark(three, b.id), b, 1)).toEqual(three);
    expect(withMark(three, a)).toBe(three);
    expect(withoutMark(three, "other")).toBe(three);
    expect(markId()).toMatch(/^p[a-z0-9]{10}$/);
    expect(itemId("a\nb")).toBe("");
  });
  it("steps through them as the PDF is read, round to the first", () => {
    const all = [mark({ id: "a", page: 5 }), mark({ id: "b", page: 2, at: 9 }), mark({ id: "c", page: 2, at: 3 })], ordered = inOrder(all, (m) => m.page);
    expect(ordered.map((m) => m.id)).toEqual(["c", "b", "a"]);
    expect([null, "c", "a", "gone"].map((id) => nextMark(ordered, id)?.id)).toEqual(["c", "b", "c", "c"]);
    expect(nextMark([], null)).toBeUndefined();
  });
});

describe("the pen", () => {
  const word = { x: 100, y: 200, w: 60, h: 16 };
  const points = (d: string) => [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0])).reduce<[number, number][]>((all, v, i) => { if (i % 2) must(all.at(-1))[1] = v; else all.push([v, 0]); return all; }, []);
  it("draws the same mark the same way, and two marks differently", () => {
    expect(ring("pa", word)).toBe(ring("pa", word));
    expect(ring("pa", word)).not.toBe(ring("pb", word));
    expect(ring("pa", word)).not.toMatch(/NaN|Infinity/);
  });
  it("goes all the way round the words, close by them", () => {
    for (const w of [8, 60, 420]) {
      const box = { ...word, w }, at = points(ring(`p${w}`, box)), xs = at.map((p) => p[0]), ys = at.map((p) => p[1]);
      expect(Math.min(...xs)).toBeLessThan(box.x); expect(Math.max(...xs)).toBeGreaterThan(box.x + w);
      expect(Math.min(...ys)).toBeLessThan(box.y); expect(Math.max(...ys)).toBeGreaterThan(box.y + box.h);
      expect(Math.min(...xs)).toBeGreaterThan(box.x - 16); expect(Math.max(...ys)).toBeLessThan(box.y + box.h + 12);
    }
  });
  it("draws a line under each line of a longer passage, beside them on a turned page, and a tick when done", () => {
    const lines = [word, { ...word, y: 220 }, { ...word, y: 240 }];
    expect(penOf("p", [word]).strokes).toHaveLength(1);
    const long = penOf("p", lines, { done: true });
    expect(long.strokes).toHaveLength(3);
    expect(long.tick).toBeTruthy();
    for (const [, y] of points(must(long.strokes[0]))) expect(Math.abs(y - 217)).toBeLessThan(3);
    for (const [x] of points(under("p", { x: 50, y: 10, w: 14, h: 200 }, "left"))) expect(Math.abs(x - 49)).toBeLessThan(3);
    expect(penOf("p", [])).toEqual({ strokes: [] });
    expect(penOf("p", Array.from({ length: 500 }, () => word)).strokes).toHaveLength(60);
  });
});

describe("where a note stands", () => {
  const page = { w: 600, h: 800 }, text = [{ x: 0.15, y: 0.1, w: 0.7, h: 0.8 }];
  it("in the margin nearer the words, by their first line, never on each other or past the page", () => {
    const at = notesBeside([{ lines: [{ x: 300, y: 200, w: 200, h: 16 }], words: "Task · To do" }, { lines: [{ x: 320, y: 205, w: 200, h: 16 }], words: "Card" }, { lines: [{ x: 100, y: 200, w: 40, h: 16 }], words: "Card" }, { lines: [{ x: 300, y: 795, w: 200, h: 5 }], words: "Card" }], text, page);
    expect(at.map((p) => p.side)).toEqual(["right", "right", "left", "right"]);
    expect(at[0]).toMatchObject({ top: 200, room: 82 });
    expect(must(at[1]).top).toBeGreaterThanOrEqual(220);
    expect(must(at[2]).top).toBe(200);
    expect(must(at[3]).top).toBeLessThan(785);
  });
  it("under what takes a press there already: a review marker, a dot of Study's, the paper tag", () => {
    const note = (y: number, x = 300) => ({ lines: [{ x, y, w: 200, h: 16 }], words: "Card" });
    const marker = { x: 569, y: 192, w: 36, h: 36 }, tag = { x: 430, y: 0, w: 170, h: 110 };
    expect(notesBeside([note(200)], text, page, [marker])[0]?.top).toBe(228);
    // Two of them one under the other, told in any order, and a second note under the first.
    expect(notesBeside([note(200), note(204)], text, page, [{ ...marker, y: 226 }, marker]).map((p) => p.top)).toEqual([262, 282]);
    expect(notesBeside([{ lines: [], words: "Card" }], text, page, [tag])[0]?.top).toBe(110);
    // On the other side of the page, or further down, it is in nobody's way.
    expect(notesBeside([note(200)], text, page, [{ x: 60, y: 190, w: 26, h: 26 }, { ...marker, y: 300 }])[0]?.top).toBe(200);
  });
  it("as an icon where the text runs to the edge, and at the top of the page for words that are gone", () => {
    expect(notesBeside([{ lines: [], words: "Task" }], [{ x: 0, y: 0, w: 1, h: 1 }], page)).toEqual([{ side: "right", top: 4, room: 0 }]);
  });
});

it("finds the paragraph of words the page says more than once", () => {
  const blocks = [{ id: "b1", text: "Pay the fee. Pay the fee." }, { id: "b2", text: "Then pay the fee." }];
  expect([0, 1, 2, 9].map((nth) => blockFor(blocks, { text: "pay the fee", nth }))).toEqual(["b1", "b1", "b2", "b1"]);
});

it("opens only for the ids it is told about, and is on for `true` alone", () => {
  const pass = vi.fn();
  expect(openTask({ task: "pass:p1" }, { pass })).toBe(true);
  expect(pass).toHaveBeenCalledExactlyOnceWith("p1");
  for (const other of [{ task: "sit:1" }, { task: "p1" }, { task: ":p1" }, { task: "toString:1" }, { task: 4 }, {}, null, "pass:p1", { path: "a.pdf" }]) expect(openTask(other, { pass })).toBe(false);
  expect(pass).toHaveBeenCalledTimes(1);
  expect([{ labsPassOn: true }, { labsPassOn: "true" }, {}, null].map(passOnOn)).toEqual([true, false, false, false]);
});

// See a review through (Labs: `labsReviewWork`), the rules: how Board's list is read for the tasks of a review, what counts as
// settled, and exactly what goes into Schedule's form.
import { describe, expect, it } from "vitest";
import { dayWords, livesOf, type Made, meetingData, minutesFor, openNotes, progressOf, readTold, settledOf, settledWords, toldKey } from "../src/reviewwork/model";
import { labSwitches } from "../src/labs/settings";
import type { Note, ReviewView } from "../src/review";
import { indexMarks, markWords, withDone } from "../src/reviewMarks/marks";
import { newDraft } from "../../schedule/src/form";
import { readSent, sentDraft } from "../../schedule/src/sentIn";

const note = (id: string, page: number, body = `${id} says`, by = "Asha"): Note => ({
  id, revision: 1, contentHash: "h", body, author: { id: by.toLowerCase(), name: by }, createdAt: 1, outdated: false, anchor: { kind: "page", page, quote: null, prefix: null, suffix: null },
  onLatest: { revision: 1, state: "current", pages: [page] }, cites: { revision: 1, contentHash: "h", page, quote: null, text: "" }, reference: { reviewId: "review", revision: 1, page }, replies: [],
});
const review = (...comments: Note[]): ReviewView => ({ review: { id: "review", title: "Plan", orgId: "org", workspaceId: "ws", projectId: "prj", latestRevision: 3, canRevise: false }, revisions: [], comments });
const COLUMNS = [{ id: "todo", name: "To do" }, { id: "doing", name: "In progress" }, { id: "done", name: "Finished" }];
const task = (id: string, columnId: string, more: object = {}) => ({ id, title: `${id} title`, column: COLUMNS.find((c) => c.id === columnId)?.name, columnId, assignee: null, due: null, ...more });
const board = (tasks: unknown[], more: object = {}) => ({ board: { workspace: "Studio", project: "Launch", columns: COLUMNS, ...more }, tasks });

describe("where the tasks stand", () => {
  const made: Made = [["a", "t1"], ["b", "t2"], ["c", "t3"]];
  it("says the column, who and when, Done for the last column, and that one is gone", () => {
    const lives = livesOf(board([task("t1", "doing", { assignee: "Priya", due: "2099-01-09" }), task("t2", "done", { assignee: "Ben" }), task("other", "done")]), made);
    expect([...lives ?? []]).toEqual([
      ["t1", { word: "In progress", title: "t1 title", who: "Priya", due: "2099-01-09", done: false, gone: false }],
      ["t2", { word: "Done", title: "t2 title", who: "Ben", due: "", done: true, gone: false }],
      ["t3", { word: "no longer on the board", title: "", who: "", due: "", done: false, gone: true }],
    ]);
    expect([...settledOf(made, lives)]).toEqual(["b"]);
  });
  it("goes by the board's own done column", () => {
    expect(livesOf(board([task("t1", "doing"), task("t2", "done")], { doneColumn: "doing" }), made)?.get("t1")?.done).toBe(true);
  });
  it("is nothing for a workspace's own board, or for no list", () => {
    for (const odd of [null, "x", {}, board([], { project: null }), { board: { project: "Launch" } }]) expect(livesOf(odd, made)).toBeNull();
  });
  it("does not call a task gone when the list was too long to hold it, and reads other apps' words as text", () => {
    const many = Array.from({ length: 499 }, (_, i) => task(`x${i}`, "todo"));
    const lives = livesOf(board([...many, task("t1", "todo", { assignee: `Pri\u202eya\n${"y".repeat(200)}`, due: "<b>" })]), made);
    expect([...lives?.keys() ?? []]).toEqual(["t1"]);
    expect(lives?.get("t1")).toMatchObject({ who: expect.stringMatching(/^Priya y{54}$/), due: "" });
  });
});

describe("how much is settled", () => {
  const view = review(note("late", 5), note("first", 1), note("second", 1), note("mid", 3));
  it("has one entry a comment, by page, filled for a task that is done", () => {
    const made: Made = [["mid", "t1"], ["first", "t2"]], lives = livesOf(board([task("t1", "done"), task("t2", "todo")]), made);
    const each = progressOf(view, made, lives) ?? [];
    expect([each, settledWords(each)]).toEqual([[false, false, true, false], "1 of 4 settled"]);
    expect(openNotes(view, settledOf(made, lives)).map((n) => n.id)).toEqual(["first", "second", "late"]);
  });
  it("says nothing with no task, no answer, or only tasks that are gone; a task of a comment that was deleted counts for nothing", () => {
    expect(progressOf(view, [], livesOf(board([]), []))).toBeNull();
    expect(progressOf(view, [["mid", "t1"]], null)).toBeNull();
    expect(progressOf(view, [["mid", "t1"]], livesOf(board([]), [["mid", "t1"]]))).toBeNull();
    const made: Made = [["deleted", "t1"]];
    expect(progressOf(view, made, livesOf(board([task("t1", "done")]), made))).toEqual([false, false, false, false]);
  });
  it("puts a tick on a marker only when every comment on that passage is settled", () => {
    const at = review(note("a", 1), note("b", 1), note("c", 2)), index = indexMarks(at, 1, "h", [], 5);
    expect(withDone(index, new Set())).toBe(index);
    expect(withDone(index, new Set(["a", "c"])).all.map(markWords)).toEqual(["Mark 1, 2 comments from Asha on page 1", "Mark 2, settled, comment from Asha on page 2"]);
    const both = withDone(index, new Set(["a", "b"]));
    expect([both.of("b")?.done, both.page(1)[0]?.done, both.of("c")?.done]).toEqual([true, true, undefined]);
  });
  it("remembers a number and nothing else", () => {
    expect([{ v: 1, told: 4 }, { v: 2, told: 4 }, { v: 1, told: -1 }, { v: 1, told: "4" }, null].map(readTold)).toEqual([4, 0, 0, 0, 0]);
    expect(toldKey("acct/ws", "r")).toBe("mini.reader.reviewwork.v1:acct%2Fws:r");
  });
});

describe("going over it together", () => {
  const now = new Date("2099-01-05T09:10").getTime();
  it("takes three minutes a comment, from 15 to 60", () => { expect([2, 5, 6, 9, 20, 200].map(minutesFor)).toEqual([15, 15, 20, 30, 60, 60]); });
  it("sends the title, the open comments, a time and the way back, and nothing else", () => {
    const view = review(note("a", 3, "Fix the total.\nIt is <b>wrong</b>", "Ben"), note("b", 1, "Who signs?"));
    expect(meetingData(view, openNotes(view, new Set()), { date: "2099-01-06", time: "10:00" }, now)).toEqual({
      title: "Go over “Plan”", notes: "From the review of “Plan”. 2 comments to settle:\n1. Page 1, Asha: Who signs?\n2. Page 3, Ben: Fix the total. It is <b>wrong</b>",
      start: "2099-01-06T10:00", end: "2099-01-06T10:15", back: { view: "main", params: { review: { reviewId: "review", revision: 3, page: 1 } } },
    });
  });
  it("starts at the next half hour without an open time, or with one that is over", () => {
    for (const at of [undefined, { date: "2099-01-05", time: "08:00" }]) expect(meetingData(review(note("a", 1), note("b", 1)), [note("a", 1), note("b", 1)], at, now)).toMatchObject({ start: "2099-01-05T09:30", end: "2099-01-05T09:45" });
  });
  it("stays within what an event holds, and says how many were left out", () => {
    const many = Array.from({ length: 60 }, (_, i) => note(`n${i}`, i + 1, "word ".repeat(200))), data = meetingData({ ...review(...many), review: { ...review().review, title: "T".repeat(300) } }, many, undefined, now);
    expect(data.title.length).toBeLessThanOrEqual(120);
    expect(data.notes.length).toBeLessThanOrEqual(1900);
    expect(data.notes).toMatch(/\nAnd \d+ more in the review\.$/);
    expect(data.notes.split("\n").length - 2 + Number(/And (\d+) more/.exec(data.notes)?.[1])).toBe(60);
  });
  it("fills in Schedule's own form", () => {
    const view = review(note("a", 3), note("b", 1)), data = meetingData(view, openNotes(view, new Set()), { date: "2099-01-06", time: "10:00" }, now);
    const sent = readSent({ intent: "create.event", from: "dev.mini.reader", data });
    if (!sent) throw new Error("not taken");
    const { draft } = sentDraft(sent, { base: newDraft(now, undefined, "everyone"), now, weekStart: 1 });
    expect(draft).toMatchObject({ title: data.title, notes: data.notes, start: "10:00", end: "10:15", from: { app: "dev.mini.reader", back: data.back } });
  });
});

it("reads the switch strictly, and says a day shortly", () => {
  expect([{ labsReviewWork: true }, { labsReviewWork: "true" }, {}, null].map((s) => labSwitches(s).reviewWork)).toEqual([true, false, false, false]);
  expect([dayWords("2099-01-09", new Date("2099-03-01")), dayWords("2100-01-09", new Date("2099-03-01"))]).toEqual(["Jan 9", "Jan 9, 2100"]);
});

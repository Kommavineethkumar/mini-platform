// What a pinned task, event, note or chat says now: read from what the apps answer, and never taken for gone without their word.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dayFigure, dayOfTile, eventFigure } from "../src/core/countdown";
import { TASKS_MAX, dueWords, eventFromPin, isPart, liveLines, noteIsGone, readChat, readEvent, readNote, readTask, tickNote, tickTask, type LiveNote, type LiveTask } from "../src/core/livePins";
import { liveRef, pinFromIntent, samePin, type NotePin } from "../src/core/pins";
import type { Instance } from "../src/core/types";

const at = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime();
const NOW = at(24, 9);
const pin = (from: string, params: Record<string, unknown>, o: Record<string, unknown> = {}) => pinFromIntent({ intent: "share.text", data: { text: "x", title: "T", back: { view: "main", params }, ...o }, from }) as NotePin;

describe("what a pin is about", () => {
  it("goes by the way back of the app that sent it, and nothing else", () => {
    expect(liveRef(pin("dev.mini.teamboard", { task: "tsk_1" }))).toEqual({ k: "task", id: "tsk_1" });
    expect(liveRef(pin("dev.mini.schedule", { eventId: "e1", day: "2026-12-26" }))).toEqual({ k: "event", id: "e1", day: "2026-12-26" });
    expect(liveRef(pin("dev.mini.notes", { noteId: "n1" }))).toEqual({ k: "note", id: "n1" });
    expect(liveRef(pin("dev.mini.agent", { conversationId: "c1", seam: true }))).toEqual({ k: "chat", id: "c1" });
    for (const p of [pin("dev.mini.schedule", { eventId: "e1", day: "soon" }), pin("dev.mini.browser", { noteId: "n1" }), pin("dev.mini.notes", { noteId: "" }), pin("dev.mini.notes", { noteId: "n1" }, { part: true }), null]) expect(liveRef(p)).toBeNull();
  });
  it("knows the same task again, also when its words changed", () => {
    const doc = { items: [{ id: "a", ref: { t: "builtin", id: "note" }, size: "m", input: { text: "old", from: "dev.mini.teamboard", back: { view: "main", params: { task: "tsk_1" } } } }] as Instance[] };
    expect(samePin(doc, pin("dev.mini.teamboard", { task: "tsk_1" }))?.id).toBe("a");
    expect(samePin(doc, pin("dev.mini.teamboard", { task: "tsk_2" }))).toBeUndefined();
  });
});

const board = { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] };
const task = (o = {}) => ({ id: "tsk_1", title: "Poster files", column: "To do", columnId: "todo", due: "2026-12-28", ...o });
describe("a task", () => {
  const read = (o = {}, b = {}) => readTask({ board: { ...board, ...b }, tasks: [task(o)] }, "tsk_1") as LiveTask;
  it("offers the tick to the last column with the way back, and not where it is not this person's to give", () => {
    expect(tickTask(read())).toMatchObject({ id: "teamboard.task.update.v1", input: { id: "tsk_1", column: "done" }, undo: { input: { id: "tsk_1", column: "todo" } } });
    for (const t of [read({ columnId: "done" }), read({ blocked: true }), read({}, { readOnly: true }), read({}, { doneColumn: "done" }), read({}, { finishOnBoard: true })]) expect(tickTask(t)).toBeUndefined();
    expect(read({ columnId: "done" }).done).toBe(true);
  });
  it("is gone only when the whole board was read, and away when the answer is not one", () => {
    expect(readTask({ board, tasks: [] }, "tsk_1")).toEqual({ k: "task", s: "gone" });
    expect(readTask({ board, tasks: Array.from({ length: TASKS_MAX }, (_, i) => ({ id: `x${i}` })) }, "tsk_1").s).toBe("away");
    for (const bad of [null, {}, { tasks: [] }, { board: {}, tasks: [] }]) expect(readTask(bad, "tsk_1").s).toBe("away");
  });
  it("says when it is due", () => {
    expect(dueWords("2026-12-24", NOW)).toEqual({ text: "Due today", tone: "now" });
    expect(dueWords("2026-12-25", NOW)).toEqual({ text: "Due tomorrow" });
    expect(dueWords("2026-12-28", NOW)?.text).toMatch(/^Due .*28.*, in 4 days$/);
    expect(dueWords("2026-12-23", NOW)).toMatchObject({ text: expect.stringMatching(/1 day late$/), tone: "late" });
    expect(dueWords(null, NOW)).toBeUndefined();
  });
});

describe("an event", () => {
  it("reads when it is, gone, or away", () => {
    expect(readEvent({ found: true, start: at(26, 10), end: at(26, 11), private: true })).toEqual({ k: "event", s: "ok", start: at(26, 10), end: at(26, 11) });
    expect(readEvent({ found: false }).s).toBe("gone");
    for (const bad of [null, {}, { found: false, incomplete: true }, { found: true }, { found: true, start: "x", end: 3 }]) expect(readEvent(bad).s).toBe("away");
  });
  it("counts days, then hours and minutes, says Now while it is on and Over after it", () => {
    const e = { start: at(26, 10), end: at(26, 11) };
    expect(eventFigure(e, NOW)).toMatchObject({ big: "2", unit: "days to go", line: expect.stringMatching(/26.*10:00/) });
    expect(eventFigure(e, at(25, 23))).toMatchObject({ big: "1", unit: "day to go" });
    expect(eventFigure(e, at(26, 7))).toMatchObject({ big: "3", unit: "hours to go", near: true });
    expect(eventFigure(e, at(26, 9, 35))).toMatchObject({ big: "25", unit: "min to go" });
    expect(eventFigure(e, at(26, 10, 5))).toMatchObject({ big: "Now", line: expect.stringMatching(/^Until 11:00/) });
    expect(eventFigure(e, at(27, 9))).toMatchObject({ big: "Over", over: true, line: expect.stringMatching(/^It was yesterday/) });
    expect(eventFigure({ start: at(26), end: at(27) }, at(26, 9))).toMatchObject({ big: "Today" });
    expect(eventFigure({ start: at(26), end: at(27) }, NOW).line).not.toMatch(/12:00/);
  });
  it("falls back to the day and the time that were sent", () => {
    const p = pin("dev.mini.schedule", { eventId: "e1", day: "2026-12-26" }, { text: "Saturday, December 26, 2026, 10:00 – 10:30\nBring the poster" });
    expect(eventFromPin(p, { day: "2026-12-26" }, NOW)).toMatchObject({ start: at(26, 10), allDay: false });
    expect(eventFromPin({ ...p, text: "Bring the poster" }, { day: "2026-12-26" }, NOW)).toEqual({ start: at(26), end: at(27), allDay: true });
  });
});

describe("a picked day", () => {
  it("counts down, says Today, and counts up after it", () => {
    expect(dayFigure("2027-03-12", NOW)).toMatchObject({ big: "78", unit: "days to go" });
    expect(dayFigure("2026-12-24", NOW)).toMatchObject({ big: "Today", near: true });
    expect(dayFigure("2026-12-23", NOW)).toMatchObject({ big: "1", unit: "day since", over: true });
    expect(dayOfTile({ day: "2027-02-30" })).toBeNull();
    expect(dayOfTile(undefined)).toBeNull();
  });
});

describe("a note", () => {
  const note = (text: string, o: Partial<LiveNote> = {}): LiveNote => ({ k: "note", s: "ok", text, title: "Lisbon trip", updatedAt: NOW, ...o });
  it("keeps the number of every line, with the title drawn once", () => {
    expect(liveLines(note("# Lisbon trip\n- [ ] Hotel\n- [x] Flights"))).toMatchObject([{ t: "check", at: 1, text: "Hotel" }, { t: "check", at: 2, done: true }]);
    expect(liveLines(note("Lisbon trip"))).toMatchObject([{ t: "md", text: "Lisbon trip" }]);
    expect(tickNote("n1", { at: 1, text: "Hotel" }, true, "w").input).toEqual({ id: "n1", line: 1, text: "Hotel", done: true, expectedWorkspace: "w" });
  });
  it("tells a selection from the whole note while the note is as it was", () => {
    const whole = note("# Lisbon trip\n- [ ] Hotel\n- [x] Flights", { updatedAt: 5 }), p = (text: string, on = 10) => ({ ...pin("dev.mini.notes", { noteId: "n1" }, { text }), at: on });
    expect(isPart(p("- [ ] Hotel"), whole)).toBe(true);
    expect(isPart(p(whole.text), whole)).toBe(false);
    expect(isPart(p("- [ ] Hotel", 3), whole)).toBe(false); // changed since: it can't be told, so it follows
  });
  it("is gone only by the words Notes has for it", () => {
    const notes = readFileSync(new URL("../../notes/src/worker.ts", import.meta.url), "utf8");
    expect(notes).toContain("`No note with id ${id}`");
    expect(notes).toContain('"That note is in Trash, so it can\'t be read.');
    expect(noteIsGone("No note with id n1")).toBe(true);
    expect(noteIsGone("That note is in Trash, so it can't be read. Restore it first.")).toBe(true);
    expect(noteIsGone("Can't reach Mini right now. Is it still running?")).toBe(false);
    expect(readNote({ note: { text: 3 } }).s).toBe("away");
  });
});

it("a chat says it works, waits or stopped, and is quiet when its last run is done", () => {
  const run = (status: string, startedAt: number, conversationId = "c1") => ({ status, startedAt, conversationId });
  expect(readChat({ runs: [run("done", 1), run("waiting", 2), run("running", 3, "c2")] }, "c1")).toEqual({ k: "chat", s: "ok", run: "waiting" });
  expect(readChat({ runs: [run("done", 3), run("error", 1)] }, "c1")).toEqual({ k: "chat", s: "ok" });
  expect(readChat({}, "c1").s).toBe("away");
});

describe("a pinned file", () => {
  it("says what it is, with its first words, and takes no picture but the four kinds Files gives", async () => {
    const { fileIsGone, fileWords, pictureUrl, readFile } = await import("../src/core/livePins");
    expect(readFile({ size: 2048, preview: { kind: "markdown", content: "# Plan\r\nBook the hall\n" } })).toEqual({ k: "file", s: "ok", kind: "markdown", size: 2048, text: "# Plan\nBook the hall" });
    expect(readFile({ size: 9, preview: { kind: "csv", rows: [["a", "b"], ["1", "2"]] } })).toMatchObject({ text: "a  ·  b\n1  ·  2" });
    expect(readFile({ size: 5e6, preview: { kind: "pdf" } })).toEqual({ k: "file", s: "ok", kind: "pdf", size: 5e6 });
    for (const bad of [null, {}, { preview: 3 }]) expect(readFile(bad)).toEqual({ k: "file", s: "away" });
    expect(pictureUrl({ mediaType: "image/png", data: "AAAA" })).toBe("data:image/png;base64,AAAA");
    for (const bad of [{ mediaType: "image/svg+xml", data: "AAAA" }, { mediaType: "image/png", data: "\"><script>" }, null]) expect(pictureUrl(bad)).toBeUndefined();
    expect([fileWords("Lease.pdf", "pdf", 245_760), fileWords("a.png", "image", 3 * 1024 * 1024), fileWords("Makefile", "text", 12)]).toEqual(["PDF file, 240 KB", "Picture, 3.0 MB", "File, 12 bytes"]);
    expect([fileIsGone("not_found", true), fileIsGone("not_found", false), fileIsGone("timeout", true)]).toEqual([true, false, false]);
  });
});


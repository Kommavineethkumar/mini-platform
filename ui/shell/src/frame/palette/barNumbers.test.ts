// "The bar knows the pane", numbers and times in plain words (labs.bar, command.html#bar), pure: how the words after a
// pane's verb are read as a number or a time, which number field they fill, and what never makes a row.
import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import { whyHere } from "./barWhy";
import { fieldKind, numberFill, readNumberWords } from "./barNumbers";
import { WORDS_GROUP_KEY, wordsItems, wordsLine, wordsSeed } from "./barWords";

const FOCUS = "dev.mini.focus", READER = "dev.mini.reader", EDITOR = "dev.mini.editor", NOTES = "dev.mini.notes", TERM = "dev.mini.terminal";
const PREVIEW = { kind: "text", template: "Does it." };
const act = (id: string, title: string, sideEffect: ActionInfo["sideEffect"], input: unknown, appId: string, preview: unknown = PREVIEW): ActionInfo =>
  ({ id, title, sideEffect, handler: "worker", appId, appName: appId, input, ...(preview ? { preview } : {}) }) as ActionInfo;
const str = { type: "string" };

// The shapes of the real manifests.
const START = act("focus.session.start.v1", "Session Start", "local", { type: "object", properties: { title: str, minutes: { type: "integer", minimum: 15, maximum: 180 }, linkedHourId: str, expectedWorkspace: str } }, FOCUS);
const PAUSE = act("focus.session.pause.v1", "Session Pause", "local", { type: "object", properties: { expectedWorkspace: str } }, FOCUS);
const GOTO = act("reader.goto.v1", "Go to a page or passage", "none", { type: "object", properties: { path: str, page: { type: "integer" }, blockId: str } }, READER);
const OPEN = act("editor.open.v1", "Open a file in the editor", "none", { type: "object", properties: { path: str, line: { type: "integer", minimum: 1 }, column: { type: "integer", minimum: 1 } }, required: ["path"] }, EDITOR);
const SEARCH = act("notes.search.v1", "Search notes", "none", { type: "object", properties: { query: str, limit: { type: "integer", minimum: 1 } }, required: ["query"] }, NOTES);
const RUN = act("terminal.run.v1", "Run a command in a terminal session", "external", { type: "object", properties: { sessionId: str, command: str, waitSeconds: { type: "integer", minimum: 1, maximum: 55 } }, required: ["sessionId", "command"] }, TERM);
const REMEMBER = act("agent.memory.remember.v1", "Remember something", "local", { type: "object", properties: { importance: { type: "integer", minimum: 1, maximum: 5 } } }, NOTES);
const ZOOM = act("reader.zoom.v1", "Set the zoom", "local", { type: "object", properties: { zoom: { type: "number", minimum: 0.5, maximum: 4 } } }, READER);
const PLUMB = act("x.fire.v1", "Fire it", "local", { type: "object", properties: { scheduledFor: { type: "integer" }, tzOffsetMinutes: { type: "integer" }, expectedUpdatedAt: { type: "integer" }, maxSteps: { type: "integer" }, limit: { type: "integer" } } }, NOTES);
const TWO = act("x.close.v1", "Close an hour", "local", { type: "object", properties: { score: { type: "integer" }, focus: { type: "integer" } } }, NOTES);

describe("reading the words as a number or a time", () => {
  it("reads numbers, lengths of time, pages and lines", () => {
    expect(readNumberWords("25")).toEqual({ kind: "plain", value: 25, said: "25" });
    expect(readNumberWords("25 minutes")).toMatchObject({ kind: "time", seconds: 1500 });
    expect(readNumberWords("25m")).toMatchObject({ kind: "time", seconds: 1500 });
    expect(readNumberWords("1 hour")).toMatchObject({ kind: "time", seconds: 3600 });
    expect(readNumberWords("1.5 hours")).toMatchObject({ kind: "time", seconds: 5400 });
    expect(readNumberWords("1h30")).toMatchObject({ kind: "time", seconds: 5400 });
    expect(readNumberWords("1 hour and 15 minutes")).toMatchObject({ kind: "time", seconds: 4500 });
    expect(readNumberWords("hour")).toMatchObject({ kind: "time", seconds: 3600 });
    expect(readNumberWords("half an hour")).toMatchObject({ kind: "time", seconds: 1800 });
    expect(readNumberWords("90 s")).toMatchObject({ kind: "time", seconds: 90 });
    expect(readNumberWords("page 12")).toEqual({ kind: "page", value: 12, said: "page 12" });
    expect(readNumberWords("p. 12")).toMatchObject({ kind: "page", value: 12 });
    expect(readNumberWords("line 40")).toMatchObject({ kind: "line", value: 40 });
  });
  it("reads nothing else", () => {
    for (const w of ["", "ring", "-5", "12 apples", "1h75", "page twelve", "1234567890", "4111 1111 1111 1111", "25 minutes ago"]) expect(readNumberWords(w)).toBeNull();
  });
  it("tells a field's kind from its name, and never fills plumbing", () => {
    expect(fieldKind("minutes")).toBe("minutes");
    expect(fieldKind("durationMinutes")).toBe("minutes");
    expect(fieldKind("waitSeconds")).toBe("seconds");
    expect(fieldKind("timeoutSec")).toBe("seconds");
    expect(fieldKind("page")).toBe("page");
    expect(fieldKind("line")).toBe("line");
    expect(fieldKind("importance")).toBe("plain");
    for (const k of ["tzOffsetMinutes", "scheduledFor", "expectedUpdatedAt", "keptAt", "sentAt", "maxSteps", "minScore", "limit", "taskId", "maxBytes", "ttlMs"]) expect(fieldKind(k)).toBeNull();
  });
});

describe("which number field the words fill", () => {
  it("puts a time into the minutes field, converted", () => {
    expect(numberFill(START.input, "25")).toEqual({ key: "minutes", text: "25", shown: "25 minutes", said: null, named: false });
    expect(numberFill(START.input, "25 minutes")).toEqual({ key: "minutes", text: "25", shown: "25 minutes", said: null, named: true });
    expect(numberFill(START.input, "1 hour")).toEqual({ key: "minutes", text: "60", shown: "60 minutes", said: "1 hour", named: true });
    expect(numberFill(START.input, "1h30")?.text).toBe("90");
  });
  it("puts a time into a seconds field, converted", () => {
    expect(numberFill(RUN.input, "45 seconds")).toMatchObject({ key: "waitSeconds", text: "45", shown: "45 seconds" });
    expect(numberFill(RUN.input, "half a minute")).toBeNull();
    expect(numberFill(RUN.input, "2 min")).toBeNull(); // 120 is past the field's 55
  });
  it("puts a page or a line where it says, and a bare number into the one number field", () => {
    expect(numberFill(GOTO.input, "12")).toMatchObject({ key: "page", text: "12", shown: "page 12" });
    expect(numberFill(GOTO.input, "page 12")).toMatchObject({ key: "page", named: true });
    expect(numberFill(OPEN.input, "line 40")).toMatchObject({ key: "line", text: "40", shown: "line 40", named: true });
    expect(numberFill(REMEMBER.input, "3")).toMatchObject({ key: "importance", shown: "Importance 3" });
    expect(numberFill(ZOOM.input, "1.5")).toMatchObject({ key: "zoom", text: "1.5", shown: "Zoom 1.5" });
  });
  it("makes none when the field would not take it, or it is not clear which field", () => {
    expect(numberFill(START.input, "10")).toBeNull(); // under 15
    expect(numberFill(START.input, "4 hours")).toBeNull(); // over 180
    expect(numberFill(START.input, "25.5")).toBeNull(); // not whole
    expect(numberFill(START.input, "page 3")).toBeNull();
    expect(numberFill(OPEN.input, "40")).toBeNull(); // a line or a column
    expect(numberFill(TWO.input, "3")).toBeNull();
    expect(numberFill(PLUMB.input, "3")).toBeNull();
    expect(numberFill(PLUMB.input, "30 minutes")).toBeNull();
    expect(numberFill(GOTO.input, "line 4")).toBeNull();
  });
});

describe("rows from numbers over the pane", () => {
  it("makes the pane's verb a row with the number in its field", () => {
    expect(wordsItems("start 25", [START, PAUSE], FOCUS).map((i) => i.title)).toEqual(["Session Start: 25 minutes"]);
    expect(wordsItems("start for 1 hour", [START], FOCUS).map((i) => i.title)).toEqual(["Session Start: 60 minutes"]);
    expect(wordsItems("begin an hour", [START], FOCUS).map((i) => i.title)).toEqual(["Session Start: 60 minutes"]);
    expect(wordsItems("go to page 12", [GOTO], READER).map((i) => i.title)).toEqual(["Go to a page or passage: page 12"]);
    expect(wordsItems("go to 12", [GOTO], READER).map((i) => i.title)).toEqual(["Go to a page or passage: page 12"]);
    expect(wordsItems("open line 40", [OPEN], EDITOR).map((i) => i.title)).toEqual(["Open a file in the editor: line 40"]);
    expect(wordsSeed(START, "start 1h30")).toEqual({ key: "minutes", label: "Minutes", text: "90", shown: "90 minutes", said: "1h30", verb: "start" });
  });
  it("leaves free words as they were: a bare number in a search is still searched for", () => {
    expect(wordsSeed(SEARCH, "search 12")).toEqual({ key: "query", label: "Query", text: "12" });
    expect(wordsSeed(OPEN, "open 40")).toEqual({ key: "path", label: "Path", text: "40" });
    // The last-word verb is for numbers only: "start writing" finds no free-text field in Session Start.
    expect(wordsSeed(START, "start writing")).toBeNull();
    // A two-word title's last word is not a verb unless it is one.
    expect(wordsItems("notes 12", [SEARCH], NOTES)).toEqual([]);
  });
  it("offers nothing for another app's pane, out of range, or a verb the title does not have", () => {
    expect(wordsItems("start 25", [START], READER)).toEqual([]);
    expect(wordsItems("start 5", [START], FOCUS)).toEqual([]);
    expect(wordsItems("pause 25", [START, PAUSE], FOCUS)).toEqual([]);
    expect(wordsItems("start 25", [START], null)).toEqual([]);
  });
  it("says what the number filled, and why the row is there", () => {
    const seed = wordsSeed(START, "start 1 hour");
    expect(wordsLine(seed, "60")).toBe("Your words fill Minutes: 60, from “1 hour”. Change it here if you mean something else.");
    expect(wordsLine(wordsSeed(GOTO, "go to 12"), "12")).toBe("Your words fill Page: 12. Change it here if you mean something else.");
    expect(wordsLine(seed, "45")).toBeNull();
    const row = { id: "words:focus.session.start.v1", kind: "action" as const, title: "Session Start: 60 minutes", data: START };
    expect(whyHere(row, { query: "start 1 hour", groupKey: WORDS_GROUP_KEY, paneApp: "Focus" })).toEqual([
      '"start" is the verb Session Start names, so “1 hour” fills Minutes.',
      "Focus offers it, and Focus is the pane you are in.",
      "Nothing runs until you press it.",
    ]);
    const go = { id: "words:reader.goto.v1", kind: "action" as const, title: "Go to a page or passage: page 12", data: GOTO };
    expect(whyHere(go, { query: "go to 12", groupKey: WORDS_GROUP_KEY, paneApp: "Reader" })[0]).toBe('"go" is how Go to a page or passage starts, so the number after it fills Page.');
  });
});

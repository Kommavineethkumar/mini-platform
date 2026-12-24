// "The bar knows the pane", a number and words at once (labs.bar, command.html#bar), pure: how the words after a pane's
// verb split into a number or a time and the words it goes with, which two fields they fill, how the row, the line and
// the why say it, and what never splits.
import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import { splitNumberWords } from "./barNumbers";
import { bothKey, seededValues, wordsItems, wordsLine, wordsReasons, wordsSeed } from "./barWords";

const FOCUS = "dev.mini.focus", EDITOR = "dev.mini.editor", CAPITAL = "dev.mini.capital", TERM = "dev.mini.terminal", NOTES = "dev.mini.notes";
const PREVIEW = { kind: "text", template: "Does it." };
const act = (id: string, title: string, sideEffect: ActionInfo["sideEffect"], input: unknown, appId: string): ActionInfo =>
  ({ id, title, sideEffect, handler: "worker", appId, appName: appId === FOCUS ? "Focus" : "Notes", input, preview: PREVIEW }) as ActionInfo;
const str = { type: "string" };

// The shapes of the real manifests.
const START = act("focus.session.start.v1", "Session Start", "local", { type: "object", properties: { title: str, minutes: { type: "integer", minimum: 15, maximum: 180 }, linkedHourId: str, category: str, expectedWorkspace: str } }, FOCUS);
const OPEN = act("editor.open.v1", "Open a file in the editor", "none", { type: "object", properties: { path: str, line: { type: "integer", minimum: 1 }, column: { type: "integer", minimum: 1 } }, required: ["path"] }, EDITOR);
const ADD = act("capital.backlog.add.v1", "Add an opportunity", "local", { type: "object", properties: { title: str, category: str, energy: str, minutes: { type: "integer" }, expectedOutput: str }, required: ["title", "category", "energy", "minutes"] }, CAPITAL);
const RUN = act("terminal.run.v1", "Run a command in a terminal session", "external", { type: "object", properties: { sessionId: str, command: str, waitSeconds: { type: "integer", minimum: 1, maximum: 55 } }, required: ["sessionId", "command"] }, TERM);
const CREATE = act("notes.create.v1", "Create a note", "local", { type: "object", properties: { text: str, minutes: { type: "integer" } }, required: ["text"] }, NOTES);
const SECRET = act("x.start.v1", "Session Start", "local", { type: "object", properties: { title: str, minutes: { type: "integer" }, password: str } }, FOCUS);

describe("splitting the words into a number and the rest", () => {
  it("takes a number or a time in front, and a time, a page or a line at the end", () => {
    expect(splitNumberWords("25 on the pricing page")).toEqual({ number: "25", words: "pricing page", numberFirst: true });
    expect(splitNumberWords("25: pricing")).toEqual({ number: "25", words: "pricing", numberFirst: true });
    expect(splitNumberWords("25 minutes pricing copy")).toEqual({ number: "25 minutes", words: "pricing copy", numberFirst: true });
    expect(splitNumberWords("1 hour and 30 minutes on review")).toEqual({ number: "1 hour and 30 minutes", words: "review", numberFirst: true });
    expect(splitNumberWords("half an hour on review")).toMatchObject({ number: "half an hour", words: "review" });
    expect(splitNumberWords("pricing page for 25 minutes")).toEqual({ number: "25 minutes", words: "pricing page", numberFirst: false });
    expect(splitNumberWords("src/app.ts line 40")).toEqual({ number: "line 40", words: "src/app.ts", numberFirst: false });
    expect(splitNumberWords("writing for an hour")).toEqual({ number: "hour", words: "writing", numberFirst: false });
  });
  it("leaves the words whole when the number could be part of them", () => {
    for (const w of ["12 apples", "ring 2", "the next hour", "pricing", "25", "25 minutes", "on 25 minutes", "pricing 25"]) expect(splitNumberWords(w)).toBeNull();
  });
});

describe("a number and words in one row", () => {
  it("fills Minutes and Title over Focus, in the order typed", () => {
    expect(wordsSeed(START, "start 25 on the pricing page")).toEqual({
      key: "title", label: "Title", text: "pricing page", verb: "start", numberFirst: true,
      also: { key: "minutes", label: "Minutes", text: "25", shown: "25 minutes", said: null, words: "25" },
    });
    expect(wordsSeed(START, "start pricing page for 1 hour")).toMatchObject({ key: "title", text: "pricing page", numberFirst: false, also: { key: "minutes", text: "60", said: "1 hour" } });
    expect(wordsItems("start 25 on the pricing page", [START], FOCUS).map((i) => [i.title, i.sub])).toEqual([["Session Start: 25 minutes, “pricing page”", "Your words fill Minutes and Title · Focus"]]);
    expect(wordsItems("start pricing for 1 hour", [START], FOCUS).map((i) => i.title)).toEqual(["Session Start: “pricing”, 60 minutes"]);
  });
  it("fills Path and Line over the Editor, and Title and Minutes over Capital", () => {
    expect(wordsSeed(OPEN, "open src/app.ts line 40")).toMatchObject({ key: "path", text: "src/app.ts", also: { key: "line", text: "40", shown: "line 40" } });
    expect(wordsItems("open src/app.ts line 40", [OPEN], EDITOR).map((i) => i.title)).toEqual(["Open a file in the editor: “src/app.ts”, line 40"]);
    expect(wordsSeed(ADD, "add 30 minutes pricing copy")).toMatchObject({ key: "title", text: "pricing copy", also: { key: "minutes", text: "30" } });
  });
  it("puts both into the form, and the line names each field that still holds the words", () => {
    const seed = wordsSeed(START, "start 1 hour on pricing");
    expect(seededValues({ title: "", minutes: "", category: "deep" }, seed)).toEqual({ title: "pricing", minutes: "60", category: "deep" });
    expect(wordsLine(seed, "pricing", "60")).toBe("Your words fill Minutes: 60, from “1 hour”, and Title: “pricing”. Change them here if you mean something else.");
    expect(wordsLine(seed, "pricing", "45")).toBe("Your words fill Title: “pricing”. Change it here if you mean something else.");
    expect(wordsLine(seed, "other", "60")).toBe("Your words fill Minutes: 60, from “1 hour”. Change it here if you mean something else.");
    expect(wordsLine(seed, "other", "45")).toBeNull();
    expect(wordsLine(wordsSeed(OPEN, "open src/a.ts line 4"), "src/a.ts", "4")).toBe("Your words fill Path: “src/a.ts” and Line: 4. Change them here if you mean something else.");
  });
  it("says why the row is there", () => {
    const [row] = wordsItems("start 25 on pricing", [START], FOCUS);
    if (!row) throw new Error("no row");
    expect(wordsReasons(row, "start 25 on pricing", "Focus")[0]).toBe('"start" is the verb Session Start names, so “25” fills Minutes and the other words fill Title.');
  });
  it("never splits a field taken as typed, a secret form, a number the field would not take, or with no number", () => {
    expect(bothKey(RUN)).toBeNull();
    expect(wordsSeed(RUN, "run sleep for 30 seconds")).toMatchObject({ key: "command", text: "sleep for 30 seconds" });
    expect(bothKey(CREATE)).toBeNull();
    expect(wordsSeed(CREATE, "create buy milk for 20 minutes")).toMatchObject({ key: "text", text: "buy milk for 20 minutes" });
    expect(wordsSeed(SECRET, "start 25 on pricing")).toBeNull();
    expect(wordsSeed(START, "start 5 on pricing")).toBeNull(); // under 15
    expect(wordsSeed(START, "start 25 pricing")).toBeNull(); // a bare number needs "on", "for" or a colon after it
    expect(wordsSeed(START, "start writing")).toBeNull();
    expect(wordsSeed(START, "start 4111 1111 1111 1111 on x")).toBeNull();
    expect(wordsSeed(OPEN, "open src/app.ts")).toMatchObject({ key: "path", text: "src/app.ts" });
    expect(wordsSeed(OPEN, "open src/app.ts")?.also).toBeUndefined();
  });
  it("is only for the pane's own app", () => {
    expect(wordsItems("start 25 on pricing", [START], EDITOR)).toEqual([]);
    expect(wordsItems("start 25 on pricing", [START], null)).toEqual([]);
  });
});

// "The bar knows the pane", plain words for the pane's verbs (labs.bar, command.html#bar), pure: which words make a row,
// which field they fill, and what is never offered.
import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import { whyHere } from "./barWhy";
import { WORDS_CAP, WORDS_GROUP_KEY, isWordsRow, sameVerb, seededValues, shortWords, wordsItems, wordsKey, wordsLine, wordsReasons, wordsSeed } from "./barWords";

const NOTES = "dev.mini.notes", TERM = "dev.mini.terminal";
const act = (id: string, title: string, sideEffect: ActionInfo["sideEffect"], input: unknown, appId = NOTES, preview?: unknown): ActionInfo =>
  ({ id, title, sideEffect, handler: "worker", appId, appName: appId === NOTES ? "Notes" : "Terminal", input, ...(preview ? { preview } : {}) }) as ActionInfo;
const text = (extra: Record<string, unknown> = {}) => ({ type: "string", ...extra });
const PREVIEW = { kind: "text", template: "Lists notes with “{query}”." };

const SEARCH = act("notes.search.v1", "Search notes", "none", { type: "object", properties: { query: text(), limit: { type: "integer" } }, required: ["query"] }, NOTES, PREVIEW);
const SEARCH_NO_PREVIEW = act("notes.find.v1", "Search notes quietly", "none", { type: "object", properties: { query: text() }, required: ["query"] });
const CREATE = act("notes.create.v1", "Create a note", "local", { type: "object", properties: { text: text(), pinned: { type: "boolean" } }, required: ["text"] });
const DELETE = act("notes.delete.v1", "Delete a note", "destructive", { type: "object", properties: { text: text() }, required: ["text"] });
const TYPE = act("terminal.input.v1", "Type into a terminal session", "local", { type: "object", properties: { sessionId: text({ minLength: 1 }), data: text({ minLength: 1, maxLength: 20 }) }, required: ["sessionId", "data"] }, TERM);
const RUN = act("terminal.run.v1", "Run a command in a terminal session", "external", { type: "object", properties: { sessionId: text(), command: text() }, required: ["sessionId", "command"] }, TERM);
const STEER = act("agent.run.steer.v1", "Steer the agent's run", "local", { type: "object", properties: { task: text(), text: text() }, required: ["task", "text"] });
const LOGIN = act("notes.lock.v1", "Lock a note", "local", { type: "object", properties: { text: text(), password: text() }, required: ["text"] });
const PICK = act("notes.color.v1", "Color a note", "local", { type: "object", properties: { color: { type: "string", enum: ["red", "blue"] } }, required: ["color"] });

describe("which field the words fill", () => {
  it("takes the one required free-text field, never an id or a field with a fixed form", () => {
    expect(wordsKey(SEARCH)).toBe("query");
    expect(wordsKey(TYPE)).toBe("data");
    expect(wordsKey(PICK)).toBeNull();
    expect(wordsKey(act("x.v1", "Go to it", "local", { type: "object", properties: { id: text(), blockId: text() }, required: ["id", "blockId"] }))).toBeNull();
    expect(wordsKey(act("x.v1", "Open it", "local", { type: "object", properties: { url: text({ format: "uri" }) }, required: ["url"] }))).toBeNull();
  });
  it("picks the field named like free text among several, and an optional query when none is required", () => {
    expect(wordsKey(STEER)).toBe("text");
    expect(wordsKey(act("x.v1", "Add it", "local", { type: "object", properties: { title: text(), category: text() }, required: ["title", "category"] }))).toBe("title");
    expect(wordsKey(act("x.v1", "Add it", "local", { type: "object", properties: { a: text(), b: text() }, required: ["a", "b"] }))).toBeNull();
    expect(wordsKey(act("x.v1", "Go to a passage", "none", { type: "object", properties: { page: { type: "integer" }, query: text() } }))).toBe("query");
  });
  it("leaves out an action with a secret-like field anywhere", () => {
    expect(wordsKey(LOGIN)).toBeNull();
  });
});

describe("what the words put in the form", () => {
  it("matches the title's verb, or a plain word for it, and skips the title's own words and joining words", () => {
    expect(sameVerb("Find", "search")).toBe(true);
    expect(sameVerb("make", "create")).toBe(true);
    expect(sameVerb("delete", "create")).toBe(false);
    expect(wordsSeed(SEARCH, "search ring buffers")).toEqual({ key: "query", label: "Query", text: "ring buffers" });
    expect(wordsSeed(SEARCH, "find notes for ring")?.text).toBe("ring");
    expect(wordsSeed(CREATE, "new note: buy milk")?.text).toBe("buy milk");
    expect(wordsSeed(CREATE, "create a note “Ship it Thursday”")?.text).toBe("Ship it Thursday");
    expect(wordsSeed(TYPE, "type  ls   -la ")?.text).toBe("ls   -la");
    expect(wordsSeed(TYPE, "type into the session git status")).toMatchObject({ key: "data", label: "Data", text: "git status" });
    expect(wordsSeed(STEER, "tell: use fewer tabs")?.text).toBe("use fewer tabs");
  });
  it("makes no row while only the command's name, or a verb alone, is typed", () => {
    expect(wordsSeed(SEARCH, "search")).toBeNull();
    expect(wordsSeed(SEARCH, "search notes")).toBeNull();
    expect(wordsSeed(CREATE, "create a note")).toBeNull();
    expect(wordsSeed(SEARCH, "ring search")).toBeNull();
  });
  it("puts only a web address in a field for one, so that opening an app by its name still opens the app", () => {
    const open = act("browser.open.v1", "Open in Browser", "local", { type: "object", properties: { url: text({ title: "Web address" }) }, required: ["url"] });
    for (const app of ["open chores", "open shared costs", "open notes v1.2 list", "open 3"]) expect(wordsSeed(open, app), app).toBeNull();
    for (const page of ["https://example.com/a", "example.com", "example.co.uk/x?y=1", "localhost:3000", "127.0.0.1:8080/a", "bücher.de"]) expect(wordsSeed(open, `open ${page}`)?.text, page).toBe(page);
  });
  it("never takes a card number, or more than the field holds", () => {
    expect(wordsSeed(SEARCH, "search 4111 1111 1111 1111")).toBeNull();
    // Round two hundred and fifteen: however its digits are separated.
    for (const v of ["4242.4242.4242.4242", "4242/4242/4242/4242", "4242_4242_4242_4242", "4242 4242-4242.4242"]) expect(wordsSeed(SEARCH, `search ${v}`), v).toBeNull();
    expect(wordsSeed(SEARCH, "search 10.12.2026")?.text).toBe("10.12.2026");
    expect(wordsSeed(TYPE, `type ${"x".repeat(21)}`)).toBeNull();
    expect(wordsSeed(TYPE, "type x")?.text).toBe("x");
  });
});

describe("the rows", () => {
  const ALL = [SEARCH, SEARCH_NO_PREVIEW, CREATE, DELETE, TYPE, RUN, STEER, LOGIN];
  it("come only from the pane's own app, as action rows with the words in the title", () => {
    const rows = wordsItems("search ring", ALL, NOTES);
    expect(rows.map((r) => r.id)).toEqual(["words:notes.search.v1"]);
    expect(rows[0]).toMatchObject({ kind: "action", title: "Search notes: “ring”", sub: "Your words fill Query · Notes", data: SEARCH });
    expect(isWordsRow(rows[0]?.id)).toBe(true);
    expect(wordsItems("search ring", ALL, TERM)).toEqual([]);
    expect(wordsItems("search ring", ALL, null)).toEqual([]);
    expect(wordsItems("   ", ALL, NOTES)).toEqual([]);
  });
  it("never offers a delete, or a read-only action with no dry run to show its answer", () => {
    expect(wordsItems("delete ring", ALL, NOTES)).toEqual([]);
    expect(wordsItems("search ring", [SEARCH_NO_PREVIEW], NOTES)).toEqual([]);
  });
  it("lists what stays in Mini before what sends data out, up to the cap", () => {
    const run = act("terminal.type.v1", "Run it out", "external", { type: "object", properties: { data: text() }, required: ["data"] }, TERM);
    const local = act("terminal.type2.v1", "Run it here", "local", { type: "object", properties: { data: text() }, required: ["data"] }, TERM);
    expect(wordsItems("run ls", [run, local], TERM).map((r) => r.id)).toEqual(["words:terminal.type2.v1", "words:terminal.type.v1"]);
    const many = Array.from({ length: 5 }, (_, i) => act(`n.${i}`, "Search here", "local", { type: "object", properties: { q: text() }, required: ["q"] }));
    expect(wordsItems("search x", many, NOTES)).toHaveLength(WORDS_CAP);
  });
  it("shortens long words in the title", () => {
    expect(shortWords("a".repeat(50))).toBe(`${"a".repeat(40)}…`);
    expect(wordsItems(`create ${"word ".repeat(20)}`, [CREATE], NOTES)[0]?.title.endsWith("…”")).toBe(true);
  });
});

describe("the form and why", () => {
  const seed = { key: "query", label: "Query", text: "ring" };
  it("seeds the form without touching the rest", () => {
    const v = { query: "", limit: "5" };
    expect(seededValues(v, seed)).toEqual({ query: "ring", limit: "5" });
    expect(v.query).toBe("");
    expect(seededValues(v, null)).toBe(v);
  });
  it("says what the words filled, only while the field still holds them", () => {
    expect(wordsLine(seed, "ring")).toBe("Your words fill Query: “ring”. Change it here if you mean something else.");
    expect(wordsLine(seed, "rings")).toBeNull();
    expect(wordsLine(null, "")).toBeNull();
  });
  it("explains the row from the verb typed and the pane", () => {
    const row = { id: "words:notes.search.v1", kind: "action" as const, title: "Search notes: “ring”", data: SEARCH };
    expect(wordsReasons(row, "find ring", "Notes")).toEqual([
      '"find" stands for "search", how Search notes starts, so the words after it fill Query.',
      "Notes offers it, and Notes is the pane you are in.",
      "Nothing runs until you press it.",
    ]);
    expect(wordsReasons({ data: RUN }, "run ls", null)).toEqual([
      '"run" is how Run a command in a terminal session starts, so the words after it fill Command.',
      "It sends data out of Mini, so it asks before it runs.",
    ]);
    expect(whyHere(row, { query: "search ring", groupKey: WORDS_GROUP_KEY, paneApp: "Notes" })[0]).toBe('"search" is how Search notes starts, so the words after it fill Query.');
  });
});

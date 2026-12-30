// "The bar knows the pane" (labs.bar), recent answers from the pane: what is kept, how it reads, and what is never kept.
import { describe, expect, it } from "vitest";
import { ANSWER_KEEP, ANSWER_SHOW, ANSWER_TTL_MS, againInput, answerCopy, answerItems, answerOf, answerOfItem, answersFor, keepAnswer, type BarAnswer } from "./barAnswers";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const NOTES = "dev.mini.notes";
const search = { id: "notes.search.v1", appId: NOTES, appName: "Notes", title: "Search notes", sideEffect: "none" as const, input: { type: "object", required: ["query"], properties: { query: { type: "string" }, limit: { type: "number" } } } };
const create = { id: "notes.create.v1", appId: NOTES, appName: "Notes", title: "Create a note", sideEffect: "local" as const, input: { type: "object", required: ["text"], properties: { text: { type: "string" } } } };
const login = { id: "x.login.v1", appId: "x", appName: "X", title: "Check sign-in", sideEffect: "none" as const, input: { type: "object", properties: { user: { type: "string" }, password: { type: "string" } } } };
const ctx = (now: number, id = String(now)) => ({ workspace: "w1", now, id });

describe("answerOf: what an action answered, in words", () => {
  it("reads a message, a string, a list with its titles, or plain fields", () => {
    expect(answerOf({ message: "Saved to Inbox." })).toEqual({ text: "Saved to Inbox.", lines: [] });
    expect(answerOf("341 words")).toEqual({ text: "341 words", lines: [] });
    const list = answerOf({ notes: [{ id: "a", title: "Ring buffers" }, { id: "b", text: "Queue notes\nmore" }, { id: "c", title: "Standup" }, { id: "d", title: "Pricing" }] });
    expect(list?.text).toBe("4 notes: Ring buffers, Queue notes, Standup, …");
    expect(list?.lines).toEqual(["Ring buffers", "Queue notes", "Standup", "Pricing"]);
    expect(answerOf({ notes: [{ title: "Ring buffers" }] })?.text).toBe("1 note: Ring buffers");
    expect(answerOf({ notes: [] })?.text).toBe("No notes");
    expect(answerOf({ wordCount: 341, readingTime: "2 min" })?.text).toBe("word count: 341, reading time: 2 min");
  });

  it("says nothing for an empty answer, and never keeps a secret or a card number", () => {
    expect(answerOf({})).toBeNull();
    expect(answerOf(undefined)).toBeNull();
    expect(answerOf("  ")).toBeNull();
    expect(answerOf({ message: "Card 4242 4242 4242 4242 saved" })).toBeNull();
    expect(answerOf("4242-4242-4242-4242")).toBeNull();
    // Round two hundred and fifteen: however its digits are separated, in a message, a field or a list's titles.
    for (const v of ["4242.4242.4242.4242", "4242/4242/4242/4242", "4242_4242_4242_4242", "4242 4242-4242.4242"]) {
      expect(answerOf({ message: `Card ${v} saved` }), v).toBeNull();
      expect(answerOf(v), v).toBeNull();
      expect(answerOf({ status: "ok", note: v }), v).toBeNull();
      expect(answerOf({ notes: [{ title: "Ring buffers" }, { title: `Card ${v}` }] })?.lines, v).toEqual(["Ring buffers"]);
    }
    expect(answerOf({ message: "Sailing on 10.12.2026 at 10.30" })?.text).toBe("Sailing on 10.12.2026 at 10.30");
    // A field named like a secret is left out; the rest still reads.
    expect(answerOf({ token: "abc123", user: "vinny" })?.text).toBe("user: vinny");
    expect(answerOf({ token: "abc123" })).toBeNull();
  });

  it("an id is not an answer: it is left out, and an answer of ids alone is not kept", () => {
    expect(answerOf({ id: "n_myafl3dm8eq8" })).toBeNull();
    expect(answerOf({ noteId: "n_1", folder_id: "f_2" })).toBeNull();
    expect(answerOf({ id: "n_1", paid: true, grid: "3 by 3" })?.text).toBe("paid: true, grid: 3 by 3");
    expect(keepAnswer([], create, { text: "hi" }, { id: "n_1" }, ctx(1))).toEqual([]);
  });
});

describe("againInput: asking the same question again", () => {
  it("only for a read-only action, never with a secret or a nested value", () => {
    expect(againInput(search, { query: "ring", limit: 5 })).toEqual({ query: "ring", limit: 5 });
    expect(againInput(create, { text: "hi" })).toBeNull();
    expect(againInput(login, { user: "v" })).toBeNull(); // its schema has a password field
    expect(againInput(search, { query: { deep: 1 } })).toBeNull();
  });
});

describe("keepAnswer and answersFor", () => {
  it("keeps the newest first, moves a repeat to the top, keeps ANSWER_KEEP per app and lists ANSWER_SHOW", () => {
    let list: BarAnswer[] = [];
    for (let i = 0; i < ANSWER_KEEP + 2; i++) list = keepAnswer(list, search, { query: `q${i}` }, { message: `answer ${i}` }, ctx(1000 + i));
    expect(list).toHaveLength(ANSWER_KEEP);
    expect(list[0]?.text).toBe(`answer ${ANSWER_KEEP + 1}`);
    list = keepAnswer(list, search, { query: "q3" }, { message: "answer 3" }, ctx(5000));
    expect(list[0]?.text).toBe("answer 3");
    expect(list.filter((x) => x.text === "answer 3")).toHaveLength(1);
    const shown = answersFor(list, NOTES, "w1", 5000);
    expect(shown).toHaveLength(ANSWER_SHOW);
    expect(answersFor(list, NOTES, "w2", 5000)).toEqual([]);
    expect(answersFor(list, "dev.mini.files", "w1", 5000)).toEqual([]);
  });

  it("forgets answers after ANSWER_TTL_MS and keeps nothing for an input that holds a secret", () => {
    let list = keepAnswer([], search, { query: "ring" }, { message: "Found 2" }, ctx(0));
    expect(answersFor(list, NOTES, "w1", ANSWER_TTL_MS + 1)).toEqual([]);
    list = keepAnswer(list, search, { query: "x" }, { message: "later" }, ctx(ANSWER_TTL_MS + 1));
    expect(list.map((x) => x.text)).toEqual(["later"]);
    expect(keepAnswer([], login, { password: "hunter2" }, { message: "ok" }, ctx(1))).toEqual([]);
    expect(keepAnswer([], search, { query: "x" }, {}, ctx(1))).toEqual([]);
  });

  it.each(["dev.mini.browser", "dev.mini.browser-chromium"])("does not retain or replay Browser results without trusted target privacy (%s)", appId => {
    const browser = { ...search, id: "browser.fixture.read.v1", appId, title: "Read browser fixture", appName: "Browser" };
    const ordinary = keepAnswer([], search, { query: "public control" }, { message: "Notes control" }, ctx(1));
    const old = { ...must(ordinary[0]), id: "old-browser", appId, action: browser, again: { query: "fixture" } };
    const oldItem = { ...must(answerItems(ordinary, 1)[0]), id: "answer:old-browser", data: { answer: old } };
    expect(keepAnswer([old, ...ordinary], browser, { query: "fixture" }, { message: "Browser command completed", public: true }, ctx(2))).toEqual(ordinary);
    expect(againInput(browser, { query: "fixture" })).toBeNull();
    expect(answersFor([old, ...ordinary], appId, "w1", 2)).toEqual([]);
    expect(answerItems([old, ...ordinary], 2)).toEqual(answerItems(ordinary, 2));
    expect(answerOfItem(oldItem)).toBeNull();
  });

  it("a local change's answer is kept to read, but it cannot be asked again", () => {
    const [a] = keepAnswer([], create, { text: "hi" }, { message: "Saved." }, ctx(1));
    expect(must(a, "answer").again).toBeNull();
  });
});

describe("answerItems and answerCopy", () => {
  it("rows name the answer, the action and when; the copy carries the items", () => {
    const list = keepAnswer([], search, { query: "ring" }, { notes: [{ title: "Ring buffers" }, { title: "Rings" }] }, ctx(1000, "a1"));
    const [row] = answerItems(list, 1000 + 60_000 * 3);
    expect(row).toMatchObject({ id: "answer:a1", title: "2 notes: Ring buffers, Rings", sub: "Search notes · 3m ago" });
    expect(answerCopy(must(list[0], "answer"))).toBe("2 notes: Ring buffers, Rings\n- Ring buffers\n- Rings");
  });
});

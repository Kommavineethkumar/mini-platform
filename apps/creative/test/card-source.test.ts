// Where a card came from (src/cardSource.ts): how it is read, what a team may have of it, its words, and what this device keeps.
import { describe, expect, it, vi } from "vitest";
import { cardSourceKey, HELD_MAX, heldIn, heldRoom, keepHeld, openCardSource, readCardSource, readHeld, sourceMarkdown, sourceName, sourceOn, sourceTask, sourceWords, teamSource, type CardSource } from "../src/cardSource";
import { cardLine, itemProblem, boardOf, type Card } from "../src/model";
import { outlineText, recapText } from "../src/recapOrder";

const by = { id: "me", name: "Rico" };
const page: CardSource = { app: "dev.mini.browser", title: "On budgets", ref: { kind: "page", url: "https://www.example.com/a", title: "On budgets" } };
const task: CardSource = { app: "dev.mini.teamboard", title: "Fix login", back: { view: "main", params: { task: "t1" } } };
const note: CardSource = { app: "dev.mini.notes", title: "Plan", ref: { kind: "note", id: "n1" } };
const pdf: CardSource = { app: "dev.mini.reader", ref: { kind: "document", path: "papers/a.pdf", page: 3, title: "A paper" } };

describe("reading one", () => {
  it("keeps only the known fields, and is none when it opens nothing", () => {
    expect(readCardSource({ ...page, person: "Asha", ref: { ...page.ref, secret: 1 } })).toEqual(page);
    expect(readCardSource({ app: "dev.mini.browser", title: "x" })).toBeNull();
    expect(readCardSource({ app: "https://evil", ref: page.ref })).toBeNull();
    expect(readCardSource({ app: "dev.mini.browser", ref: { kind: "page", url: "javascript:alert(1)" } })).toBeNull();
    expect(readCardSource("x")).toBeNull();
  });
  it("never makes a card one that cannot be read", () => {
    const card = { t: "card", text: "a", lane: "ideas", by, at: 1, source: { nope: true } };
    expect(itemProblem(card)).toBeNull();
    expect(sourceOn(card, false)).toBeNull();
    expect(cardLine({ id: "a", card: card as unknown as Card, votes: 0, mine: false, voters: [] })).toBe("- a");
  });
});

it("names the Board task a card was made from, and nothing for any other source", () => {
  expect(sourceTask({ source: task })).toEqual({ task: "t1", title: "Fix login" });
  const more = { ...task, back: { view: "main", params: { task: "t1", person: "Asha" } } }, elsewhere = { ...task, app: "dev.mini.schedule" };
  expect([{}, { source: page }, { source: { ...page, app: "dev.mini.teamboard" } }, { source: more }, { source: elsewhere }, { source: "x" }].map(sourceTask)).toEqual([null, null, null, null, null, null]);
});

describe("what other people may have", () => {
  it("is a page, or exactly a task of the Board", () => {
    expect(teamSource(page)).toEqual(page);
    expect(teamSource({ ...page, app: "com.acme.crm", back: { view: "main", params: { deal: 1 } } })).toEqual({ ...page });
    expect(teamSource(task)).toEqual(task);
    for (const s of [note, pdf, { ...task, app: "dev.mini.notes" }, { ...task, back: { view: "main", params: { task: "t1", more: 1 } } }, { ...task, back: { view: "other", params: { task: "t1" } } }, { ...task, back: { view: "main", params: { task: "a b" } } }]) expect(teamSource(s as CardSource)).toBeNull();
  });
  it("is what is read on a shared board too, whatever a teammate's build wrote", () => {
    expect(sourceOn({ source: pdf }, true)).toBeNull();
    expect(sourceOn({ source: pdf }, false)).toEqual(pdf);
    expect(sourceOn({ source: task }, true)).toEqual(task);
  });
});

describe("in words", () => {
  it("says the site, the page of a PDF, else the app, and all of it in its name", () => {
    expect([page, task, note, pdf].map(sourceWords)).toEqual(["example.com", "Board", "Notes", "p. 3"]);
    expect([page, task, note, pdf].map(sourceName)).toEqual([
      "Open where this came from: On budgets · example.com", "Open where this came from: Fix login, Board", "Open where this came from: Plan, Notes", "Open where this came from: A paper, p. 3, Reader",
    ]);
    expect(sourceWords({ app: "com.acme.crm", back: { view: "main", params: {} } })).toBe("Another app");
  });
  it("puts a page's address after the card's words in what is copied or saved, and no other source", () => {
    const board = boardOf([
      { id: "a", value: { t: "card", text: "Latency", lane: "ideas", by, at: 1, source: { ...page, ref: { kind: "page", url: "https://example.com/a_(b)" } } } },
      { id: "b", value: { t: "card", text: "Fix login", lane: "ideas", by, at: 2, source: task, label: "action" } },
      { id: "c", value: { t: "card", text: "Call them", lane: "decided", by, at: 3, source: page, label: "action" } },
      { id: "v", value: { t: "vote", card: "a", by, at: 4 } },
    ], "brainstorm", "me");
    const text = recapText("Offsite", "brainstorm", board, "today");
    expect(text).toContain("- Latency ([example.com](https://example.com/a_%28b%29)) (1 vote)");
    expect(text).toContain("- [ ] Fix login (Ideas)\n");
    expect(outlineText("brainstorm", board, false, "today")).toContain("- [ ] Call them ([example.com](https://www.example.com/a)) (Decided)");
    expect(sourceMarkdown({ source: pdf })).toBe("");
  });
  it("knows the same place whatever its words or the order of its keys", () => {
    expect(cardSourceKey({ app: "a.b", back: { view: "v", params: { a: 1, b: 2 } } })).toBe(cardSourceKey({ app: "a.b", title: "x", back: { view: "v", params: { b: 2, a: 1 } } }));
    expect(cardSourceKey(null)).toBe("");
  });
});

describe("kept on this device", () => {
  it("keeps the newest 500 by workspace, person and card, and drops a row that cannot be read", () => {
    const mine = heldRoom("w1", "ana"), other = heldRoom("w1", "ben");
    let book = keepHeld([], mine, new Map([["c1", note]]), 1);
    book = keepHeld(book.rows, other, new Map([["c1", pdf]]), 2);
    book = keepHeld(book.rows, mine, new Map([["c1", pdf], ["c2", note]]), 3);
    expect(heldIn(readHeld(JSON.parse(JSON.stringify(book))), mine)).toEqual(new Map([["c1", pdf], ["c2", note]]));
    expect(heldIn(book.rows, other)).toEqual(new Map([["c1", pdf]]));
    const full = keepHeld(book.rows, mine, new Map(Array.from({ length: HELD_MAX }, (_, i) => [`x${i}`, note] as const)), 4);
    expect(full.rows).toHaveLength(HELD_MAX);
    expect(heldIn(full.rows, other).size).toBe(0);
    expect(readHeld({ v: 1, rows: [{ room: mine, card: "c1", source: { app: "x" }, at: 1 }, null] })).toEqual([]);
    expect(readHeld("x")).toEqual([]);
  });
});

describe("opening it", () => {
  const host = (apps: unknown) => ({ request: vi.fn(async () => apps), openView: vi.fn() });
  it("opens the passage, or the view the app gave, and says in words when the app is not there", async () => {
    const here = host([{ id: "dev.mini.reader", enabled: true }, { id: "dev.mini.teamboard" }]);
    expect(await openCardSource(pdf, here)).toEqual({ ok: true });
    expect(here.openView).toHaveBeenLastCalledWith({ app: "dev.mini.reader", view: "main", slot: "pane", params: { path: "papers/a.pdf", page: 3 } });
    expect(await openCardSource(task, here)).toEqual({ ok: true });
    expect(here.openView).toHaveBeenLastCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
    expect(await openCardSource(note, here)).toEqual({ ok: false, message: "Notes is not installed here. Install it from the Library, then try again." });
    expect(await openCardSource(note, host([{ id: "dev.mini.notes", enabled: false }]))).toEqual({ ok: false, message: "Notes is turned off. Turn it on in the Library, then try again." });
    // The list may be refused: the shell then says whether it opened.
    const refused = { request: async () => { throw new Error("Forbidden"); }, openView: vi.fn() };
    expect(await openCardSource(note, refused)).toEqual({ ok: true });
  });
});

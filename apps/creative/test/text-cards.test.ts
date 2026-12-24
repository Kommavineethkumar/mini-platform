// The cards a text makes (src/textCards.ts), and what a send becomes for the sheet (src/arrivals.ts).
import { describe, expect, it } from "vitest";
import { sessionCardsParams } from "@mini/sdk";
import { addedNotice, fromLine, leftOutText, readCardsArrival, unseenCards } from "../src/arrivals";
import { cardsFromText, fitCard, plainWords } from "../src/textCards";

const words = (text: string, title?: string) => cardsFromText(text, title).cards.map((c) => c.text);
const intent = (name: string, data: unknown, from: string | undefined = "dev.mini.notes") => ({ intent: name, data, ...(from ? { from } : {}) });
const read = (p: unknown) => { const r = readCardsArrival(p, 1000); if (!r?.ok) throw new Error(r ? r.reason : "nothing"); return r.value; };

describe("a text as cards", () => {
  it("makes a card of each item of a list, without its marks", () => {
    expect(words("- Pick dates\n* [ ] Budget\n• [x] Share the plan\n1. Book\n2) Pack")).toEqual(["Pick dates", "Budget", "Share the plan", "Book", "Pack"]);
    expect(words("- Pick dates\n  and tell everyone\n- Budget")).toEqual(["Pick dates and tell everyone", "Budget"]);
  });
  it("makes a card of each paragraph of prose, its lines kept, and one of a short text", () => {
    expect(words("First line\nsecond line\n\nAnother thought.\n\n\n")).toEqual(["First line\nsecond line", "Another thought."]);
    expect(words("Fix login")).toEqual(["Fix login"]);
    expect(words("We meet on\n3. October in Lisbon")).toEqual(["We meet on\n3. October in Lisbon"]);
    expect(words(" \n\t\n---\n")).toEqual([]);
  });
  it("takes off the marks of Markdown and keeps every word", () => {
    expect(plainWords("**Ship** the _new_ `login`, see [the plan](https://example.com/plan) and [[Roadmap|the roadmap]]")).toBe("Ship the new login, see the plan and the roadmap");
    expect(plainWords("2 * 3 * 4 and snake_case_name and __init__, __Now__")).toBe("2 * 3 * 4 and snake_case_name and __init__, Now");
    expect(plainWords("![A chart](blob:1) \\*not bold\\* ~~old~~")).toBe("A chart *not bold* old");
    expect(words("# Offsite\n\n## Food ##\n- Lunch\n\n> Quoted words\n\n| Who | When |\n|---|---|\n| Asha | May |", "Offsite")).toEqual(["Food", "Lunch", "Quoted words", "Who · When", "Asha · May"]);
  });
  it("reads a Source line as where the words came from, not as a card", () => {
    const one = cardsFromText("> Latency is a budget.\n>\n> — Source: [On budgets](https://example.com/a?utm_source=x) · via Browser\n\nMy own thought");
    expect(one.cards.map((c) => c.text)).toEqual(["Latency is a budget.", "My own thought"]);
    // One source for the whole text.
    for (const c of one.cards) expect(c.from).toEqual({ kind: "page", url: "https://example.com/a", title: "On budgets" });
    const two = cardsFromText("One\n\nSource: https://a.example/x\n\nTwo\n\nSource: https://b.example/y\n\nThree");
    expect(two.cards.map((c) => (c.from?.kind === "page" ? c.from.url : null))).toEqual(["https://a.example/x", "https://b.example/y", null]);
    expect(cardsFromText("Source: https://a.example/x\n\nOne").cards[0]?.from).toEqual({ kind: "page", url: "https://a.example/x" });
    // One that names no page is words like any other.
    expect(words("Source: Voice")).toEqual(["Source: Voice"]);
  });
  it("stops at 40 cards of 500 characters and says how much is not there", () => {
    const many = cardsFromText(Array.from({ length: 52 }, (_, i) => `- Item ${i}`).join("\n"));
    expect([many.cards.length, many.left, many.shortened]).toEqual([40, 12, 0]);
    const long = cardsFromText(`${"word ".repeat(200)}\n\nshort`);
    expect([long.cards[0]?.text.length <= 500, long.cards[0]?.text.endsWith("…"), long.shortened, long.left]).toEqual([true, true, 1, 0]);
    expect(fitCard(`${"a".repeat(498)}😀b`)).toBe(`${"a".repeat(498)}…`);
    expect(leftOutText({ cards: many.cards, left: 12, shortened: 1 })).toBe("Only the first 40 cards are here. 12 more were left out. 1 card was too long and is cut short.");
    expect(leftOutText({ cards: many.cards, left: 0, shortened: 0 })).toBe("");
  });
});

describe("a send as the sheet has it", () => {
  it("reads the hand-off of an app that knows Creative: each card with its own way back, else that of them all", () => {
    const a = read(sessionCardsParams({ from: "board", title: "In review", kind: "review", back: { view: "main", params: { column: "c2" } }, cards: [
      { text: "Fix login", back: { view: "main", params: { task: "t1" } } }, { text: "Ship it" },
    ] }, 1000, () => 0.5));
    expect(a).toMatchObject({ from: "Board", icon: "kanban", title: "In review", kind: "review", back: { app: "dev.mini.teamboard", back: { view: "main", params: { column: "c2" } } } });
    expect(a.cards).toEqual([
      { text: "Fix login", source: { app: "dev.mini.teamboard", title: "Fix login", back: { view: "main", params: { task: "t1" } } } },
      { text: "Ship it", source: { app: "dev.mini.teamboard", title: "In review", back: { view: "main", params: { column: "c2" } } } },
    ]);
    expect(fromLine(a)).toBe("From Board: In review");
  });
  it("refuses one that is old, in words, and leaves the hand-offs of Canvas and Builder alone", () => {
    const p = sessionCardsParams({ from: "notes", title: "Plan", cards: [{ text: "a" }] }, 1000);
    expect(readCardsArrival(p, 1000 + 11 * 60_000)).toEqual({ ok: false, reason: "That was sent a while ago, so Creative did not offer it. Try again from Notes." });
    expect(readCardsArrival({ handoff: { v: 1, id: "abc12345", at: 1000, from: "canvas", title: "x" } }, 1000)).toBeNull();
    expect(readCardsArrival({ session: "s1", title: "x", kind: "meeting" }, 1000)).toBeNull();
  });
  it("makes one card of a page: its title, a little of its words, and the page as its source", () => {
    const a = read(intent("share.url", { url: "https://www.example.com/a#part", title: "On budgets", excerpt: `Latency is a **budget**. ${"More words. ".repeat(60)}` }, "dev.mini.browser"));
    expect(a.cards).toHaveLength(1);
    expect(a.cards[0]?.text).toMatch(/^On budgets\n\nLatency is a budget\. More words\./);
    expect(a.cards[0]?.text.length).toBeLessThanOrEqual(212);
    expect(a.cards[0]?.source).toEqual({ app: "dev.mini.browser", title: "On budgets", ref: { kind: "page", url: "https://www.example.com/a", title: "On budgets" } });
    expect(read(intent("share.url", { url: "https://www.example.com/a" })).cards[0]?.text).toBe("example.com");
    expect(readCardsArrival(intent("share.url", { url: "mailto:a@example.com" }), 0)).toEqual({ ok: false, reason: "Creative can only take the address of a web page. Try again from Notes." });
  });
  it("takes the way back of a text from the app the host names, and none without one", () => {
    const back = { view: "main", params: { noteId: "n1" } };
    const a = read(intent("share.text", { text: "- One\n- Two", title: "Plan", back }));
    expect(a).toMatchObject({ from: "Notes", title: "Plan", back: { app: "dev.mini.notes", back } });
    expect(a.cards[1]).toEqual({ text: "Two", source: { app: "dev.mini.notes", title: "Plan", back } });
    const own = read(intent("share.text", { text: "One", back }, ""));
    expect([own.cards, own.back, fromLine(own)]).toEqual([[{ text: "One" }], undefined, "Words you sent"]);
    expect(fromLine(read(intent("share.text", { text: "One" }, "com.acme.crm")))).toBe("From another app");
    // Articles and the Reader say beside the words which page or PDF they are from.
    expect(read(intent("share.text", { text: "One", url: "https://example.com/post", sourceTitle: "A post" }, "dev.mini.articles")).cards[0]?.source?.ref).toEqual({ kind: "page", url: "https://example.com/post", title: "A post" });
    expect(readCardsArrival(intent("share.text", { text: " \n " }), 0)).toEqual({ ok: false, reason: "There was nothing to put on a card. Try again from Notes." });
  });
});

describe("onto the board", () => {
  const page = { app: "dev.mini.browser", ref: { kind: "page", url: "https://example.com/a" } } as const;
  it("leaves out a card whose words and source are there already, and one sent twice", () => {
    const board = [{ text: "Fix  Login", source: null }, { text: "On budgets", source: page }];
    expect(unseenCards([{ text: "fix login" }, { text: "On budgets", source: page }, { text: "On budgets" }, { text: "New" }, { text: "new" }], board).map((c) => c.text)).toEqual(["On budgets", "New"]);
  });
  it("says what was added, and what already was there", () => {
    expect(addedNotice(3, 0, "Board", "Agenda")).toBe("3 cards from Board added to Agenda.");
    expect(addedNotice(1, 2, "", "Ideas")).toBe("1 card added to Ideas. 2 were already here.");
    expect(addedNotice(0, 2, "Board", "Ideas")).toBe("Those cards are already on this board.");
  });
});

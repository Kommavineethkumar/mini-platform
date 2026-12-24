// What another app sends as the sheet has it (src/arrivals.ts): a hand-off's cards, words and pages; the kit's sentIn.test.ts has the outline itself.
import { describe, expect, it } from "vitest";
import { parseIntentBack, sessionCardsParams } from "@mini/sdk";
import { readSent } from "@mini/kit";
import { addedNotice, fitCard, fromLine, readCardsArrival, sentArrival, shortenedText, unseenCards } from "../src/arrivals";

const intent = (name: string, data: unknown, from: string | undefined = "dev.mini.notes") => ({ intent: name, data, ...(from ? { from } : {}) });
const take = (p: unknown, apps?: unknown) => { const r = readSent(p, parseIntentBack); if (!r?.ok) throw new Error(r ? r.reason : "nothing"); return sentArrival(r.value, p, apps); };
const text = (words: string, title?: string) => take(intent("share.text", { text: words, title }));
const words = (t: string, title?: string) => text(t, title).cards.map((c) => c.text);
const pages = (t: string) => text(t).cards.map((c) => (c.source?.ref?.kind === "page" ? c.source.ref.url : null));

describe("a text as cards", () => {
  it("makes a card of each item of a list and each paragraph, without the marks, and says which are done", () => {
    expect(words("- Pick dates\n  and tell everyone\n* [ ] Budget\n• [x] Share the plan\n1. Book")).toEqual(["Pick dates\nand tell everyone", "Budget", "Done: Share the plan", "Book"]);
    expect(words("We talked for a long time about the offsite and what it should be for this year.\nAnd then lunch.\n\nAnother **thought**.")).toEqual(["We talked for a long time about the offsite and what it should be for this year.\nAnd then lunch.", "Another thought."]);
  });
  it("is titled by its heading, and still has a card when it says nothing but its title", () => {
    expect(text("# Standup\n- One\n- Two")).toMatchObject({ title: "Standup", cards: [{ text: "One" }, { text: "Two" }] });
    expect(text("Venue ideas:\n\n- One\n- Two")).toMatchObject({ title: "Venue ideas", cards: [{ text: "One" }, { text: "Two" }] });
    // A short first thought before more prose is a card as well: it may go to a session that has its own title.
    expect(words("Lunch was late.\n\nBook earlier.")).toEqual(["Lunch was late.", "Book earlier."]);
    expect(words("Fix login", "Fix login")).toEqual(["Fix login"]);
    expect(text("Fix login")).toMatchObject({ title: "", cards: [{ text: "Fix login" }] });
  });
  it("reads a Source line as where the words came from, not as a card", () => {
    const one = text("> Latency is a budget.\n>\n> \u2014 Source: [On budgets](https://example.com/a?utm_source=x) · via Browser\n\nMy own thought");
    expect(one.cards.map((c) => c.text)).toEqual(["Latency is a budget.", "My own thought"]);
    // One source for the whole text.
    for (const c of one.cards) expect(c.source?.ref).toEqual({ kind: "page", url: "https://example.com/a", title: "On budgets" });
    expect(pages("One\n\nSource: https://a.example/x\n\nTwo\n\nSource: https://b.example/y\n\nThree")).toEqual(["https://a.example/x", "https://b.example/y", null]);
    expect(pages("Source: <https://a.example/x>\n\nOne")).toEqual(["https://a.example/x"]);
    // The last line of a paragraph too; one that names no page is words like any other.
    expect(text("Latency is a budget.\n\u2014 Source: [On budgets](https://example.com/a)").cards).toMatchObject([{ text: "Latency is a budget.", source: { ref: { url: "https://example.com/a" } } }]);
    expect(words("Source: Voice")).toEqual(["Source: Voice"]);
  });
  it("leaves out the line the PDF Reader closes with, which says the title again", () => {
    expect(words("The bar holds the zoom.\n\n[Reading in Mini, p. 1]", "Reading in Mini, p. 1")).toEqual(["The bar holds the zoom."]);
    expect(words("The bar holds the zoom.\n[Reading in Mini, p. 1]", "Reading in Mini, p. 1")).toEqual(["The bar holds the zoom."]);
    expect(words("One\n\n[draft]", "Plan")).toEqual(["One", "[draft]"]);
  });
  it("stops at 40 cards of 500 characters and says how much is not there", () => {
    const many = text(Array.from({ length: 52 }, (_, i) => `- Item ${i}`).join("\n"));
    expect([many.cards.length, many.left, many.shortened]).toEqual([40, 12, 0]);
    const long = text(`${"word ".repeat(200)}\n\nshort`), [first] = long.cards;
    expect([(first?.text.length ?? 0) <= 500, first?.text.endsWith("…"), long.shortened, long.left]).toEqual([true, true, 1, 0]);
    expect(fitCard(`${"a".repeat(498)}😀b`)).toBe(`${"a".repeat(498)}…`);
    expect([0, 1, 2].map(shortenedText)).toEqual(["", "1 card was too long and is cut short.", "2 cards were too long and are cut short."]);
  });
});

describe("a send as the sheet has it", () => {
  it("reads the hand-off of an app that knows Creative: each card with its own way back, else that of them all", () => {
    const r = readCardsArrival(sessionCardsParams({ from: "board", title: "In review", kind: "review", back: { view: "main", params: { column: "c2" } }, cards: [
      { text: "Fix login", back: { view: "main", params: { task: "t1" } } }, { text: "Ship it" },
    ] }, 1000, () => 0.5), 1000);
    if (!r?.ok) throw new Error("refused");
    const a = r.value;
    expect(a).toMatchObject({ from: "Board", icon: "kanban", title: "In review", kind: "review", back: { app: "dev.mini.teamboard", title: "In review", back: { view: "main", params: { column: "c2" } } } });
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
    const a = take(intent("share.url", { url: "https://www.example.com/a#part", title: "On budgets", excerpt: `Latency is a **budget**. ${"More words. ".repeat(60)}` }, "dev.mini.browser"));
    expect(a.cards).toHaveLength(1);
    expect(a.cards[0]?.text).toMatch(/^On budgets\n\nLatency is a budget\. More words\./);
    expect(a.cards[0]?.text.length).toBeLessThanOrEqual(212);
    expect(a.cards[0]?.source).toEqual({ app: "dev.mini.browser", title: "On budgets", ref: { kind: "page", url: "https://www.example.com/a", title: "On budgets" } });
    expect(a.back).toEqual(a.cards[0]?.source);
    expect(take(intent("share.url", { url: "https://www.example.com/a" })).cards[0]).toEqual({ text: "example.com", source: { app: "dev.mini.notes", ref: { kind: "page", url: "https://www.example.com/a" } } });
    // Words that are nothing but an address are that page.
    expect(text("https://example.com/a")).toMatchObject({ title: "example.com", cards: [{ text: "example.com", source: { ref: { kind: "page", url: "https://example.com/a" } } }] });
  });
  it("takes the way back of a text from the app the host names, and none without one", () => {
    const back = { view: "main", params: { noteId: "n1" } };
    const a = take(intent("share.text", { text: "- One\n- Two", title: "Plan", back }));
    expect(a).toMatchObject({ from: "Notes", title: "Plan", back: { app: "dev.mini.notes", title: "Plan", back } });
    expect(a.cards[1]).toEqual({ text: "Two", source: { app: "dev.mini.notes", title: "Plan", back } });
    const own = take(intent("share.text", { text: "One", back }, ""));
    expect([own.cards, own.back, fromLine(own)]).toEqual([[{ text: "One" }], undefined, "Words you sent"]);
    // An app Mini does not know is named as the installed apps have it.
    const acme = intent("share.text", { text: "One", back: { ...back, app: "evil.app" } }, "com.acme.crm");
    expect(fromLine(take(acme))).toBe("From another app");
    expect(take(acme, [{ id: "com.acme.crm", name: "Acme CRM" }])).toMatchObject({ from: "Acme CRM", back: { app: "com.acme.crm" } });
    // Articles and the Reader say beside the words which page or PDF they are from.
    expect(take(intent("share.text", { text: "One", url: "https://example.com/post", sourceTitle: "A post" }, "dev.mini.articles")).cards[0]?.source?.ref).toEqual({ kind: "page", url: "https://example.com/post", title: "A post" });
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

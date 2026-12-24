import { describe, expect, it } from "vitest";
import {
  MAX_ROWS, MAX_TEXT, NO_CARDS, SAY, SITE_CARD_SCHEMA, answerFor, cardHost, cardOf, countsUnread, exactPath, guessKind, isPull, line, matchScore, ownCardFor, ownData,
  parseRead, parseSiteCards, percentOf, priceText, readyData, readyKindFor, similarPath, titleCount, withAwake, withCard, withReady, withoutCard, type PageRead, type SiteCard,
} from "./siteCards";

const card = (over: Partial<SiteCard> = {}): SiteCard => ({ schema: SITE_CARD_SCHEMA, id: "c1", name: "Order", match: { host: "shop.example" }, at: 1, parts: [{ id: "p1", label: "Status", as: "text", find: { path: "#status" } }], ...over });
const page = (over: Partial<PageRead> = {}): PageRead => ({ title: "", signIn: false, parts: [], ...over });
const found = (text: string, rows: string[] = []) => ({ found: true, text, rows });
const gone = { found: false, text: "", rows: [] };

describe("which site and which pages a card is for", () => {
  it("names a site by its host, without www, and only for web pages", () => {
    expect(cardHost("https://www.Example.com/a")).toBe("example.com");
    expect(cardHost("http://localhost:3000/")).toBe("localhost:3000");
    for (const u of ["mini://newtab", "file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "nope"]) expect(cardHost(u)).toBeNull();
  });
  it("turns the ids in an address into a pattern, or its last step when there is none", () => {
    expect(similarPath("https://github.com/a/b/pull/12")).toBe("/a/b/pull/*");
    expect(similarPath("https://shop.example/orders/AB12-3456")).toBe("/orders/*");
    expect(similarPath("https://shop.example/dp/shoes")).toBe("/dp/*");
    expect(similarPath("https://shop.example/dp")).toBeNull();
    expect(similarPath("https://shop.example/")).toBeNull();
  });
  it("matches whole steps only, and never another site", () => {
    const m = { host: "shop.example", path: "/orders/*" };
    expect(matchScore(m, "https://www.shop.example/orders/9?tab=1#x")).toBeGreaterThan(0);
    expect(matchScore(m, "https://shop.example/orders")).toBe(-1);
    expect(matchScore(m, "https://shop.example/orders/9/items")).toBe(-1);
    expect(matchScore(m, "https://evil-shop.example/orders/9")).toBe(-1);
    expect(matchScore(m, "https://shop.example.evil.test/orders/9")).toBe(-1);
    expect(matchScore({ host: "shop.example" }, "https://shop.example/anything")).toBe(0);
  });
  it("picks the closest card, then the newest", () => {
    const site = card({ id: "site" }), like = card({ id: "like", match: { host: "shop.example", path: "/orders/*" } }), one = card({ id: "one", match: { host: "shop.example", path: "/orders/9" } });
    expect(ownCardFor([site, like, one], "https://shop.example/orders/9")?.id).toBe("one");
    expect(ownCardFor([site, like, one], "https://shop.example/orders/8")?.id).toBe("like");
    expect(ownCardFor([site, like, one], "https://shop.example/")?.id).toBe("site");
    expect(ownCardFor([site], "https://other.example/")).toBeNull();
    expect(ownCardFor([card({ id: "old", at: 1 }), card({ id: "new", at: 5 })], "https://shop.example/")?.id).toBe("new");
  });
  it("keeps this page's own path", () => {
    expect(exactPath("https://a.example/x/y/?q=1")).toBe("/x/y");
    expect(exactPath("https://a.example/")).toBe("/");
  });
});

describe("cards as kept", () => {
  it("reads a good card back whole", () => {
    const c = card({ parts: [{ id: "p1", label: "Status", as: "text", find: { path: "#status", mark: { tag: "span", attr: "data-testid", value: "state" } } }] });
    expect(cardOf(JSON.parse(JSON.stringify(c)))).toEqual(c);
  });
  it.each([
    ["another version", { schema: "mini.siteCard/v2" }],
    ["no parts", { parts: [] }],
    ["too many parts", { parts: Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, label: "", as: "text", find: { path: "#a" } })) }],
    ["two parts with one id", { parts: [1, 2].map(() => ({ id: "p", label: "", as: "text", find: { path: "#a" } })) }],
    ["an unknown kind", { parts: [{ id: "p", label: "", as: "html", find: { path: "#a" } }] }],
    ["a mark that is not one of ours", { parts: [{ id: "p", label: "", as: "text", find: { path: "#a", mark: { tag: "a", attr: "onclick", value: "x" } } }] }],
    ["a mark whose tag is not a tag", { parts: [{ id: "p", label: "", as: "text", find: { path: "#a", mark: { tag: "a],b[x", attr: "itemprop", value: "x" } } }] }],
    ["a host that is an address", { match: { host: "https://shop.example/x" } }],
    ["no name", { name: "  " }],
  ])("refuses a card with %s", (_, over) => { expect(cardOf({ ...card(), ...over })).toBeNull(); });
  it("drops only the damaged cards, and one of two with the same id", () => {
    expect(parseSiteCards({ cards: [card(), { junk: 1 }, card({ name: "Twin" })], off: ["price", "nope"] })).toEqual({ v: 1, cards: [card()], off: ["price"] });
    for (const raw of [null, undefined, "x", 3, []]) expect(parseSiteCards(raw).cards).toEqual([]);
  });
  it("keeps, changes and removes a card, and turns ready-made ones off and on", () => {
    let s = withCard(withCard(NO_CARDS, card()), card({ id: "c2" }));
    s = withCard(s, card({ name: "Renamed" }));
    expect(s.cards.map((c) => [c.id, c.name])).toEqual([["c1", "Renamed"], ["c2", "Order"]]);
    expect(withoutCard(s, "c1").cards.map((c) => c.id)).toEqual(["c2"]);
    expect(withReady(withReady(s, "price", false), "video", false).off).toEqual(["video", "price"]);
    expect(withReady(withReady(s, "price", false), "price", true).off).toEqual([]);
  });
});

describe("what a page answers is checked", () => {
  it("cuts text and rows, and drops control and direction marks", () => {
    expect(line("a\u202eb\n\n c\u0000d", 40)).toBe("a b c d");
    const r = parseRead({ title: "t", parts: [{ found: true, text: "x".repeat(900), rows: Array.from({ length: 20 }, () => "row") }] }, 1);
    expect([...(r?.parts[0]?.text ?? "")]).toHaveLength(MAX_TEXT);
    expect(r?.parts[0]?.rows).toHaveLength(MAX_ROWS);
  });
  it("answers for exactly the parts asked for, whatever the page sent", () => {
    expect(parseRead({ parts: "x" }, 2)?.parts).toEqual([gone, gone]);
    expect(parseRead({ parts: [{ found: 1, text: "x" }, { found: true, text: { a: 1 } }, found("extra")] }, 2)?.parts).toEqual([gone, found("")]);
    expect(parseRead(null, 1)).toBeNull();
    expect(parseRead("text", 1)).toBeNull();
  });
  it("refuses numbers and words out of range", () => {
    const r = parseRead({ video: { at: 1e12, of: Number.NaN }, product: { price: "soon" }, article: { read: 9, words: -4 }, pull: { state: "hacked", approved: 1e9, checks: {} } }, 0);
    expect(r?.video).toBeUndefined();
    expect(r?.product).toBeUndefined();
    expect(r?.article).toMatchObject({ read: 1, words: 0 });
    expect(r?.pull).toEqual({ state: "", approved: 99, changes: 0, waiting: 0, checks: "" });
  });
});

describe("ready-made cards", () => {
  it("reads the unread count from a mail or chat site's title", () => {
    expect(titleCount("Inbox (1,204) - me")).toBe("1204");
    expect(titleCount("(99+) Chats")).toBe("99+");
    expect(titleCount("Inbox (new) - me")).toBeNull();
    expect(countsUnread("https://mail.zoho.in/zm/")).toBe(true);
    expect(countsUnread("https://mail.google.com/mail/u/0/")).toBe(true);
    expect(countsUnread("https://mail.zoho.evil.test/")).toBe(false);
    expect(readyData("unread", page({ title: "Inbox (3)" }))).toEqual({ kind: "metric", value: "3", unit: "unread" });
  });
  it("knows a pull request page, and says its state, reviews and checks", () => {
    expect(isPull("https://github.com/a/b/pull/12/files")).toBe(true);
    expect(isPull("https://github.com/a/b/pulls")).toBe(false);
    const pull = { state: "open" as const, approved: 1, changes: 0, waiting: 2, checks: "failed" as const };
    expect(readyData("pull", page({ pull }))).toMatchObject({ kind: "list", items: [{ title: "Open" }, { title: "1 approval" }, { title: "Waiting for 2 reviewers" }, { title: "A check failed", tint: "danger" }] });
    expect(readyData("pull", page({ pull: { ...pull, state: "merged" } }))).toMatchObject({ items: [{ title: "Merged" }] });
  });
  it("says how much of a video and an article is left", () => {
    expect(readyData("video", page({ video: { title: "", at: 600, of: 1200, paused: true } }))).toEqual({ kind: "progress", progress: { value: 50, max: 100, label: "10 min left, paused" } });
    expect(readyData("article", page({ article: { title: "", site: "", read: 0.5, words: 2300 } }))).toMatchObject({ progress: { value: 50, label: "5 min left to read" } });
  });
  it("writes a price the way its currency is written, and leaves the page's own words alone", () => {
    expect(priceText("1299.00", "INR")).toBe("₹1,299");
    expect(priceText("12.5", "USD")).toBe("$12.50");
    expect(priceText("1200", "SEK")).toBe("1,200 SEK");
    expect(priceText("From 12", "USD")).toBe("From 12");
  });
  it("gives a page the first kind that fits and is not turned off", () => {
    const read = page({ product: { name: "", price: "5", currency: "", stock: "" }, video: { title: "", at: 1, of: 90, paused: false } });
    expect(readyKindFor("https://shop.example/x", read, [])).toBe("video");
    expect(readyKindFor("https://shop.example/x", read, ["video"])).toBe("price");
    expect(readyKindFor("https://shop.example/x", page(), [])).toBeNull();
  });
});

describe("the person's own card", () => {
  it("guesses what a picked part is", () => {
    expect(guessKind("₹1,299", 0)).toBe("number");
    expect(guessKind("62%", 0)).toBe("percent");
    expect(guessKind("Out for delivery", 0)).toBe("text");
    expect(guessKind("a b", 3)).toBe("list");
    expect(percentOf("140%")).toBeNull();
  });
  it("draws one part large and several as lines with their names", () => {
    const one = card({ parts: [{ id: "p", label: "Price", as: "number", find: { path: "#p" } }] });
    expect(ownData(one, page({ parts: [found("₹1,299")] })).data).toEqual({ kind: "metric", value: "₹1,299", caption: "Price" });
    const two = card({ parts: [{ id: "a", label: "Status", as: "text", find: { path: "#a" } }, { id: "b", label: "Due", as: "text", find: { path: "#b" } }] });
    expect(ownData(two, page({ parts: [found("On the way"), gone] }))).toEqual({
      data: { kind: "list", items: [{ title: "On the way", subtitle: "Status" }, { title: "Due is no longer on this page", icon: "warn", tint: "warn" }] }, lost: ["Due"],
    });
  });
  it("wins over a ready-made card, and says in plain words why it has nothing to show", () => {
    const own = card(), url = "https://shop.example/", read = page({ title: "(3)", parts: [found("Paid")] });
    expect(answerFor(url, NO_CARDS, read, own, 9)).toMatchObject({ state: "live", name: "Order", at: 9 });
    expect(answerFor(url, NO_CARDS, page({ parts: [gone] }), own, 9)).toEqual({ state: "say", name: "Order", note: SAY.changed });
    expect(answerFor(url, NO_CARDS, page({ parts: [gone], signIn: true }), own, 9)).toEqual({ state: "say", name: "Order", note: SAY.signIn });
    expect(answerFor(url, NO_CARDS, page({ parts: [found("")] }), own, 9)).toEqual({ state: "say", name: "Order", note: SAY.empty });
    expect(answerFor(url, NO_CARDS, page(), null, 9)).toBeNull();
  });
});

describe("sites cards may open in the background", () => {
  it("are read strictly, and come only from the kept list", () => {
    expect(parseSiteCards({ cards: [], off: [], awake: ["shop.example", "shop.example", "HTTP://x", "*", 3, "a.example/x"] }).awake).toEqual(["shop.example"]);
    expect(parseSiteCards({ cards: [{ ...card(), awake: true }], off: [] })).toEqual({ v: 1, cards: [card()], off: [] });
    expect(withAwake(withAwake(NO_CARDS, "a.example", true), "b.example", true).awake).toEqual(["b.example", "a.example"]);
    expect(withAwake({ ...NO_CARDS, awake: ["a.example"] }, "a.example", false)).toEqual(NO_CARDS);
  });
});

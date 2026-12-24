import { describe, expect, it } from "vitest";
import { htmlOf } from "../../test-support/shopPages";
import { readHtml } from "./page";
import { ANY_CHANGE, SAYS_START, actIn, betterAsks, goneAsk, hintFor, saysAsk, starters, waitingWords, type PageNow } from "./ask";
import { amountIn, choiceOf } from "./priceChoice";
import { choiceState } from "./shop";
import { ruleOf } from "./rule";

const page = (...lines: string[]): PageNow => ({ title: "Tickets", lines: ["The concert hall and its rooms", ...lines], extra: ["Home", "Contact"] });

describe("what the form says back while a person types", () => {
  it("knows that nothing typed means anything new", () => {
    expect(hintFor("", null)).toMatchObject({ kind: "new", better: [] });
    expect(hintFor("tell me when this page changes", page()).text).toContain("can read this page");
  });
  it("says whether the words are on the page now, with the page's line", () => {
    expect(hintFor("when it says “Book now”", page("Sold out"))).toMatchObject({ kind: "away" });
    expect(hintFor("when “Sold out” is gone", page("Friday: Sold out"))).toMatchObject({ kind: "there", quote: "Friday: Sold out" });
  });
  it("says that it is so already and turns the question round in one press", () => {
    expect(hintFor("when it says “Sold out”", page("Sold out"))).toMatchObject({ kind: "already", quote: "Sold out", better: [goneAsk("Sold out"), ANY_CHANGE] });
    expect(hintFor("when “Sold out” is gone", page("Book now"))).toMatchObject({ kind: "already", better: [saysAsk("Sold out"), ANY_CHANGE] });
  });
  it("makes no claim about a page it has not read", () => {
    expect(hintFor("when it says “Sold out”", null)).toMatchObject({ kind: "away", better: [] });
    expect(hintFor("when it says “Sold out”", null).text).not.toMatch(/now|already/);
  });
  it("waits for the words between empty quotes", () => {
    for (const ask of [SAYS_START, 'when it says ""', "“ ” is gone"]) expect(hintFor(ask, page()).kind, ask).toBe("unfinished");
  });
});

describe("a sentence Mini can't act on", () => {
  it("says that it only looks, and offers what is left of the sentence", () => {
    const h = hintFor("buy it when it says “In stock”", page("Out of stock"));
    expect(h).toMatchObject({ kind: "cannot" });
    expect(h.better).toEqual(["When it says “In stock”", goneAsk("Out of stock"), saysAsk("Add to cart")]);
    expect(actIn("Email Sam if the price drops")).toEqual({ rest: "When the price drops" });
    expect(actIn("Book me a table")).toEqual({ rest: null });
  });
  it("does not take words to look for as an order", () => {
    for (const ask of ["“Buy now” appears", "when it says “Book now”", "when bookings open", "orders open again", "the call for papers"]) expect(actIn(ask), ask).toBeNull();
  });
  it("offers words that are on the page, then the words such pages use, then any change", () => {
    expect(betterAsks("when tickets go on sale", page("Sold out"))).toEqual([goneAsk("Sold out"), saysAsk("Buy tickets"), ANY_CHANGE]);
    expect(betterAsks("good news about it please", page())).toEqual([ANY_CHANGE]);
    expect(betterAsks("tickets", page())[0]).toBe(saysAsk("tickets"));
  });
  it("only ever offers sentences that need no AI service", () => {
    for (const ask of ["tickets", "when tickets go on sale", "buy it when it’s in stock", "job", "a slot for my passport"]) {
      for (const s of betterAsks(ask, page("Fully booked", "Coming soon"))) expect(ruleOf(s).kind, `${ask} → ${s}`).not.toBe("meaning");
    }
  });
});

describe("what the page suggests by itself", () => {
  it("takes labels, not sentences, and at most two", () => {
    expect(waitingWords(page("Sold out", "Coming soon", "Fully booked"))).toEqual(["Sold out", "Coming soon"]);
    expect(waitingWords(page("Our newsletter is not available in every country, and we are sorry about that."))).toEqual([]);
    expect(waitingWords(page("Currently unavailable"))).toEqual(["Currently unavailable"]);
    expect(starters(null)).toEqual([ANY_CHANGE]);
  });
});

describe("a page that sells one thing", () => {
  const shop = (body: string): PageNow => { const url = "https://shop.example/in/kettle"; return readHtml(htmlOf({ name: "", url, title: "Copper Kettle | Shop", body: `<h1>Copper Kettle</h1>${body}`, price: "", stock: "in" }), url); };
  const sold = shop("<p>₹1,299</p><button>Add to cart</button>"), out = shop("<p>₹1,299</p><p>Sold out</p>");
  it("starts from a target below its price, or from its return", () => {
    expect(starters(sold)).toEqual([ANY_CHANGE, "When it costs ₹1,150 or less", "When the price drops"]);
    expect(starters(out)).toEqual([ANY_CHANGE, "When it’s back in stock"]);
    expect(starters(shop("<p>The council spent ₹1,299 on it.</p>"))).toEqual([ANY_CHANGE]);
  });
  it.each<[string, PageNow, string, string, string]>([
    ["when it costs ₹1,000 or less", sold, "there", "It costs ₹1,299 now. Mini tells you when it’s ₹1,000 or less.", "a target"],
    ["when it costs ₹1,500 or less", sold, "already", "It costs ₹1,299 now, so there is nothing to wait for.", "met"],
    ["when the price drops", sold, "there", "It costs ₹1,299 now. Mini tells you when it’s less.", "any drop"],
    ["when the price drops by 10%", sold, "there", "It costs ₹1,299 now. Mini tells you when it’s 10% less.", "a share"],
    ["when it’s back in stock", out, "there", "It can’t be bought now. Mini tells you when it can.", "out"],
    ["when it’s back in stock", sold, "already", "It can be bought now, so there is nothing to wait for.", "in"],
    ["when it costs $20 or less", sold, "cannot", "This page shows its price in other money: ₹1,299.", "other money"],
    ["when the price drops", shop("<p>A fine kettle.</p>"), "away", "Mini doesn’t see one clear price on the page. It looks again at each check, and says so if it can’t tell.", "none"],
  ])("%s: %#", (ask, page, kind, text) => { expect(hintFor(ask, page)).toMatchObject({ kind, text }); });
  it("says what it waits for before the page is read", () => { expect(hintFor("when it costs ₹1,000 or less", null).text).toBe("Mini tells you when it costs ₹1,000 or less."); });
});

describe("a page with several prices", () => {
  const url = "https://shop.example/in/kettle", page = (body: string): PageNow => readHtml(htmlOf({ name: "", url, title: "Copper Kettle | Shop", body: `<h1>Copper Kettle</h1>${body}<button>Add to cart</button>`, price: "", stock: "in" }), url);
  const two = page("<p>With lid ₹1,299</p><p>Without lid ₹999</p>");
  it("asks which one is meant, and goes by the answer", () => {
    const asked = hintFor("When the price drops", two), mine = asked.choices?.[1];
    expect(asked).toMatchObject({ kind: "choose", text: "There is more than one price here. Choose yours:", better: [] });
    expect(asked.choices?.map((c) => [c.n, choiceOf(c)])).toEqual([[1299, "With lid"], [999, "Without lid"]]);
    expect(mine && hintFor("When the price drops", two, undefined, choiceState(mine)).text).toBe("It costs ₹999 now. Mini tells you when it’s less.");
  });
  it("offers the size that is sold out, when the thing itself is not", () => {
    expect(hintFor("When it’s back in stock", page("<p>₹1,299</p><ul><li>S</li><li>M - Sold out</li></ul>")).better).toEqual(["When size M is back in stock", "When it costs ₹1,150 or less", "When the price drops"]);
  });
  it("has the amount of a target ready to be typed over", () => {
    const ask = "When it costs ₹1,150 or less";
    expect(ask.slice(...(amountIn(ask) ?? []))).toBe("1,150");
    expect(amountIn("When the price drops")).toBeNull();
  });
});

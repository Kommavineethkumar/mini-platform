import { describe, expect, it } from "vitest";
import { ANY_CHANGE, SAYS_START, actIn, betterAsks, goneAsk, hintFor, saysAsk, starters, waitingWords, type PageNow } from "./ask";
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

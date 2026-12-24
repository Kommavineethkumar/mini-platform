import { describe, expect, it } from "vitest";
import { htmlOf } from "../../test-support/shopPages";
import type { ShownWatch } from "../worker";
import { hintFor, starters, type PageNow } from "./ask";
import { checkWords, lineOf, wants } from "./list";
import { readHtml } from "./page";
import { amountIn, choiceOf } from "./priceAsk";
import { chartOf, historyWords, stepWords } from "./priceChart";
import { choiceState } from "./shop";
import { DAY, type PricePoint } from "./types";

const URL_ = "https://shop.example/in/kettle", buy = "<button>Add to cart</button>";
const page = (body: string): PageNow => readHtml(htmlOf({ name: "", url: URL_, title: "Copper Kettle | Shop", body: `<h1>Copper Kettle</h1>${body}`, price: "", stock: "in" }), URL_);
const inStock = page(`<p>₹1,299</p>${buy}`), out = page("<p>₹1,299</p><p>Sold out</p>"), sizes = page(`<p>₹1,299</p><ul><li>S</li><li>M - Sold out</li></ul>${buy}`), two = page(`<p>With lid ₹1,299</p><p>Without lid ₹999</p>${buy}`);
const says = (ask: string, p: PageNow | null) => { const h = hintFor(ask, p); return [h.kind, h.text, ...h.better]; };

describe("what the form says of a price", () => {
  it("suggests what fits the page", () => {
    expect(starters(inStock)).toEqual(["When anything changes", "When the price drops", "When it costs ₹1,150 or less"]);
    expect(starters(out)).toEqual(["When anything changes", "When it’s back in stock", "When the price drops"]);
    expect(starters(page("<p>The hall cost ₹1,299 to mend.</p>"))).toEqual(["When anything changes"]);
  });
  it("answers with the price of this moment", () => {
    expect(says("When it costs ₹1,000 or less", inStock)).toEqual(["away", "It costs ₹1,299 now. Mini tells you when it costs ₹1,000 or less."]);
    expect(says("When it costs ₹1,500 or less", inStock)).toEqual(["already", "It costs ₹1,299 already, so there is nothing to wait for.", "When it costs ₹1,150 or less", "When the price drops"]);
    expect(says("When the price drops", out)).toEqual(["away", "It costs ₹1,299 now and is sold out. Mini tells you when it gets cheaper.", "When it’s back in stock"]);
    expect(says("When it costs $20 or less", inStock)).toEqual(["cannot", "This shop’s price is ₹1,299. Write your amount in the same currency.", "When it costs ₹1,150 or less"]);
    expect(says("When the price drops", page("<p>A story about a kettle.</p>"))).toEqual(["cannot", "Mini finds no price on this page.", "When it says “Add to cart”", "When anything changes"]);
    expect(says("When the price drops by 10%", null)).toEqual(["away", "Mini tells you when it is 10% cheaper."]);
  });
  it("answers whether it can be bought, by size too", () => {
    expect(says("When it’s back in stock", out)).toEqual(["there", "It’s sold out now. Mini tells you when it can be bought."]);
    expect(says("When it’s back in stock", sizes)).toEqual(["already", "It can be bought now, so there is nothing to wait for.", "When size M is back in stock", "When the price drops"]);
    expect(says("When size M is back in stock", sizes)).toEqual(["there", "Size M is sold out now. Mini tells you when it can be bought in size M."]);
    expect(says("When size XL is back in stock", sizes)).toEqual(["cannot", "Mini doesn’t find size XL on this page. It sees M.", "When it’s back in stock"]);
  });
  it("asks which price is meant, and goes by the answer", () => {
    const asked = hintFor("When the price drops", two);
    expect(asked).toMatchObject({ kind: "choose", text: "There is more than one price here. Choose yours:" });
    expect(asked.choices?.map((c) => [c.n, choiceOf(c)])).toEqual([[1299, "With lid"], [999, "Without lid"]]);
    const mine = asked.choices?.[1];
    expect(mine && hintFor("When the price drops", two, undefined, choiceState(mine)).text).toBe("It costs ₹999 now. Mini tells you when it gets cheaper.");
  });
  it("has the amount ready to be typed over", () => {
    const at = amountIn("When it costs ₹1,150 or less");
    expect(at && "When it costs ₹1,150 or less".slice(...at)).toBe("1,150");
    expect(amountIn("When the price drops")).toBeNull();
  });
});

describe("what the list says of a price", () => {
  const now = new Date(2026, 11, 24, 12).getTime(), HOUR = 3_600_000;
  const w = (over: object) => ({ id: "w", url: URL_, title: "Kettle", ask: "", rule: { kind: "price", below: 1000, u: "INR" }, every: 60, once: true, tell: "notice", allowModel: false, owner: { kind: "person" }, status: "on", createdAt: 0, updatedAt: 0, until: now + 80 * DAY, nextAt: now, lastAt: now - HOUR, lastOkAt: now - HOUR, fails: 0, matches: 0, ...over }) as unknown as ShownWatch;
  it("says the price now, and the news in Mini's words", () => {
    const seen = { n: 1299, u: "INR" };
    expect(wants(w({}))).toBe("₹1,000 or less");
    expect(wants(w({ rule: { kind: "stock", size: "M" } }))).toBe("Back in stock in size M");
    expect(lineOf(w({ shop: { seen } }), now).text).toBe("₹1,299 now · checked 1 hour ago");
    expect(lineOf(w({ shop: { seen, stock: "out" } }), now).text).toBe("₹1,299 now, sold out · checked 1 hour ago");
    const lastMatch = { at: now - HOUR, quote: "₹949", price: { n: 949, u: "INR", was: 1299 } };
    expect(lineOf(w({ status: "done", lastMatch }), now)).toEqual({ tone: "news", text: "Down to ₹949 1 hour ago" });
    expect(lineOf(w({ lastMatch, shop: { seen } }), now).text).toBe("Down to ₹949 1 hour ago · ₹1,299 now");
    expect(lineOf(w({ status: "done", rule: { kind: "stock" }, lastMatch: { at: now - HOUR } }), now).text).toBe("Back in stock 1 hour ago");
    expect([checkWords({ at: 1, ms: 1, result: "no", price: seen }, String), checkWords({ at: 1, ms: 1, result: "no", out: true }, String)]).toEqual(["₹1,299", "Sold out"]);
  });
});

describe("the small chart", () => {
  const now = new Date(2026, 11, 24, 12).getTime(), p = (days: number, n?: number, over: object = {}): PricePoint => ({ at: now - days * DAY, ...(n ? { n, u: "INR" } : {}), ...over });
  const points = [p(20, 1300), p(10, 1000), p(5, undefined, { out: true }), p(4, 1200)];
  it("is made of steps, with a stretch that was sold out", () => {
    const c = chartOf(points, now, now, 900);
    expect(c?.steps.map((s) => [Math.round(s.x1), Math.round(s.x2), Math.round(s.y), s.n, !!s.out])).toEqual([[0, 50, 14, 1300, false], [50, 75, 68, 1000, false], [75, 80, 68, 1000, true], [80, 100, 32, 1200, false]]);
    expect(c?.target).toBe(86);
    expect(c && stepWords(c.steps[2] as never, points, now)).toBe("₹1,000 from December 19 to December 20, sold out");
  });
  it("is a sentence while nothing moved, and starts again in other money", () => {
    expect(chartOf([p(20, 1300)], now, now)).toBeNull();
    expect(historyWords([p(20, 1300)], now)).toMatchObject({ now: "₹1,300", about: "The same since December 4" });
    expect(historyWords(points, now).about).toBe("Lowest ₹1,000, December 14");
    expect(historyWords(points.slice(0, 2), now).about).toBe("The lowest since December 4");
    expect(chartOf([p(9, 15, { u: "USD" }), p(5, 1300)], now, now)).toBeNull();
    expect(chartOf([], now, now)).toBeNull();
    // A target far below would press the line flat.
    expect(chartOf(points, now, now, 10)?.target).toBeUndefined();
  });
});

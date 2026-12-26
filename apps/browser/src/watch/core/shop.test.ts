import { describe, expect, it } from "vitest";
import { htmlOf, type Sample } from "../../test-support/shopPages";
import { noticeText } from "../tell";
import { readHtml } from "./page";
import { readRule, ruleOf, ruleWords } from "./rule";
import { addPoint, judgeShop, priceWords, readChoice, readShopText, sells, shopNow, shopRuleName, spanOf, targetAsk, targetFor, typedNumber, type ShopRule } from "./shop";
import type { PricePoint, Rule, ShopState } from "./types";

const URL_ = "https://shop.example/in/kettle";
const kettle = (body: string, over: Partial<Sample> = {}) => readHtml(htmlOf({ name: "", url: URL_, title: "Copper Kettle | Shop", body: `<h1>Copper Kettle</h1>${body}`, price: "", stock: "in", ...over }), over.url ?? URL_);
const now = (body: string, rule: Rule, held?: ShopState) => shopNow(kettle(body), rule as ShopRule, held);
const DROPS: ShopRule = { kind: "price" }, STOCK: ShopRule = { kind: "stock" };

describe("the words", () => {
  it.each([
    ["when it costs ₹1,000 or less", { kind: "price", below: 1000, u: "INR" }],
    ["Tell me when the price is under ₹1,00,000", { kind: "price", below: 100000, u: "INR" }],
    ["when it’s price drops", { kind: "meaning" }],
    ["when the price goes below Rs. 999", { kind: "price", below: 999, u: "INR" }],
    ["when the price drops to 499", { kind: "price", below: 499 }],
    ["when it costs less than $24.99", { kind: "price", below: 24.99, u: "$" }],
    ["when it is under 1.299,50 €", { kind: "price", below: 1299.5, u: "EUR" }],
    ["when the price is less than 1.5 lakh rupees", { kind: "price", below: 150000, u: "INR" }],
    ["when the price is under ₹85 L", { kind: "price", below: 8500000, u: "INR" }],
    ["when the price goes under Rs. 1.2cr", { kind: "price", below: 12000000, u: "INR" }],
    ["when the price is under 2 cr", { kind: "price", below: 20000000 }],
    ["when the price is below 1 crore 20 lakh", { kind: "price", below: 12000000 }],
    ["when the price is below 1 lakh 20 thousand rupees", { kind: "price", below: 120000, u: "INR" }],
    ["price 1 lakh 20 hazaar se kam ho to batana", { kind: "price", below: 120000 }],
    ["कीमत 1 करोड़ 20 लाख से कम हो तो बताना", { kind: "price", below: 12000000 }],
    ["price 85L se kam ho to batana", { kind: "price", below: 8500000 }],
    ["when the price is below 20 lakh 1 crore", { kind: "meaning" }],
    ["when it costs under 20k INR", { kind: "price", below: 20000, u: "INR" }],
    ["when the price reaches £80", { kind: "price", below: 80, u: "GBP" }],
    ["when it's cheaper than 300 kr", { kind: "price", below: 300, u: "kr" }],
    ["when the price drops", { kind: "price" }],
    ["when it gets cheaper", { kind: "price" }],
    ["when it drops in price", { kind: "price" }],
    ["when the price drops by at least 10%", { kind: "price", by: 10 }],
    ["when it is 20% cheaper", { kind: "price", by: 20 }],
    ["when the price changes", { kind: "price", any: true }],
    ["when it’s back in stock", { kind: "stock" }],
    ["back in stock", { kind: "stock" }],
    ["when this item is in stock again", { kind: "stock" }],
    ["when it's restocked", { kind: "stock" }],
    ["when I can buy it again", { kind: "stock" }],
    ["when size M is back in stock", { kind: "stock", size: "M" }],
    ["when it is back in stock in size EU 42", { kind: "stock", size: "EU 42" }],
    ["when “XL” is back in stock", { kind: "stock", size: "XL" }],
    // Not of one thing's price, or more than a pattern can tell: a reader's.
    ["when there are flights under ₹5,000", { kind: "meaning" }],
    ["when it drops below 20", { kind: "meaning" }],
    ["when the price goes above ₹500", { kind: "meaning" }],
    ["when the blue one is back in stock", { kind: "meaning" }],
    ["when it is out of stock", { kind: "meaning" }],
    ["when it says “In stock”", { kind: "says", words: "In stock" }],
  ])("reads %j", (ask, rule) => { expect(ruleOf(ask)).toEqual(rule as never); });
  it("reads its own sentences and keeps what it reads", () => {
    for (const m of [{ n: 899, u: "INR" }, { n: 125000, u: "INR" }, { n: 24.5, u: "USD" }, { n: 1299, u: "EUR" }, { n: 300, u: "SEK" }]) expect(ruleOf(targetAsk(m)), targetAsk(m)).toMatchObject({ kind: "price", below: m.n });
    for (const r of [{ kind: "price", below: 5, u: "$" }, { kind: "price", by: 10 }, { kind: "price", any: true }, { kind: "price" }, { kind: "stock" }, { kind: "stock", size: "M" }] as Rule[]) expect(readRule(JSON.parse(JSON.stringify(r)))).toEqual(r);
    expect(ruleWords(ruleOf("when it costs ₹100000 or less"))).toBe("Tells you when it costs ₹1,00,000 or less.");
    expect(ruleWords(ruleOf("when size M is back in stock"))).toBe("Tells you when it can be bought in size M.");
    expect(shopRuleName({ kind: "price", by: 10 })).toBe("The price drops 10%");
  });
  it("reads amounts as people type them", () => {
    for (const [s, n] of [["1,299", 1299], ["1.299", 1299], ["1,00,000", 100000], ["1.299,50", 1299.5], ["24.9", 24.9], ["24,99", 24.99], ["1,299.00", 1299]] as const) expect(typedNumber(s), s).toBe(n);
    for (const s of ["0", ".", ","]) expect(typedNumber(s), s).toBeNull();
  });
  it("starts from a round amount about a tenth lower", () => {
    expect([1299, 999, 124990, 24.99, 8, 2, 1].map(targetFor)).toEqual([1150, 850, 110000, 22, 7, 1.5, null]);
  });
});

describe("what the page says now", () => {
  it("gives the price and the stock, and says what is missing", () => {
    expect(now("<p>₹1,299</p><button>Add to cart</button>", DROPS)).toMatchObject({ price: { n: 1299, u: "INR" }, stock: "in", out: false });
    expect(now("<p>₹84.5 L</p><button>Contact seller</button>", { kind: "price", below: 8500000, u: "INR" })).toMatchObject({ price: { n: 8450000, u: "INR" } });
    expect(now("<p>A fine kettle.</p>", DROPS)).toMatchObject({ problem: "no_price" });
    expect(now("<p>₹1,299</p>", STOCK)).toMatchObject({ problem: "no_stock" });
    expect(now("<p>With lid ₹1,299</p><p>Without lid ₹999</p>", DROPS)).toMatchObject({ problem: "no_price" });
    // Sold out without a price is not a page Mini can't read.
    expect(now("<p>Sold out</p>", DROPS)).toMatchObject({ out: true });
    expect(now("<p>Sold out</p>", DROPS).problem).toBeUndefined();
  });
  it("does not compare one country's money, or a month, with another", () => {
    const held: ShopState = { from: { n: 1299, u: "INR" }, seen: { n: 1299, u: "INR" } };
    expect(now("<p>€14.99</p>", DROPS, held)).toMatchObject({ problem: "other_money" });
    expect(now("<p>€14.99</p>", { kind: "price", below: 1000, u: "INR" })).toMatchObject({ problem: "other_money" });
    expect(now("<p>₹99 / month</p>", DROPS, held)).toMatchObject({ problem: "no_price" });
    expect(shopNow(kettle("<p>$14.99</p>", { url: "https://shop.example/us/kettle" }), { kind: "price", below: 20, u: "$" }).problem).toBeUndefined();
  });
  it("goes by the size that was named", () => {
    const sizes = "<p>₹1,299</p><ul><li>S</li><li>M - Sold out</li><li>L - Only 2 left</li></ul><button>Add to cart</button>";
    expect(now(sizes, { kind: "stock", size: "M" })).toMatchObject({ stock: "out", out: true });
    expect(now(sizes, { kind: "stock", size: "l" })).toMatchObject({ stock: "low", out: false });
    expect(now(sizes, { kind: "stock", size: "XXL" })).toMatchObject({ problem: "no_stock" });
  });
  it("follows the number the person pointed at", () => {
    const two = kettle("<p>With lid ₹1,299</p><p>Without lid ₹999</p>"), mine = readShopText(two).choices.find((c) => c.n === 999)?.pick;
    const held = readChoice({ pick: JSON.parse(JSON.stringify(mine)) }) ?? {};
    expect(shopNow(two, DROPS, held)).toMatchObject({ price: { n: 999 } });
    expect(now("<p>With lid ₹1,199</p><p>Without lid ₹899</p>", DROPS, held)).toMatchObject({ price: { n: 899 } });
  });
  it("knows a shop from a page that happens to hold an amount", () => {
    expect(sells(readShopText(kettle("<p>₹1,299</p><button>Add to cart</button>")))).toBe(true);
    expect(sells(readShopText(kettle("<p>The council spent ₹1,299 on it.</p>")))).toBe(false);
  });
});

describe("whether it is so", () => {
  const at = (n: number, out = false) => ({ price: { n, u: "INR" }, stock: out ? "out" as const : "in" as const, out });
  const held: ShopState = { from: { n: 1000, u: "INR" }, seen: { n: 1000, u: "INR" } };
  it("counts a drop from the first price, and leaves cents alone", () => {
    expect([1000, 1200, 995, 989].map((n) => judgeShop(DROPS, at(n), held).met)).toEqual([false, false, false, true]);
    expect([950, 900].map((n) => judgeShop({ kind: "price", by: 10 }, at(n), held).met)).toEqual([false, true]);
    expect([1000, 1001].map((n) => judgeShop({ kind: "price", any: true }, at(n), held).met)).toEqual([false, true]);
  });
  it("never tells of a price nobody can pay, and looks twice at one that halved", () => {
    expect(judgeShop({ kind: "price", below: 1000 }, at(900, true), held).met).toBe(false);
    expect(judgeShop({ kind: "price", below: 1000 }, at(900), held)).toMatchObject({ met: true, price: { n: 900, was: 1000 } });
    expect(judgeShop({ kind: "price", below: 1000 }, at(130), held)).toMatchObject({ doubt: true });
  });
  it("says it in a line", () => {
    const say = (rule: ShopRule, price?: { n: number; u: string; was?: number }) => noticeText({ seq: 1, kind: "match", at: 0, watch: { id: "w", url: URL_, title: "Copper Kettle", ask: "" }, ...(price ? { price } : {}) }, { rule });
    expect(say({ kind: "price", below: 1000, u: "INR" }, { n: 899, u: "INR" })).toBe("Copper Kettle costs ₹899 now. You asked for ₹1,000 or less.");
    expect(say(DROPS, { n: 899, u: "INR", was: 1299 })).toBe("Copper Kettle went down from ₹1,299 to ₹899.");
    expect(say({ kind: "price", any: true }, { n: 1499, u: "INR", was: 1299 })).toBe("Copper Kettle went up from ₹1,299 to ₹1,499.");
    expect(say({ kind: "stock", size: "M" }, { n: 1299, u: "INR" })).toBe("Copper Kettle is back in stock in size M, for ₹1,299.");
    expect(say(STOCK)).toBe("Copper Kettle is back in stock.");
    expect([priceWords({ n: 24.5, u: "$ shop.example" }), priceWords({ n: 299, u: "INR", per: "month" }), priceWords({ n: 120, u: "kr shop.example" })]).toEqual(["$24.50", "₹299 a month", "120 kr"]);
  });
});

describe("how it has moved", () => {
  const add = (list: PricePoint[], p: PricePoint) => addPoint(list, p) ?? list;
  it("keeps a point only when something moved, and knows the lowest", () => {
    let list: PricePoint[] = [];
    for (const p of [{ at: 1, n: 1299, u: "INR" }, { at: 2, n: 1299, u: "INR" }, { at: 3, n: 1099, u: "INR" }, { at: 4, out: true as const }, { at: 5, n: 1199, u: "INR" }, { at: 6 }]) list = add(list, p);
    expect(list.map((p) => p.at)).toEqual([1, 3, 4, 5]);
    expect(spanOf(list)).toMatchObject({ low: 1099, lowAt: 3, high: 1299, first: { n: 1299 }, last: { n: 1199 } });
    expect(spanOf([])).toBeNull();
    expect(spanOf([{ at: 1, n: 15, u: "USD" }, { at: 2, n: 1299, u: "INR" }])).toMatchObject({ low: 1299, high: 1299 });
  });
  it("takes no choice that is not one", () => {
    for (const bad of [null, 3, { size: "" }, { size: 4 }, { pick: {} }, { pick: { kind: "now", shape: "x".repeat(300), above: "", nth: 0, u: "INR" } }]) expect(readChoice(bad)).toBeNull();
    expect(readChoice({ size: " M ", more: 1 })).toEqual({ size: "M" });
  });
});

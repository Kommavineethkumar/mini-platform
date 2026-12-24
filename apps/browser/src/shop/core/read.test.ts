// The price reader on whole pages (test-support/shopPages.ts), read the way an open tab is. A wrong price is the one thing it must never
// give: asking the person is allowed only where the sample says that it takes a person.
import { describe, expect, it } from "vitest";
import { pageFrom } from "../../test-support/comparePages";
import { SAMPLES, htmlOf, type Sample } from "../../test-support/shopPages";
import { readShop, type ShopReading } from "./read";
import { shopPage, shopScript } from "./shopScript";

const open = (s: Sample) => { const p = shopPage(pageFrom(htmlOf(s), s.url).run(shopScript()), s.url); if (!p) throw new Error("no answer"); return p; };
const said = (r: ShopReading) => ({
  price: r.price ? `${r.price.n} ${r.price.u}${r.price.per ? ` ${r.price.per}` : ""}` : { ask: r.why }, stock: r.stock.state,
  ...(r.was !== undefined ? { was: r.was } : {}), ...(r.member !== undefined ? { member: r.member } : {}), ...(r.coupon !== undefined ? { coupon: r.coupon } : {}), ...(r.stock.left ? { left: r.stock.left } : {}),
  ...(r.sizes.length ? { sizes: r.sizes.map((x) => `${x.name} ${x.stock}`).join(", ") } : {}),
});

describe("what a person would say, on every sample page", () => {
  it.each(SAMPLES.map((s) => [s.name, s] as const))("%s", (_, s) => {
    const { name: _n, url: _u, lang: _l, title: _t, head: _h, body: _b, ...want } = s;
    expect(said(readShop(open(s)))).toEqual(want);
  });
});

describe("the number the person pointed at", () => {
  const at = (body: string, url = "https://plain.example/45") => open({ name: "", url, title: "Oak Shelf", body: `<h1>Oak Shelf</h1>${body}`, price: "", stock: "in" });
  const before = at("<p>Shelf alone £45.00</p><p>With brackets £52.00</p>");
  it("is found again when it changed, and when the lines moved", () => {
    const first = readShop(before);
    expect(first).toMatchObject({ price: null, why: "several" });
    const mine = first.choices.find((c) => c.n === 52)?.pick;
    expect(readShop(at("<p>New: free returns</p><p>Shelf alone £45.00</p><p>With brackets £39.00</p>"), mine).price).toMatchObject({ n: 39, u: "GBP" });
  });
  it("is never another number once its place is gone", () => {
    const mine = readShop(before).choices.find((c) => c.n === 52)?.pick;
    expect(readShop(at("<p>Shelf alone £45.00</p><p>Shelf in oak £48.00</p>"), mine).price).toBeNull();
    expect(readShop(at("<p>Sold out</p>"), mine)).toMatchObject({ price: null, why: "none", stock: { state: "out" } });
  });
  it("does not turn into another country's money", () => {
    const mine = readShop(before).choices.find((c) => c.n === 52)?.pick;
    expect(readShop(at("<p>Shelf alone €49.00</p><p>With brackets €59.00</p>"), mine)).toMatchObject({ price: null, why: "currency" });
  });
});

describe("a page that is not to be trusted", () => {
  it("answers in time on a huge page, with nothing but numbers", () => {
    const lines = Array.from({ length: 6000 }, (_, i) => `Thing ${i} costs ₹${i + 1},999.00 or ${"9".repeat(i % 200)} MRP ₹${i}`), t = Date.now();
    readShop({ url: "https://huge.example/x", title: "Thing", lines });
    expect(Date.now() - t).toBeLessThan(3000);
  });
  it.each([
    [{ "@type": "Product", name: "A".repeat(100_000), offers: Array.from({ length: 5000 }, () => ({ price: "1e999", priceCurrency: "INR" })) }],
    [{ "@type": "Product", name: { name: { name: "x" } }, offers: { offers: { offers: { price: -5, priceCurrency: "ZZZ" } } } }],
    [{ "@type": ["Product"], name: null, offers: [null, 5, "₹5", { price: { value: 5 }, priceCurrency: ["INR"] }] }],
    ["{\"@type\":\"Product\",\"offers\":" + "[".repeat(5000)],
  ])("makes no price of broken data", (d) => { expect(readShop({ url: "https://x.example/", lines: ["Thing"], data: [d] }).price).toBeNull(); });
  it("goes by the tab's address, not the one the page gives", () => { expect(shopPage({ v: 1, url: "https://other.example", lines: ["x"] }, "https://mine.example/")?.url).toBe("https://mine.example/"); });
  it("is no page when it answers nonsense", () => { for (const x of [null, 1, "a", [], {}, { v: 1 }, { v: 1, lines: "a" }]) expect(shopPage(x, "https://x.example/")).toBeNull(); });
  it("never reads what a person typed", () => {
    const p = open({ name: "", url: "https://x.example/", body: `<h1>Shelf</h1><p>£45.00</p><input value="£1.00"><textarea>£2.00</textarea><div contenteditable>£3.00</div>`, price: "", stock: "in" });
    expect(p.lines.join(" ")).not.toMatch(/£[123]\.00/);
  });
});

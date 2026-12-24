// A shop's page fetched as text, with no browser to draw it: read as well as an open one, on every sample page.
import { describe, expect, it } from "vitest";
import { SAMPLES, htmlOf } from "../../test-support/shopPages";
import { readShop } from "../../shop/core/read";
import { readHtml } from "./page";

describe("a shop's page checked in the background", () => {
  it.each(SAMPLES.map((s) => [s.name, s] as const))("%s", (_, s) => {
    const { url, title, lines, data, shop } = readHtml(htmlOf(s), s.url), r = readShop({ url, title, lines, data, ...shop });
    expect({ price: r.price ? `${r.price.n} ${r.price.u}${r.price.per ? ` ${r.price.per}` : ""}` : { ask: r.why }, stock: r.stock.state }).toEqual({ price: s.price, stock: s.stock });
  });
  it("takes nothing from what is hidden, and survives a broken page", () => {
    const { shop } = readHtml('<html lang="en"><h1>Kettle</h1><div hidden><del>₹9</del></div><s>₹1,299</s><button disabled>XL</button><select><option>Red<option value=2 disabled>M</select>', "https://a.example/k");
    expect(shop).toEqual({ lang: "en", heading: "Kettle", struck: ["₹1,299"], sizes: [{ name: "Red", off: false }, { name: "M", off: true }, { name: "XL", off: true }] });
    for (const bad of ["", "<h1", "<meta property=product:price:amount>", '<div itemscope itemtype="Product"><p itemprop="offers" itemscope>'.repeat(50)]) expect(() => readHtml(bad, "https://a.example/")).not.toThrow();
  });
});

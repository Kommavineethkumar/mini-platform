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

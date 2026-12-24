// What a page's card shows, read off the page: the script on a page of its own, and the check of what a page answers.
import { afterEach, describe, expect, it, vi } from "vitest";
import { pageLookScript, readPageLook } from "./collectPage";

/** Run the script on this document, as the engine does. */
const look = () => readPageLook(new Function(`return ${pageLookScript(960)}`)());
const product = (offers: unknown, type: unknown = "Product") => `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": type, name: "Oak table", offers })}</script>`;
const page = (html: string) => { document.body.innerHTML = html; };
interface Pic { src: string; w: number; h: number; left?: number; top?: number }
/** happy-dom lays nothing out and loads nothing: give the pictures their sizes. */
function pictures(...all: Pic[]) {
  Object.defineProperty(document, "images", { configurable: true, get: () => document.querySelectorAll("img") });
  for (const p of all) {
    const img = document.body.appendChild(document.createElement("img"));
    img.src = p.src;
    for (const [k, v] of Object.entries({ complete: true, naturalWidth: p.w, naturalHeight: p.h, currentSrc: p.src })) Object.defineProperty(img, k, { value: v });
    const left = p.left ?? 0, top = p.top ?? 0;
    img.getBoundingClientRect = () => ({ left, top, width: p.w, height: p.h, right: left + p.w, bottom: top + p.h, x: left, y: top, toJSON: () => ({}) });
  }
}
const canvas = (toDataURL: () => string) => vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect() {}, drawImage() {} } as never) && vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(toDataURL);
afterEach(() => { document.head.innerHTML = ""; document.body.innerHTML = ""; vi.restoreAllMocks(); });

describe("the price", () => {
  it("is the product's own, when the page also shows it", () => {
    page(`${product({ "@type": "Offer", price: "1299.50", priceCurrency: "EUR" })}<p>Now 1.299,50 €</p>`);
    expect(look()?.price).toEqual({ amount: 1299.5, currency: "EUR" });
    page(`${product([{ price: 40, priceCurrency: "USD" }], ["Product", "Thing"])}<p>$40</p>`);
    expect(look()?.price).toEqual({ amount: 40, currency: "USD" });
  });
  it("is left out where the page no longer shows it, says no currency, or lists several products", () => {
    page(`${product({ price: "1299", priceCurrency: "EUR" })}<p>Now 899 €</p>`);
    expect(look()).not.toHaveProperty("price");
    page(`${product({ price: "40" })}<p>40</p>`);
    expect(look()).not.toHaveProperty("price");
    page(`${product({ price: "40", priceCurrency: "EUR" })}${product({ price: "50", priceCurrency: "EUR" })}<p>40 50</p>`);
    expect(look()).not.toHaveProperty("price");
  });
  it("comes from the page's own marks too", () => {
    page(`<span itemprop="price" content="19.95">19.95</span><meta itemprop="priceCurrency" content="GBP">`);
    expect(look()?.price).toEqual({ amount: 19.95, currency: "GBP" });
  });
});

describe("the picture", () => {
  it("is the one the page names for itself, before a larger one", () => {
    document.head.innerHTML = `<meta property="og:image" content="https://cdn.example/large/table.jpg?w=1200">`;
    const drawn: string[] = [];
    canvas(() => "data:image/jpeg;base64,AAAA");
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({ fillRect() {}, drawImage: (i: HTMLImageElement) => { drawn.push(i.src); } } as never);
    pictures({ src: "https://ads.example/banner.jpg", w: 900, h: 300 }, { src: "https://cdn.example/small/table.jpg?w=400", w: 320, h: 240 });
    expect(look()?.picture).toEqual({ data: "data:image/jpeg;base64,AAAA" });
    expect(drawn).toEqual(["https://cdn.example/small/table.jpg?w=400"]);
  });
  it("is nothing when there are only small ones, and the place of one another host keeps", () => {
    pictures({ src: "https://a.example/icon.png", w: 32, h: 32 });
    expect(look()).not.toHaveProperty("picture");
    canvas(() => { throw new DOMException("tainted", "SecurityError"); });
    pictures({ src: "https://cdn.example/photo.jpg", w: 400, h: 300, left: 20, top: 10 });
    expect(look()?.picture).toEqual({ rect: { x: 20, y: 10, w: 400, h: 300 } });
  });
});

it("gives the words selected on the page, and the place of its heading when it has no picture", () => {
  page("<h1>Measuring</h1><p>Leave ninety centimetres.</p>");
  const h1 = document.querySelector("h1") as HTMLElement;
  h1.getBoundingClientRect = () => ({ left: 100, top: 60, width: 500, height: 40, right: 600, bottom: 100, x: 100, y: 60, toJSON: () => ({}) });
  expect(look()?.top).toEqual({ x: 76, y: 36, w: 560, h: 420 });
  expect(look()).not.toHaveProperty("words");
  vi.stubGlobal("getSelection", () => ({ toString: () => " ninety centimetres " }));
  expect(look()?.words).toBe("ninety centimetres");
  vi.unstubAllGlobals();
});

it("believes nothing but the exact answer", () => {
  for (const raw of [null, "not json", "[]", { ok: false }, { ok: true }]) expect(readPageLook(raw)).toBeNull();
  const url = "https://a.example/";
  expect(readPageLook({ ok: true, url, picture: { data: "data:image/svg+xml;base64,PHN2Zz4=" }, price: { amount: "5", currency: "EUR" } })).toEqual({ url });
  expect(readPageLook({ ok: true, url, picture: { rect: { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 100 } } })).toEqual({ url });
  expect(readPageLook({ ok: true, url, picture: { rect: { x: -5, y: 0, w: 100, h: 100 } } })).toEqual({ url });
});

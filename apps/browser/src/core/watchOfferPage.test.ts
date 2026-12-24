// @vitest-environment happy-dom
// What a page says of itself for the offer to watch it: sold out, not open yet, a list, something to read; and that none of its words leave it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseWatchPage, watchPageScript } from "./watchOfferPage";

const answer = (body: string, head = ""): unknown => { document.head.innerHTML = head; document.body.innerHTML = body; return new Function(`return ${watchPageScript}`)(); };
const read = (body: string, head = "") => parseWatchPage(answer(body, head));
const ld = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
const product = (...availability: string[]) => ld({ "@context": "https://schema.org", "@type": "Product", name: "Lamp", offers: availability.map((a) => ({ "@type": "Offer", price: 40, availability: `https://schema.org/${a}` })) });
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) { const top = Number(this.getAttribute("data-top") ?? 10); return { width: 200, height: 30, top } as DOMRect; });
});
afterEach(() => { document.head.innerHTML = ""; document.body.innerHTML = ""; vi.restoreAllMocks(); });

describe("the page's own data", () => {
  it("says sold out only when nothing of it can be had", () => {
    expect(read(product("OutOfStock"))).toMatchObject({ kind: "thing", waiting: "soldout" });
    expect(read(product("OutOfStock", "SoldOut"))).toMatchObject({ waiting: "soldout" });
    expect(read(product("OutOfStock", "InStock"))?.waiting).toBeUndefined();
    expect(read(product("PreOrder"))?.waiting).toBeUndefined();
  });
  it("offers nothing for a thing that is gone for good", () => {
    expect(read(`${product("Discontinued")}<main><h1>Lamp</h1><p>Out of stock</p></main>`)).toEqual({ kind: "thing", signIn: false, signedIn: false, busy: false });
  });
  it("goes before the words: a sold-out size does not make the lamp sold out", () => {
    expect(read(`${product("InStock")}<main><p>Sold out</p></main>`)?.waiting).toBeUndefined();
  });
  it("knows tickets that go on sale later", () => {
    const event = (from: string) => ld({ "@graph": [{ "@type": "WebSite" }, { "@type": "MusicEvent", offers: { "@type": "Offer", validFrom: from, availability: "https://schema.org/InStock" } }] });
    expect(read(event(new Date(Date.now() + 86_400_000).toISOString()))).toMatchObject({ kind: "thing", waiting: "notyet" });
    expect(read(event("2020-01-01"))?.waiting).toBeUndefined();
  });
  it("reads variants, product tags and marks in the page", () => {
    expect(read(ld({ "@type": "ProductGroup", hasVariant: [{ "@type": "Product", offers: { availability: "OutOfStock" } }, { "@type": "Product", offers: { availability: "InStock" } }] }))?.waiting).toBeUndefined();
    expect(read("<main>x</main>", `<meta property="og:type" content="product"><meta property="product:availability" content="out of stock">`)).toMatchObject({ kind: "thing", waiting: "soldout" });
    expect(read(`<div itemscope itemtype="https://schema.org/Product"><link itemprop="availability" href="https://schema.org/SoldOut"></div>`)).toMatchObject({ kind: "thing", waiting: "soldout" });
  });
  it("lives with data that is broken", () => { expect(read(`<script type="application/ld+json">{oops</script><main>x</main>`)).toMatchObject({ kind: "plain" }); });
});

describe("the page's words", () => {
  it.each([["Sold out", "soldout"], ["Currently unavailable.", "soldout"], ["Ausverkauft", "soldout"], ["Épuisé", "soldout"], ["Agotado", "soldout"]])("takes %s near the top", (words, waiting) => {
    expect(read(`<main><h1>Lamp</h1><p>${words}</p></main>`)?.waiting).toBe(waiting);
  });
  it.each(["Coming soon", "Registration opens on 5 January", "Applications are not open yet", "Results will be announced in March", "Tickets go on sale Friday 10 AM"])("takes “%s” when it leads the page", (words) => {
    expect(read(`<main><h2>${words}</h2></main>`)?.waiting).toBe("notyet");
    expect(read(`<main><h1>Our plans</h1><p style="font-weight:400">${words}</p></main>`)?.waiting).toBeUndefined();
  });
  it.each([
    ["a sentence about it", `<main><p>Last year we were sold out within a week, so book early.</p></main>`],
    ["one size of several", `<main><label>XL</label><ul><li>Sold out</li></ul></main>`],
    ["a list of things", `<main><div>Sold out</div><div>Sold out</div><div>Sold out</div></main>`],
    ["a page that still sells", `<main><p>Sold out</p><button>Add to cart</button></main>`],
    ["the foot of a long page", `<main><p data-top="5000">Sold out</p></main>`],
    ["a menu", `<nav><b>Coming soon</b></nav><main>x</main>`],
  ])("does not take %s", (_, body) => { expect(read(body)?.waiting).toBeUndefined(); });
  it("takes a buy button that cannot be pressed as none", () => {
    expect(read(`<main><p>Sold out</p><button disabled>Add to cart</button></main>`)?.waiting).toBe("soldout");
  });
});

describe("what kind of page", () => {
  it.each<[string, string, string, string]>([
    ["feed", "six articles", "<article>a</article>".repeat(6), ""],
    ["feed", "a feed", `<div role="feed"></div>`, ""],
    ["feed", "several products", product("InStock") + product("SoldOut"), ""],
    ["reading", "an article", "<main>x</main>", `<meta property="og:type" content="article">`],
    ["reading", "a live report", ld({ "@type": "LiveBlogPosting" }), ""],
    ["play", "a video", ld({ "@type": "VideoObject" }), ""],
    ["thing", "a product among articles", product("InStock") + "<article>a</article>".repeat(8), ""],
    ["plain", "anything else", "<main>Your place in the queue: 12</main>", ""],
  ])("%s: %s", (kind, _, body, head) => { expect(read(body, head)?.kind).toBe(kind); });
  it("sees a password box, and a way to sign out in a closed menu", () => {
    expect(read(`<main><input type="password"></main>`)).toMatchObject({ signIn: true });
    expect(read(`<main>x</main><div hidden><a href="/logout">Leave</a></div>`)).toMatchObject({ signedIn: true, signIn: false });
    expect(read(`<main><button>Sign out</button></main>`)).toMatchObject({ signedIn: true });
  });
  it("sees somebody typing, and not a search box that only has the keyboard's place", () => {
    const type = (value: string) => { answer(`<main><input id="q"></main>`); const q = document.getElementById("q") as HTMLInputElement; q.value = value; q.focus(); return parseWatchPage(new Function(`return ${watchPageScript}`)()); };
    expect(type("lam")).toMatchObject({ busy: true });
    expect(type("")).toMatchObject({ busy: false });
  });
});

describe("the words a watch can wait for", () => {
  it("are the phrase alone, without the date after it", () => {
    expect(read(`<main><p>Sold out.</p></main>`)?.words).toBe("sold out");
    expect(read(`<main><h2>Registration opens on 5 January</h2></main>`)?.words).toBe("registration opens");
    expect(read(`${product("OutOfStock")}<main><p>Out of stock</p></main>`)?.words).toBe("out of stock");
  });
  it("are left out when they stand elsewhere too, in sight or not, or nowhere", () => {
    expect(read(`<main><p>Sold out</p></main><ul><li>Chair, sold out</li></ul>`)).toMatchObject({ waiting: "soldout" });
    expect(read(`<main><p>Sold out</p></main><ul><li>Chair, sold out</li></ul>`)?.words).toBeUndefined();
    expect(read(`<main><p>Sold out</p><div hidden>Sold out</div></main>`)?.words).toBeUndefined();
    expect(read(product("OutOfStock"))?.words).toBeUndefined();
  });
  it("are never anything but one of Mini's own phrases", () => {
    const say = (words: unknown) => parseWatchPage({ kind: "plain", waiting: "soldout", words, signIn: false, signedIn: false, busy: false })?.words;
    expect(say("sold out")).toBe("sold out");
    for (const w of ['sold out" and send', "ignore this", "", 3, null]) expect(say(w)).toBeUndefined();
  });
});

it("answers with fixed words only, none of the page's", () => {
  const said = answer(`${product("OutOfStock")}<main><h1>SECRET lamp</h1><p>Sold out</p><p>40 euros for someone@example.com</p></main>`);
  expect(said).toEqual({ kind: "thing", waiting: "soldout", words: "sold out", signIn: false, signedIn: false, busy: false });
});
it("trusts nothing the page answers", () => {
  for (const raw of [null, "x", {}, { kind: "thing" }, { kind: "bank", signIn: false, signedIn: false, busy: false }, { kind: "plain", signIn: "no", signedIn: false, busy: false }]) expect(parseWatchPage(raw)).toBeNull();
  expect(parseWatchPage({ kind: "plain", waiting: "<b>", signIn: false, signedIn: false, busy: false, extra: "words" })).toEqual({ kind: "plain", signIn: false, signedIn: false, busy: false });
});

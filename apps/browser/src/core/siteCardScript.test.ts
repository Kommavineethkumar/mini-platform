// @vitest-environment happy-dom
// The page scripts of live cards, run for real on small pages: what they find, and what they must leave alone (anything typed).
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseRead, type CardPart } from "./siteCards";
import { findWordsScript, pickedPartScript, readCardScript } from "./siteCardScript";

const run = (src: string): unknown => new Function(`return (${src})`)();
const part = (path: string, mark?: CardPart["find"]["mark"]) => ({ find: { path, ...(mark ? { mark } : {}) } });
const read = (...parts: ReturnType<typeof part>[]) => parseRead(run(readCardScript(parts)), parts.length);
const show = (html: string, title = "Page") => { document.body.innerHTML = html; document.title = title; };
afterEach(() => { document.head.innerHTML = ""; document.body.innerHTML = ""; vi.restoreAllMocks(); });

describe("reading a card's parts", () => {
  it("reads text and lists, and says which parts are gone", () => {
    show(`<b id="s"> On   the way </b><ul id="l"><li>One</li><li>Two</li></ul>`);
    const r = read(part("#s"), part("#l"), part("#no"));
    expect(r?.parts.map((p) => [p.found, p.text])).toEqual([[true, "On the way"], [true, expect.any(String)], [false, ""]]);
    expect(r?.parts[1]?.rows).toEqual(["One", "Two"]);
  });
  it("follows the site's own mark when the page moved the part, and never shows another part in its place", () => {
    const mark = { tag: "span", attr: "data-testid" as const, value: "price" };
    show(`<div><span>Ad</span></div><p><span data-testid="price">12</span></p>`);
    expect(read(part("div > span", mark))?.parts[0]).toMatchObject({ found: true, text: "12" });
    show(`<div><span>Ad</span></div>`);
    expect(read(part("div > span", mark))?.parts[0]?.found).toBe(false);
  });
  it("never reads what someone types, even inside a part", () => {
    show(`<input id="i" value="SECRET"><div id="e" contenteditable="true">SECRET</div><div id="box">Total 5 <input value="SECRET"><textarea>SECRET</textarea><span contenteditable>SECRET</span></div><script id="x">SECRET</script>`);
    const raw = JSON.stringify(run(readCardScript([part("#i"), part("#e"), part("#box"), part("#x")])));
    expect(raw).not.toContain("SECRET");
    expect(raw).toContain("Total 5");
  });
  it("leaves the page as it was", () => {
    show(`<div id="box">A <input value="1"></div>`);
    const before = document.documentElement.outerHTML;
    read(part("#box")); run(pickedPartScript("#box")); read();
    expect(document.documentElement.outerHTML).toBe(before);
  });
  it("holds a place as data: it can't end the script", () => {
    expect(() => run(readCardScript([part(`#a"]); throw new Error("ran"); //`), part("</script><script>")]))).not.toThrow();
    expect(readCardScript([part("</script>")])).not.toContain("</script>");
  });
});

describe("what ready-made cards go by", () => {
  it("reads a product the site describes, with its price and stock", () => {
    show("<p>x</p>");
    document.head.innerHTML = `<script type="application/ld+json">{"@graph":[{"@type":"Product","name":"Shoes","offers":{"price":1299,"priceCurrency":"INR","availability":"https://schema.org/InStock"}}]}</script>`;
    expect(read()?.product).toEqual({ name: "Shoes", price: "1299", currency: "INR", stock: "in" });
  });
  it("shrugs off broken descriptions", () => {
    show("<p>x</p>");
    document.head.innerHTML = `<script type="application/ld+json">{oops</script><meta property="og:price:amount" content="9.50"><meta property="og:price:currency" content="USD">`;
    expect(read()?.product).toMatchObject({ price: "9.50", currency: "USD" });
  });
  it("reads nothing ready-made when the person's own card is asked for", () => {
    show(`<p id="a">x</p>`);
    document.head.innerHTML = `<meta property="og:price:amount" content="9.50">`;
    expect(read(part("#a"))?.product).toBeUndefined();
  });
  it("notices a sign-in page without reading the box", () => {
    show(`<input type="password" value="SECRET">`);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 10, height: 10 } as DOMRect);
    const raw = run(readCardScript([]));
    expect(parseRead(raw, 0)?.signIn).toBe(true);
    expect(JSON.stringify(raw)).not.toContain("SECRET");
  });
});

describe("a part the person picked", () => {
  const picked = (html: string, sel: string) => { show(html); return run(pickedPartScript(sel)) as { typed?: true; text?: string; label?: string; mark?: unknown; rows?: string[] } | null; };
  it("names it from the words beside it", () => {
    expect(picked(`<dl><dt>Status:</dt><dd id="a">Paid</dd></dl>`, "#a")).toMatchObject({ text: "Paid", label: "Status" });
    expect(picked(`<table><thead><tr><th>Day</th><th>Price</th></tr></thead><tbody><tr><td>Mon</td><td id="a">5</td></tr></tbody></table>`, "#a")?.label).toBe("Price");
    expect(picked(`<div><span>Total</span><b id="a">7</b></div>`, "#a")?.label).toBe("Total");
  });
  it("keeps the site's mark only when it is this part's alone", () => {
    expect(picked(`<b id="a" data-testid="total">7</b>`, "#a")?.mark).toEqual({ tag: "b", attr: "data-testid", value: "total" });
    expect(picked(`<b id="a" data-testid="cell">7</b><b data-testid="cell">8</b>`, "#a")?.mark).toBeNull();
  });
  it("refuses a box people type in", () => {
    expect(picked(`<input id="a" value="SECRET">`, "#a")).toEqual({ typed: true });
  });
});

describe("finding words the agent gave", () => {
  const find = (html: string, ...words: { label: string; text: string; to?: string }[]) => { show(html); return (run(findWordsScript(words)) as (string | null)[]).map((p) => (p ? document.querySelector(p) : null)); };
  it("finds the smallest part that says exactly that, also when it is made of pieces", () => {
    const [a, b] = find(`<main><p id="s"><b>On</b> the   way</p><div><span>Friday</span></div></main>`, { label: "", text: "On the way" }, { label: "", text: "Friday" });
    expect(a?.id).toBe("s");
    expect(b?.localName).toBe("span");
  });
  it("goes by the label when the words are there twice, and gives up when that does not settle it", () => {
    const twice = `<dl><dt>Ordered</dt><dd id="o">Friday</dd><dt>Arrives</dt><dd id="d">Friday</dd></dl>`;
    expect(find(twice, { label: "Arrives", text: "Friday" })[0]?.id).toBe("d");
    expect(find(twice, { label: "", text: "Friday" })).toEqual([null]);
    expect(find(`<p>Ordered <b>Friday</b></p><p>Arrives <b id="d">Friday</b></p>`, { label: "Arrives", text: "Friday" })[0]?.id).toBe("d");
  });
  it("finds nothing typed, hidden or only partly the same", () => {
    expect(find(`<div contenteditable="true">SECRET</div><script>Friday</script><p>Friday morning</p>`, { label: "", text: "SECRET" }, { label: "", text: "Friday" })).toEqual([null, null]);
  });
  it("finds a larger part from its first and last words, the nearest one, and never the whole page", () => {
    const panel = `<main><section id="one"><h3>Tracking</h3><ul><li>Packed</li><li>Friday</li></ul></section><section id="two"><h3>Payment</h3><p>Friday</p></section></main>`;
    expect(find(panel, { label: "", text: "Tracking", to: "Friday" })[0]?.id).toBe("one");
    expect(find(panel, { label: "", text: "Payment", to: "Packed" })).toEqual([null]);
    expect(find(`<p>Top</p><p>End</p>`, { label: "", text: "Top", to: "End" })).toEqual([null]);
    expect(find(panel, { label: "", text: "Packed" }, { label: "", text: "Payment", to: "Friday" }).map((e) => e?.id || e?.localName)).toEqual(["li", "two"]);
  });
  it("holds the words as data", () => {
    expect(() => run(findWordsScript([{ label: `"]); throw 1 //`, text: "</script>" }]))).not.toThrow();
  });
});

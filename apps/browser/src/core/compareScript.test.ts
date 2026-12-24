// The page scripts of Compare pages, run on whole pages (test-support/compare): the same facts under the names each shop gives them,
// what is never read, and what a hostile page can't do.
import { describe, expect, it, vi } from "vitest";
import { fixture, pageFrom, type FixtureName, type FixturePage } from "../test-support/comparePages";
import { pageFacts, type PageFacts } from "./compareFacts";
import { LOOK, comparePageScript, showValueScript } from "./compareScript";
import { PLACE_LIT_ATTR } from "./place";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("nothing there"); return v; };
const readFrom = (p: FixturePage, url = "https://page.example/x"): PageFacts => must(pageFacts(p.run(comparePageScript()), url));
const read = (name: FixtureName) => readFrom(fixture(name));
const says = (f: PageFacts, key: string) => f.facts.find((x) => x.key === key)?.text;
const html = (body: string, head = "") => `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`;
const ld = (x: unknown) => `<script type="application/ld+json">${typeof x === "string" ? x : JSON.stringify(x)}</script>`;

describe("three shops, three ways to say the same", () => {
  it("reads the page's own table, section headings and all", () => {
    const f = read("shop-aero");
    expect(f).toMatchObject({ name: "Aero 14", site: "Northwind Electronics", kind: "product" });
    expect(Object.fromEntries(f.facts.map((x) => [x.key, x.text]))).toMatchObject({ price: "€1,199.00", memory: "16 GB", storage: "512 GB", screensize: "14 inches", weight: "1.24 kg", rating: "4.6 out of 5", reviews: "318", availability: "In stock", returns: "30 days" });
  });
  it("lines up RAM, Installed RAM and Memory (GB), and the rest, under one row each", () => {
    const keys = (n: FixtureName) => read(n).facts.map((x) => x.key);
    for (const n of ["shop-aero", "shop-nimbus", "shop-kestrel"] as const) expect(keys(n)).toEqual(expect.arrayContaining(["price", "brand", "processor", "memory", "storage", "screensize", "weight", "battery", "colour", "warranty", "wireless"]));
  });
  it("reads microdata and a list of terms, in the page's own number format", () => {
    const f = read("shop-nimbus");
    expect(says(f, "price")).toBe("1.049,00 €");
    expect(f.facts.find((x) => x.key === "price")).toMatchObject({ type: "price", n: 1049, u: "EUR" });
    expect(f.facts.find((x) => x.key === "rating")).toMatchObject({ n: 4.3, u: "/5" });
    expect(f.facts.find((x) => x.key === "weight")).toMatchObject({ text: "1390 g", n: 1.39, u: "kg" });
  });
  it("takes the price people see over the one in the page's data, and says both", () => {
    const price = read("shop-kestrel").facts.find((x) => x.key === "price");
    expect(price).toMatchObject({ text: "€1,279.00", n: 1279 });
    expect(price?.note).toMatch(/^The page shows €1,279\.00\. Its data for search engines says .*1,349/);
    expect(read("shop-aero").facts.find((x) => x.key === "price")?.note).toBeUndefined();
  });
  it("never takes a struck-out price or one of the things also bought", () => {
    const raw = fixture("shop-aero").run(comparePageScript()) as { prices: { t: string }[] };
    expect(raw.prices.map((p) => p.t)).not.toContain("€1,299.00");
    expect(says(read("shop-aero"), "price")).toBe("€1,199.00");
  });
});

describe("other pages", () => {
  it("reads two hotels by what they have in common", () => {
    const a = read("hotel-harbour"), b = read("hotel-mill");
    expect([a.kind, b.kind]).toEqual(["stay", "stay"]);
    for (const [k, x, y] of [["price", "€142 per night", "US$130 per night"], ["checkin", "15:00", "14:00"], ["pets", "Yes", "No"], ["breakfast", "Included", "Yes"], ["wireless", "Yes", "Yes"], ["rating", "8.9 out of 10", "4.4 out of 5"]] as const) expect([says(a, k), says(b, k)]).toEqual([x, y]);
    expect(says(a, "pool")).toBe("No");
  });
  it("finds nothing on a page that states nothing, not even in its menu", () => {
    expect(read("nothing")).toMatchObject({ name: "A walk along the river", facts: [] });
  });
  it("reads what is left of a page whose data is broken, as plain text", () => {
    const f = read("broken-data");
    expect(says(f, "price")).toBe("€ 799");
    expect(says(f, "weight")).toBe("1.1 kg <b>light</b>");
    expect(says(f, "memory")).toBe("8 GB");
  });
  it("follows cells that span rows, joins the ones under one name, and leaves a chart of many models alone", () => {
    const f = read("spec-rowspans");
    expect(Object.fromEntries(f.facts.map((x) => [x.key, x.text]))).toEqual({ screensize: "15.6 inches", resolution: "2880 × 1800", "display type": "OLED", storage: "1 TB", "storage type": "SSD", ports: "2 × USB-C, HDMI", weight: "1.75 kg" });
    expect(f.facts.find((x) => x.key === "display type")?.label).toBe("Display: Type");
  });
});

describe("a page that is not to be trusted", () => {
  it("never reads what someone typed, and leaves the page as it was", () => {
    const p = pageFrom(html(`<table><tr><th>Card</th><td><input value="SECRET"></td></tr><tr><th>Name</th><td contenteditable>SECRET</td></tr><tr><th>Total</th><td>€5 <textarea>SECRET</textarea></td></tr></table><dl><dt>Pin</dt><dd><select><option>SECRET</option></select></dd></dl>`));
    const before = p.html(), raw = JSON.stringify(p.run(comparePageScript()));
    expect(raw).not.toContain("SECRET");
    expect(raw).toContain("€5");
    expect(p.html()).toBe(before);
  });
  it("holds a huge, deep or lying answer to its limits", () => {
    let deep: unknown = "x"; for (let i = 0; i < 500; i++) deep = { a: deep };
    const rows = Array.from({ length: 2000 }, (_, i) => `<tr><th>Row ${i} name</th><td>${"v".repeat(5000)}</td></tr>`).join("");
    const p = pageFrom(html(`<table>${rows}</table>`, ld({ "@type": "Product", name: "n".repeat(9000), color: deep, additionalProperty: Array.from({ length: 5000 }, (_, i) => ({ name: `p${i}`, value: i })), offers: { price: "1e999", priceCurrency: "EUR" } }) + ld("[".repeat(100_000)) + ld(`{"x":"${"y".repeat(500_000)}"}`)));
    // With the clock held still: this is about what is kept of the page, and on a busy computer the script's own time limit came first.
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    let raw: { pairs: { v: string }[]; bad: number };
    try { raw = p.run(comparePageScript()) as typeof raw; } finally { clock.mockRestore(); }
    expect(raw.pairs.length).toBeLessThanOrEqual(LOOK.pairs);
    expect(Math.max(...raw.pairs.map((x) => x.v.length))).toBeLessThanOrEqual(LOOK.value);
    expect(raw.bad).toBe(2);
    expect(JSON.stringify(raw).length).toBeLessThan(400_000);
    const f = must(pageFacts(raw, "https://a.example/"));
    expect(f.facts.length).toBeLessThanOrEqual(80);
    expect(f.name.length).toBeLessThanOrEqual(120);
    expect(says(f, "price")).toBeUndefined();
  });
  it("checks the answer itself: a page can replace anything the script uses", () => {
    for (const bad of [null, 1, "x", [], {}, { v: 2 }]) expect(pageFacts(bad, "https://a.example/")).toBeNull();
    const f = must(pageFacts({ v: 1, title: { toString: null }, head: 5, things: [[], 3, { "@type": { a: 1 } }], said: 4, meta: [], pairs: [null, { l: 3, v: {} }, { l: "Weight", v: "1 kg", p: "body{} </script>" }], prices: [{ t: "€5", s: "big", p: "*" }] }, "https://a.example/"));
    expect(f.facts).toEqual([expect.objectContaining({ key: "weight", text: "1 kg" }), expect.objectContaining({ key: "price", text: "€5" })]);
    expect(f.facts.every((x) => x.at === undefined)).toBe(true);
  });
  it("says nothing about a page of many products: which one it is about would be a guess", () => {
    const f = readFrom(pageFrom(html(`<h1>Laptops</h1>${[1, 2, 3].map((n) => `<div><span class="price">€${n}00</span></div>`).join("")}`, ld([1, 2, 3].map((n) => ({ "@type": "Product", name: `Model ${n}`, offers: { price: n * 100, priceCurrency: "EUR" } }))))));
    expect(f.kind).toBeUndefined();
    expect(f.facts).toEqual([]);
  });
  it("gives a range for variants at different prices, never one of them, and never adds up two currencies", () => {
    const f = readFrom(pageFrom(html("<h1>Shirt</h1>", ld({ "@type": "Product", name: "Shirt", offers: [{ price: 20, priceCurrency: "EUR" }, { price: 30, priceCurrency: "EUR" }, { price: 5, priceCurrency: "USD" }] }))));
    expect(says(f, "price")).toMatch(/20.* to .*30/);
    expect(f.facts.find((x) => x.key === "price")?.n).toBeUndefined();
  });
  it("mends the usual slips in a page's data and reads homes, jobs, recipes and books", () => {
    const one = (x: object, head = "Thing") => readFrom(pageFrom(html(`<h1>${head}</h1>`, ld(x))));
    expect(readFrom(pageFrom(html("<h1>A</h1>", ld(`<!-- {"@type":"Product","name":"A","color":"deep\nblue"} -->`)))).facts).toEqual([expect.objectContaining({ key: "colour", text: "deep blue", data: true })]);
    const job = one({ "@type": "JobPosting", title: "Baker", baseSalary: { "@type": "MonetaryAmount", currency: "EUR", value: { minValue: 40000, maxValue: 50000, unitText: "YEAR" } }, employmentType: ["FULL_TIME"], jobLocationType: "TELECOMMUTE", hiringOrganization: { name: "Mill" }, validThrough: "2027-02-01" });
    expect(says(job, "salary")).toMatch(/40,?000.* to .*50,?000 a year/); expect(says(job, "contract")).toBe("Full time"); expect(says(job, "remote")).toBe("Yes"); expect(says(job, "company")).toBe("Mill");
    const home = one({ "@type": "RealEstateListing", name: "Flat", offers: { price: 900, priceCurrency: "GBP" }, about: { "@type": "Apartment", floorSize: { value: 62, unitCode: "MTK" }, numberOfBedrooms: 2 } });
    expect(home.kind).toBe("home"); expect(says(home, "area")).toBe("62 m²"); expect(says(home, "bedrooms")).toBe("2");
    expect(says(one({ "@type": "Recipe", name: "Soup", totalTime: "PT1H30M", recipeYield: "4 servings" }), "time")).toBe("1 h 30 min");
    expect(says(one({ "@type": "Book", name: "B", author: [{ name: "C. Dee" }], numberOfPages: 212 }), "author")).toBe("C. Dee");
  });
});

describe("back to the place", () => {
  it("lights the very element, and leaves nothing behind", () => {
    const p = fixture("shop-aero"), f = must(readFrom(p).facts.find((x) => x.key === "weight"));
    let seen: Element | null = null;
    const el = must(p.doc.querySelector(must(f.at)));
    el.scrollIntoView = () => { seen = el; };
    expect(el.textContent).toBe("1.24 kg");
    expect(p.run(showValueScript({ path: must(f.at) }, f.text))).toBe("shown");
    expect(seen).toBe(el);
    expect(p.doc.querySelectorAll(`[${PLACE_LIT_ATTR}]`)).toHaveLength(1);
  });
  it("finds the words a page wrote for what Mini wrote another way", () => {
    const p = fixture("shop-nimbus"), f = must(readFrom(p).facts.find((x) => x.key === "rating"));
    expect(f).toMatchObject({ text: "4.3 out of 5", words: "4,3" });
    must(p.doc.querySelector(must(f.at))).scrollIntoView = () => {};
    expect(p.run(showValueScript({ path: must(f.at) }, must(f.words)))).toBe("shown");
  });
  it("never lights something else: moved, gone or closed is said", () => {
    const p = pageFrom(html(`<p id="a">Two</p><p id="b" style="display:none">One</p><input id="c" value="One">`));
    expect(p.run(showValueScript({ path: "#a" }, "One"))).toBe("other");
    expect(p.run(showValueScript({ path: "#x" }, "One"))).toBe("gone");
    expect(p.run(showValueScript({ path: "#c" }, "One"))).toBe("gone");
    expect(p.run(showValueScript({ path: "#b" }, "One"))).toBe("closed");
    expect(p.doc.querySelectorAll(`[${PLACE_LIT_ATTR}]`)).toHaveLength(0);
  });
  it("holds a place and its words as data: they can't end the script", () => {
    expect(showValueScript({ path: "</script>" }, "</script><script>")).not.toContain("</script>");
  });
});

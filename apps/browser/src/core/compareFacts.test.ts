// @vitest-environment happy-dom
// "Compare these pages": the script run in a page, then the facts the Browser takes from its answer and from the page's tables.
import { afterEach, describe, expect, it } from "vitest";
import { MAX_FACTS, factsFromTable, lineText, money, readFacts, type PageFacts } from "./compareFacts";
import { compareScript } from "./compareScript";
import { readTables } from "./pageTables";
import { pageTablesScript } from "./pageTablesScript";

const run = (script: string): unknown => new Function(`return (${script})`)();
/** A page as the Browser reads it: both scripts, over the wire as JSON. */
function read(html: string, title = "A page"): PageFacts {
  document.head.innerHTML = `<title>${title}</title>`;
  document.body.innerHTML = html;
  const facts = readFacts(JSON.parse(JSON.stringify(run(compareScript()))), readTables(run(pageTablesScript()))?.tables);
  if (!facts) throw new Error("not read");
  return facts;
}
const ld = (...x: unknown[]) => x.map((one) => `<script type="application/ld+json">${JSON.stringify(one)}</script>`).join("");
const said = (p: PageFacts) => Object.fromEntries(p.facts.map((f) => [f.id ?? f.label, f.text]).reverse());
const S = "https://schema.org";
afterEach(() => { document.head.innerHTML = ""; document.body.innerHTML = ""; });

describe("what a page says for search engines", () => {
  it("reads a shop's kettle, with its price in its own currency", () => {
    const p = read(ld({ "@context": S, "@type": "Product", name: "Tarn &amp; Co kettle", brand: { "@type": "Brand", name: "Tarn" }, color: "Black",
      weight: { "@type": "QuantitativeValue", value: 1.1, unitCode: "KGM" }, additionalProperty: [{ "@type": "PropertyValue", name: "Power", value: "3000", unitText: "W" }],
      offers: { "@type": "Offer", price: "49.50", priceCurrency: "GBP", availability: `${S}/InStock`, itemCondition: `${S}/NewCondition` },
      aggregateRating: { "@type": "AggregateRating", ratingValue: 4.6, bestRating: 5, reviewCount: 1204 } }));
    expect(p).toMatchObject({ name: "Tarn & Co kettle", kind: "product" });
    expect(said(p)).toEqual({ price: "£49.50", rating: "4.6 out of 5", reviews: "1204", availability: "In stock", brand: "Tarn", condition: "New", colour: "Black", weight: "1.1 kg", Power: "3000 W" });
    expect(p.facts.every((f) => f.from === "data")).toBe(true);
  });

  it("reads the same from microdata", () => {
    const p = read(`<div itemscope itemtype="http://schema.org/Product"><h1 itemprop="name">Fell kettle</h1><span itemprop="brand" itemscope itemtype="http://schema.org/Brand"><b itemprop="name">Fell</b></span>
      <div itemprop="aggregateRating" itemscope itemtype="http://schema.org/AggregateRating"><span itemprop="ratingValue">4.1</span> from <span itemprop="ratingCount">87</span></div>
      <div itemprop="offers" itemscope itemtype="http://schema.org/Offer"><meta itemprop="priceCurrency" content="EUR"><span itemprop="price" content="39">39,00 €</span><link itemprop="availability" href="http://schema.org/OutOfStock"></div>
      <div itemprop="review" itemscope><span itemprop="name">Best thing ever</span></div></div>`);
    expect(p.name).toBe("Fell kettle");
    expect(said(p)).toMatchObject({ price: "€39", availability: "Out of stock", brand: "Fell", rating: "4.1", reviews: "87 ratings" });
  });

  it("reads a hotel and a flat that a listing holds", () => {
    const hotel = read(ld({ "@graph": [{ "@type": "WebPage", name: "x" }, { "@type": "Hotel", name: "Harbour View", priceRange: "££", starRating: { "@type": "Rating", ratingValue: "4" }, checkinTime: "15:00", petsAllowed: false,
      address: { "@type": "PostalAddress", streetAddress: "1 Quay St", addressLocality: "Whitby", postalCode: "YO21" }, amenityFeature: [{ "@type": "LocationFeatureSpecification", name: "Pool", value: true }, { name: "Gym", value: false }, "Parking"] }] }));
    expect(hotel.kind).toBe("stay");
    expect(said(hotel)).toEqual({ "Price range": "££", stars: "4", address: "1 Quay St, Whitby, YO21", checkIn: "15:00", pets: "No", amenities: "Pool, Parking" });
    const flat = read(ld({ "@type": "RealEstateListing", name: "2 bed flat", offers: { price: 1250, priceCurrency: "GBP" }, about: { "@type": "Apartment", name: "Flat 3", numberOfBedrooms: 2, floorSize: { value: 61, unitCode: "MTK" } } }));
    expect(flat).toMatchObject({ kind: "home", name: "2 bed flat" });
    expect(said(flat)).toEqual({ price: "£1,250", bedrooms: "2", area: "61 m²" });
  });

  it("gives the range of several offers, and never adds currencies together", () => {
    const offer = (price: string, priceCurrency = "USD") => ({ "@type": "Offer", price, priceCurrency });
    const price = (offers: unknown) => said(read(ld({ "@type": "Product", name: "A", offers }))).price;
    expect(price([offer("20"), offer("35.5"), offer("20")])).toBe("$20 to $35.50");
    expect(price([offer("20"), offer("18", "EUR")])).toBe("$20, €18");
    expect(price({ "@type": "AggregateOffer", lowPrice: "9", highPrice: "12", priceCurrency: "CHF" })).toBe("9 CHF to 12 CHF");
    expect(price({ "@type": "Offer", priceSpecification: [{ priceType: `${S}/ListPrice`, price: 99, priceCurrency: "GBP" }, { price: 80, priceCurrency: "GBP", unitCode: "DAY" }] })).toBe("£80 per day");
    expect(price({ "@type": "Offer", price: "20" })).toBe("20 (currency not stated)");
    expect(said(read(ld({ "@type": "ProductGroup", name: "A", hasVariant: [{ "@type": "Product", name: "A red", offers: offer("5") }, { "@type": "Product", name: "A blue", offers: offer("7") }] }))).price).toBe("$5 to $7");
  });

  it("follows a part that the page's data points at", () => {
    expect(said(read(ld({ "@graph": [{ "@type": "Product", name: "A", brand: { "@id": "#b" } }, { "@type": "Brand", "@id": "#b", name: "Tarn" }] })))).toEqual({ brand: "Tarn" });
  });

  it("takes the product the page is about, and none when it cannot tell", () => {
    const p = (name: string, price: string) => ({ "@type": "Product", name, offers: { price, priceCurrency: "GBP" } });
    expect(said(read(`<h1>Blue mug</h1>${ld(p("Red mug", "4"), p("Blue mug", "5"))}`))).toEqual({ price: "£5" });
    expect(read(`<h1>All our mugs</h1>${ld(p("Red mug", "4"), p("Blue mug", "5"))}`)).toMatchObject({ kind: null, facts: [], name: "All our mugs" });
  });

  it("goes on when the data is broken, and never lets it run as anything", () => {
    const p = read(`<script type="application/ld+json">{ not json</script><script type="application/ld+json">{"@type":"Product","name":"<img src=x onerror=alert(1)>","brand":{"name":{"deep":{"er":1}}},"__proto__":{"color":"red"},"offers":[null,7,"x"]}</script>`);
    expect(p.name).toBe("<img src=x onerror=alert(1)>");
    expect(p.facts).toEqual([]);
    expect(document.querySelector("img")).toBeNull();
  });
});

describe("what a page shows", () => {
  it("reads two-column tables and lists, and says which", () => {
    const p = read(`<h1>Kettle</h1><h2>Tech specs</h2><table><tr><th colspan="2">Size</th></tr><tr><th>Weight:</th><td>1.2 kg</td></tr><tr><th>Capacity</th><td>1.7 litres</td></tr></table>
      <dl aria-label="Good to know"><dt>Guarantee</dt><dd>2 years</dd><div><dt>Made in</dt><dd>Spain</dd><dd>Italy</dd></div><dt style="display:none">Hidden</dt><dd style="display:none">x</dd></dl>`);
    expect(p.facts).toEqual([
      { label: "Weight", text: "1.2 kg", from: "table", where: "Tech specs" }, { label: "Capacity", text: "1.7 litres", from: "table", where: "Tech specs" },
      { label: "Guarantee", text: "2 years", from: "list", where: "Good to know" }, { label: "Made in", text: "Spain, Italy", from: "list", where: "Good to know" },
    ]);
  });

  it("leaves a table of things alone: its columns have names of their own", () => {
    const t = (name: string, columns: string[], header = true) => factsFromTable({ name, columns, header, rows: [["Small", "£4"], ["Large", "£6"]] });
    expect(t("Prices", ["Size", "Price"])).toEqual([]);
    expect(t("Prices", ["Feature", "Value"])).toHaveLength(2);
    expect(t("Technical details", ["Size", "Price"])).toHaveLength(2);
    expect(factsFromTable({ name: "Wide", columns: ["a", "b", "c"], header: false, rows: [["a", "b", "c"], ["d", "e", "f"]] })).toEqual([]);
    expect(factsFromTable({ name: "Years", columns: ["a", "b"], header: false, rows: [["2019", "4"], ["2020", "6"]] })).toEqual([]);
  });

  it("never reads what someone typed", () => {
    expect(JSON.stringify(read(`<dl><dt>Name</dt><dd><input value="SECRET"></dd><dt>Note</dt><dd>ok <textarea>SECRET</textarea></dd></dl>
      <div itemscope itemtype="https://schema.org/Product"><span itemprop="name">A</span><input itemprop="color" value="SECRET"><span contenteditable itemprop="size">SECRET</span></div>`))).not.toContain("SECRET");
  });
});

it("reads the tags a page has for sharing when it says nothing else", () => {
  document.head.innerHTML = `<meta property="og:title" content="Fold laptop"><meta property="product:price:amount" content="899.00"><meta property="product:price:currency" content="USD"><meta property="product:availability" content="in stock"><meta name="twitter:label1" content="Screen"><meta name="twitter:data1" content="14 in"><meta name="twitter:label2" content="Written by"><meta name="twitter:data2" content="Ann">`;
  const facts = readFacts(run(compareScript()));
  expect(facts).toMatchObject({ name: "Fold laptop", kind: "product" });
  expect(facts?.facts).toEqual([
    { id: "price", label: "Price", text: "$899", from: "share" }, { id: "availability", label: "Availability", text: "In stock", from: "share" }, { label: "Screen", text: "14 in", from: "share" },
  ]);
});

it("does not trust the answer: wrong kinds, too much, and marks nobody sees", () => {
  expect(readFacts(null)).toBeNull();
  expect(readFacts({ url: 4 })).toBeNull();
  const many = readFacts({ url: "https://a.example/", title: 5, h1: ["x"], ld: [{}, 4, "[".repeat(5000)], micro: "x", meta: [], cut: "no", lists: [null, { rows: 4 }, { name: "L", rows: [["a"], 3, ...Array.from({ length: 199 }, (_, i) => [`row ${i}x`, "y".repeat(5000)])] }, { name: "M", rows: [["one", "1"]] }] });
  expect(many?.facts).toHaveLength(MAX_FACTS);
  expect(many?.cut).toBe(true);
  expect(many?.facts[0]?.text).toHaveLength(400);
  expect(lineText("a\u202egnp\u202c\n b\u200b")).toBe("agnp b");
});

it("writes money as the page gives it", () => {
  expect([money("1299", "INR"), money("1299.5", "sek"), money("1.299,00", "EUR"), money("$20", "USD"), money("from £9", ""), money("0.0045", "USD"), money("12", "dollars")])
    .toEqual(["₹1,299", "1,299.50 SEK", "1.299,00 EUR", "$20", "from £9", "0.0045 USD", "12 (currency not stated)"]);
});

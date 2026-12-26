import { describe, expect, it } from "vitest";
import { answerOf } from "./extract";
import { alignFields, findSets } from "./find";
import { books, next, rates, scores, shop, stories, TEAMS } from "./pages.fixture";

const PAGE = "https://site.example/page";
const top = (text: string, more: Parameters<typeof findSets>[0] = {}) => findSets({ page: answerOf(PAGE, text), ...more });

describe("what data a page has", () => {
  it("finds the list a page is for, with a name, a link and a price that is a number", () => {
    const [first] = top(books());
    expect(first).toMatchObject({ name: "All books", fields: [{ id: "name", kind: "text" }, { id: "link", kind: "link" }, { id: "price", name: "Price", kind: "money", unit: "GBP" }] });
    expect(first?.rows).toHaveLength(20);
    expect(first?.rows[1]).toEqual({ name: "Book number B1", link: "https://site.example/book/1", price: 21.37 });
    expect(first?.ways).toHaveLength(1);
  });

  it("reads a table with its own column names, numbers as numbers", () => {
    const [first] = top(rates());
    expect(first).toMatchObject({ name: "Exchange rates", ways: [{ from: "table" }] });
    expect(first?.fields.map((f) => [f.name, f.kind])).toEqual([["Currency", "text"], ["Rate", "number"], ["Change", "percent"], ["Updated", "date"]]);
    expect(first?.rows[0]).toEqual({ currency: "Indian rupee", rate: 84.91, change: 0.12, updated: "2026-12-24T10:00Z" });
  });

  it("takes the JSON a page is made from before its look, and keeps the list as a second way to the same", () => {
    const [first] = top(next());
    expect(first?.ways.map((w) => w.from)).toEqual(["inside", "list"]);
    expect(first?.ways[0]).toMatchObject({ block: { id: "__NEXT_DATA__" }, rows: ["props", "pageProps", "jobs"] });
    expect(first?.fields.map((f) => f.name)).toEqual(expect.arrayContaining(["Title", "Company name", "Salary min"]));
    // What is only in the code and no visitor sees is not offered.
    expect(first?.fields.map((f) => f.name).join()).not.toMatch(/internal|hash|Id/);
    expect(first?.ways[1] && "pick" in first.ways[1] && Object.keys(first.ways[1].pick)).toEqual(expect.arrayContaining(["title"]));
  });

  it("finds what the page's own script asked for", () => {
    const [first] = top("<html lang=en><body><div id=app></div></body></html>", { drawn: answerOf(PAGE, scores()), calls: [answerOf("https://api.site.example/v1/live?league=1", JSON.stringify({ meta: { build: "abc", flags: [{ k: "a", on: true }, { k: "b", on: false }] }, matches: TEAMS }))] });
    expect(first?.ways[0]).toMatchObject({ from: "json", url: "https://api.site.example/v1/live?league=1", rows: ["matches"] });
    expect(first?.ways[1]).toMatchObject({ from: "list", drawn: true });
    expect(first?.rows[0]).toMatchObject({ home_name: "Chennai", home_score: 182 });
  });

  it("reads names with a figure each as rows", () => {
    const json = { base: "USD", date: "2026-12-24", rates: { INR: 84.91, EUR: 0.92, GBP: 0.79, JPY: 151.2, AUD: 1.52, CAD: 1.36 } };
    const [first] = findSets({ calls: [answerOf("https://api.rates.example/latest", JSON.stringify(json))] });
    expect(first?.rows).toHaveLength(6);
    expect(first?.fields.map((f) => f.kind)).toEqual(["text", "number"]);
    expect(first?.rows[0]).toEqual({ name: "INR", value: 84.91 });
  });

  it("offers one thing as one thing: what a shop states of its article", () => {
    const one = top(shop()).find((s) => s.one);
    expect(one).toMatchObject({ ways: [{ from: "inside", block: { ld: "Product" } }] });
    expect(one?.rows).toHaveLength(1);
    expect(one?.fields.find((f) => f.kind === "money")).toMatchObject({ unit: "INR" });
  });

  it("reads a feed", () => {
    const [first] = findSets({ feeds: [answerOf("https://blog.example/feed.xml", stories())] });
    expect(first).toMatchObject({ name: "The Harbour Blog", ways: [{ from: "feed" }] });
    expect(first?.fields.map((f) => f.id)).toEqual(expect.arrayContaining(["title", "link", "date"]));
  });

  it("does not offer a menu, and finds nothing on a page with nothing", () => {
    expect(top(books(0)).map((s) => s.name)).toEqual([]);
    expect(top("<p>Hello there, this is all.</p>")).toEqual([]);
    expect(top("")).toEqual([]);
  });
});

describe("the same data in two places", () => {
  it("lines fields up by what they say, not by their names", () => {
    const a = { fields: [{ id: "t", name: "T", kind: "text" as const }, { id: "p", name: "P", kind: "money" as const }], rows: [{ t: "Red mug", p: 4 }, { t: "Blue mug", p: 5.5 }, { t: "Bowl", p: 9 }] };
    const b = { fields: [{ id: "cost", name: "Cost", kind: "number" as const }, { id: "label", name: "Label", kind: "text" as const }], rows: [{ cost: 9, label: "Bowl" }, { cost: 5.5, label: "BLUE MUG" }, { cost: 4, label: "Red mug" }] };
    expect(alignFields(a, b)).toEqual({ t: "label", p: "cost" });
    expect(alignFields(a, { fields: b.fields, rows: [{ cost: 1, label: "Spoon" }, { cost: 2, label: "Fork" }] })).toEqual({});
  });
});

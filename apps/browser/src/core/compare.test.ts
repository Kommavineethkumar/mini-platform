// Compare pages, the table: how rows line up, what comes first, what may be ranked, and what is kept.
import { describe, expect, it } from "vitest";
import { fixture, type FixtureName } from "../test-support/comparePages";
import {
  MAX_COMPARISONS, MAX_PAGES, MAX_STORED, addOwnRow, alikeTabs, asMarkdown, asTabbed, bounded, comparisonIn, comparisonTitle, compareUrl, editIn, hideRow, moveRow, obviousPicks, parseComparisons, sameReading, setOwnCell, sheetOf, showRows, takePicked, takeReading, withPages, withoutPage,
  type ComparePage, type Comparison, type Row,
} from "./compare";
import { pageFacts, type Fact, type PageFacts } from "./compareFacts";
import { measure } from "./compareValues";
import { comparePageScript } from "./compareScript";
import { internalPage, pageTitle } from "./url";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("nothing there"); return v; };
const blank = (id: string, url = `https://${id}.example/a`): ComparePage => ({ id, tabId: `t-${id}`, url, name: id, site: `${id}.example`, readAt: 0, facts: [] });
const reading = (facts: Record<string, string>, extra: Partial<PageFacts> = {}): PageFacts => ({ name: "", site: "", signIn: false, ...extra, facts: Object.entries(facts).map(([k, text]): Fact => ({ key: k, label: k, text, ...measure(text, { lang: "en" }) })) });
const page = (id: string, facts: Record<string, string>): ComparePage => takeReading(blank(id), reading(facts), 1000);
const made = (...pages: ComparePage[]): Comparison => ({ id: "c", at: 1, used: 1, pages, top: [], hidden: [], own: [] });
const shop = (name: FixtureName): ComparePage => takeReading(blank(name), must(pageFacts(fixture(name).run(comparePageScript()), `https://${name}.example/a`)), 1000);
const row = (c: Comparison, key: string): Row => { const s = sheetOf(c); return must([...s.main, ...s.same, ...s.one].find((r) => r.key === key)); };
const texts = (r: Row) => r.cells.map((x) => x.text), marks = (r: Row) => r.cells.map((x) => x.mark);

describe("three laptops", () => {
  const c = made(shop("shop-aero"), shop("shop-nimbus"), shop("shop-kestrel")), s = sheetOf(c);
  it("puts what differs first, price on top, and folds what is the same and what only one page says", () => {
    expect(s.main[0]?.key).toBe("price");
    expect(s.same.map((r) => r.label)).toEqual(["Wi-Fi", "Warranty"]);
    expect(s.one.map((r) => r.key)).toEqual(expect.arrayContaining(["touchscreen", "returns", "condition"]));
    expect(s.main.map((r) => r.key)).not.toContain("touchscreen");
  });
  it("shows each page's own words, and says it when a page is silent", () => {
    expect(texts(row(c, "price"))).toEqual(["€1,199.00", "1.049,00 €", "€1,279.00"]);
    expect(texts(row(c, "rating"))).toEqual(["4.6 out of 5", "4.3 out of 5", "Not stated"]);
    expect(row(c, "rating").cells[2]?.stated).toBe(false);
  });
  it("names the lowest and the highest in words, for plain numbers in one unit only", () => {
    expect(marks(row(c, "price"))).toEqual([undefined, "lowest", "highest"]);
    expect(marks(row(c, "weight"))).toEqual([undefined, "highest", "lowest"]);
    expect(marks(row(c, "memory"))).toEqual(["lowest", "lowest", "highest"]);
    // GB and TB are not one unit here, and words are never ranked.
    expect(marks(row(c, "storage"))).toEqual([undefined, undefined, undefined]);
    expect(marks(row(c, "processor"))).toEqual([undefined, undefined, undefined]);
  });
  it("is called how many of what, with no page's words in it", () => {
    expect(comparisonTitle(c.pages)).toBe("Compare 3 products");
    expect(comparisonTitle([...c.pages, blank("x")])).toBe("Compare 4 pages");
    expect(pageTitle({ title: "Compare 3 products", url: compareUrl("c") })).toBe("Compare 3 products");
    expect(pageTitle({ title: "", url: "mini://compare" })).toBe("Compare pages");
    expect(internalPage(compareUrl("c1"))).toBe("compare");
    expect([comparisonIn(compareUrl("c1")), comparisonIn("mini://compare"), comparisonIn("mini://compare/../x")]).toEqual(["c1", null, null]);
  });
});

describe("what is never ranked", () => {
  it("two currencies, a price per night and a plain one, two scales, and a year", () => {
    const c = made(page("a", { price: "€142 per night", rating: "8.9 out of 10", built: "1999", rent: "€100" }), page("b", { price: "US$130 per night", rating: "4.4 out of 5", built: "2004", rent: "€90 per month" }));
    for (const k of ["price", "rating", "built", "rent"]) expect(marks(row(c, k)), k).toEqual([undefined, undefined]);
  });
  it("a range or a value with more to it", () => {
    expect(marks(row(made(page("a", { price: "€100–€200" }), page("b", { price: "€50" })), "price"))).toEqual([undefined, undefined]);
  });
  it("a row only one page states", () => { expect(marks(row(made(page("a", { weight: "1 kg" }), page("b", { price: "€50" })), "weight"))).toEqual([undefined, undefined]); });
});

describe("a page read again", () => {
  it("says what a value was, until it is that again", () => {
    const p = page("a", { price: "€499", colour: "Red" }), up = takeReading(p, reading({ price: "€459", colour: "red" }), 2000);
    expect(up.was).toEqual({ price: "€499" });
    expect(takeReading(up, reading({ price: "€449", colour: "red" }), 3000).was).toEqual({ price: "€499" });
    expect(takeReading(up, reading({ price: "€499", colour: "red" }), 3000).was).toBeUndefined();
  });
  it("a row that was the same on all comes up when it changes", () => {
    const a = page("a", { warranty: "2 years" }), b = page("b", { warranty: "2 years" });
    expect(sheetOf(made(a, b)).same).toHaveLength(1);
    const later = made(takeReading(takeReading(a, reading({ warranty: "1 year" }), 2), reading({ warranty: "2 years" }), 3), takeReading(b, reading({ warranty: "1 year" }), 2));
    expect(sheetOf(later).main[0]?.cells[1]).toMatchObject({ text: "1 year", was: "2 years" });
  });
  it("keeps what it said when the page answers with nothing: a sign-in or an error page is not the thing", () => {
    const p = page("a", { price: "€499" });
    expect(takeReading(p, reading({}, { signIn: true, name: "Sign in" }), 2000)).toBe(p);
  });
  it("a value the page no longer states is gone, and said to have been there", () => {
    const c = made(takeReading(page("a", { price: "€499", stock: "In stock" }), reading({ price: "€499" }), 2000), page("b", { price: "€1", stock: "In stock" }));
    expect(row(c, "stock").cells[0]).toMatchObject({ text: "Not stated", stated: false, was: "In stock" });
  });
  it("knows a reading with nothing new", () => {
    const p = page("a", { price: "€499" });
    expect(sameReading(p, takeReading(p, reading({ price: "€499" }), 9999))).toBe(true);
    expect(sameReading(p, takeReading(p, reading({ price: "€498" }), 9999))).toBe(false);
  });
});

describe("the person's own shape", () => {
  const c = made(page("a", { price: "€1", weight: "1 kg", colour: "Red" }), page("b", { price: "€2", weight: "2 kg", colour: "Blue" })), keys = (x: Comparison) => sheetOf(x).main.map((r) => r.key);
  it("moves a row up, down and to the top, and holds what was put in order", () => {
    expect(keys(c)).toEqual(["price", "weight", "colour"]);
    const top = moveRow(c, keys(c), "colour", 0);
    expect(keys(top)).toEqual(["colour", "price", "weight"]);
    expect(keys(moveRow(top, keys(top), "price", 2))).toEqual(["colour", "weight", "price"]);
    expect(moveRow(c, keys(c), "price", 0)).toBe(c);
    expect(moveRow(c, keys(c), "price", -5)).toBe(c);
  });
  it("brings a folded row up", () => {
    const f = made(page("a", { price: "€1", w: "x" }), page("b", { price: "€2", w: "x" }));
    expect(sheetOf(f).same.map((r) => r.key)).toEqual(["w"]);
    expect(keys(moveRow(f, keys(f), "w", 0))).toEqual(["w", "price"]);
  });
  it("removes a row and brings it back, and removes a page with the notes on it", () => {
    const h = hideRow(c, "weight");
    expect(keys(h)).toEqual(["price", "colour"]); expect(sheetOf(h).hidden).toBe(1); expect(keys(showRows(h))).toEqual(keys(c));
    const own = setOwnCell(addOwnRow(c, "r1", "Noise"), "r1", "a", { note: "quiet" });
    expect(withoutPage(own, "a").own[0]?.cells).toEqual({});
  });
  it("adds a row of the person's own, on top and marked as theirs", () => {
    const own = setOwnCell(setOwnCell(addOwnRow(c, "r1", "  Noise "), "r1", "a", { note: "quiet" }), "r1", "b", { find: { path: "#db" }, text: "40 dB" });
    expect(sheetOf(own).main[0]).toMatchObject({ key: "own:r1", label: "Noise", own: { id: "r1" }, cells: [{ text: "quiet", stated: true }, { text: "40 dB", stated: true }] });
    expect(marks(row(own, "own:r1"))).toEqual([undefined, undefined]);
    expect(row(takePicked(own, "b", { r1: "45 dB" }), "own:r1").cells[1]).toMatchObject({ text: "45 dB", was: "40 dB" });
    expect(takePicked(own, "b", {})).toBe(own);
    expect(hideRow(own, "own:r1").own).toEqual([]);
  });
  it("holds at most six pages, each address once", () => {
    const many = withPages(c, Array.from({ length: 9 }, (_, i) => blank(`p${i}`)));
    expect(many.pages).toHaveLength(MAX_PAGES);
    expect(withPages(c, [blank("z", "https://a.example/a#top")]).pages).toHaveLength(2);
  });
});

describe("which tabs to offer", () => {
  const t = (id: string, url: string, kind?: "product" | "stay") => ({ id, url, ...(kind ? { kind } : {}) });
  it("groups the same kind of thing, then the same site, and ticks the likely group", () => {
    const tabs = [t("a", "https://a.example/x", "product"), t("n", "https://news.example/"), t("b", "https://b.example/y", "product"), t("f1", "https://flats.example/flat/1201"), t("f2", "https://flats.example/flat/1388")];
    const g = alikeTabs(tabs);
    expect(g).toEqual([{ ids: ["a", "b"], sure: true, kind: "product" }, { ids: ["f1", "f2"], sure: true, host: "flats.example" }, { ids: ["n"], sure: false }]);
    expect(obviousPicks(g, "b")).toEqual(["a", "b"]);
    expect(obviousPicks(g, "f1")).toEqual(["f1", "f2"]);
    expect(obviousPicks(g, "n")).toEqual(["n"]);
    expect(obviousPicks(g)).toEqual([]); // two likely groups: not obvious
    expect(obviousPicks(alikeTabs(tabs.slice(0, 3)))).toEqual(["a", "b"]);
  });
  it("ticks nothing it can't hold", () => {
    const g = alikeTabs(Array.from({ length: 7 }, (_, i) => t(`${i}`, `https://s${i}.example/`, "stay")));
    expect(obviousPicks(g, "3")).toEqual(["3"]);
  });
});

describe("what is kept", () => {
  it("comes back as it was, without any place on a page", () => {
    const c = setOwnCell(addOwnRow(made(shop("shop-aero"), shop("shop-kestrel")), "r1", "Noise"), "r1", "shop-aero", { find: { path: "#x", mark: { tag: "p", attr: "data-testid", value: "db" } }, text: "40 dB" });
    const kept = JSON.parse(JSON.stringify({ v: 1, items: [c] }));
    expect(parseComparisons(kept).items[0]).toEqual(c);
    expect(JSON.stringify(c.pages)).not.toContain("nth-of-type");
  });
  it("drops what is damaged, and holds the rest to its limits", () => {
    const c = made(page("a", { price: "€1" }), page("b", {}));
    for (const bad of [null, 5, {}, { items: 5 }, { items: [null, 3, { id: "x" }, { ...c, pages: [] }, { ...c, id: "../x" }, { ...c, pages: [{ ...c.pages[0], url: "javascript:alert(1)" }] }] }]) expect(parseComparisons(bad).items).toEqual([]);
    const odd = parseComparisons({ items: [{ ...c, top: ["price", 5, "price"], own: [{ id: "r", name: "R", cells: { a: { find: { path: "a{}" } }, b: { note: "n".repeat(900) } } }], pages: [{ ...c.pages[0], facts: [{ key: "k", label: "L", text: "t", type: "nonsense" }, { key: "k", label: "L", text: "t".repeat(999), type: "text", n: "5" }], was: { k: 5 } }, c.pages[1]] }] }).items[0];
    expect(odd?.top).toEqual(["price"]);
    expect(odd?.own[0]?.cells.a).toBeUndefined();
    expect(odd?.own[0]?.cells.b?.note).toHaveLength(200);
    expect(odd?.pages[0]?.facts).toEqual([{ key: "k", label: "L", text: `${"t".repeat(159)}…`, type: "text" }]);
  });
  it("lets the ones used longest ago go first", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ ...made(page("a", {}), page("b", {})), id: `c${i}`, used: i }));
    const b = bounded({ v: 1, items: many });
    expect(b.items).toHaveLength(MAX_COMPARISONS); expect(b.items[0]?.id).toBe("c19");
    const fat = many.map((c) => ({ ...c, pages: [page("a", Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`k${i}`, "v".repeat(160) + i]))), page("b", { x: "y".repeat(5000) }), page("d", { x: "y".repeat(200_000) })] }));
    expect(JSON.stringify(bounded({ v: 1, items: fat }).items).length).toBeLessThanOrEqual(MAX_STORED);
  });
  it("changes only the one named", () => {
    const s = { v: 1 as const, items: [made(page("a", {}), page("b", {}))] };
    expect(editIn(s, "nope", () => null)).toBe(s); expect(editIn(s, "c", (x) => x)).toBe(s); expect(editIn(s, "c", () => null).items).toEqual([]);
  });
});

describe("taking it along", () => {
  const evil: ComparePage = { ...page("a", { price: "=HYPERLINK(\"https://evil.example\")", weight: "![x](https://evil.example/p.png) | 5 <img src=x>" }), name: "A | [B](https://evil.example)", url: "https://a.example/x_(1)?q=a|b" };
  const c = setOwnCell(addOwnRow(made(evil, page("b", { price: "-5 °C", weight: "1 kg" })), "r", "Mine"), "r", "b", { note: "ok" });
  it("writes a Markdown table with each page's link under its name, and nothing of a page can break out of it", () => {
    const lines = asMarkdown(c).split("\n");
    expect(lines[0]).toBe("|  | A \\| \\[B\\](https://evil.example) | b |");
    expect(lines[2]).toBe("| Page | [a.example](https://a.example/x_%281%29?q=a%7cb) | [b.example](https://b.example/a) |");
    expect(lines).toContain("| Mine (my note) |  | ok |");
    expect(lines.find((l) => l.startsWith("| weight"))).toBe("| weight | \\!\\[x\\](https://evil.example/p.png) \\| 5 \\<img src=x\\> | 1 kg |");
    for (const l of lines) expect(l.replace(/\\\|/g, "").split("|")).toHaveLength(5);
  });
  it("writes rows for a spreadsheet, and never a formula a page wrote", () => {
    const cells = asTabbed(c).split("\n").map((l) => l.split("\t"));
    expect(new Set(cells.map((r) => r.length))).toEqual(new Set([3]));
    expect(cells.find((r) => r[0] === "price")).toEqual(["price", "'=HYPERLINK(\"https://evil.example\")", "'-5 °C"]);
    expect(asTabbed(made(page("a", { t: "-5" }), page("b", { t: "-6" })))).toContain("t\t-5\t-6");
  });
});

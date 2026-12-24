// From the page to its code (src/frompage/model.ts): which lines draw a part of a page, over small projects of several kinds.
import { describe, expect, it } from "vitest";
import { builtFiles, closingLine, cluesOf, findPart, keyOf, openingLine, type PagePart, parsePart, partName, ruleEnd, writtenClass } from "../src/frompage/model";
import { groupResults, type SearchResult } from "../src/search";

const URL_ = "http://localhost:5173/";
const part = (p: Record<string, unknown>): PagePart => { const r = parsePart({ v: 1, url: URL_, ...p }); if (!r) throw new Error("not a part"); return r; };
const over = (files: Record<string, string>) => {
  const asked: string[] = [];
  const search = async (q: string): Promise<SearchResult> => { asked.push(q); return { ...groupResults(Object.entries(files).map(([path, text]) => ({ path, text })), q, { caseSensitive: true }), source: "scan" }; };
  return { asked, deps: { files: async () => Object.keys(files), search } };
};
const first = async (files: Record<string, string>, p: Record<string, unknown>) => { const f = await findPart(part(p), over(files).deps); const d = f?.drawn[0]; return d && `${d.path}:${d.line}`; };

const HERO = `import words from "./words.json";

export function Hero() {
  return (
    <section className="hero">
      <h1 className="hero-title">{words["hero.title"]}</h1>
      <button
        type="button"
        className="hero-cta"
      >
        Start with a bag
      </button>
    </section>
  );
}
`;
const SHOP = {
  "src/Hero.jsx": HERO,
  "src/Hero.test.jsx": `it("shows", () => { screen.getByText("Start with a bag"); });\n`,
  "src/site.css": `.hero { padding: 4px; }\n.hero-title { font-size: 44px; }\n.hero-cta,\n.other {\n  color: red;\n}\n@media (max-width: 1px) {\n  .hero-cta { color: blue; }\n}\n`,
  "src/words.json": `{\n  "hero.title": "Coffee worth getting up for"\n}\n`,
  "dist/assets/index.js": `"Start with a bag";"hero-cta"`,
  "README.md": "Press Start with a bag.\n",
};

describe("finding a part", () => {
  it("goes to the line a build names, before anything is searched, and still finds its style and words", async () => {
    const o = over(SHOP), known: unknown[] = [];
    const found = await findPart(part({ tag: "button", classes: ["hero-cta"], text: "Start with a bag", file: { path: "/src/Hero.jsx", line: 7, column: 7 } }), o.deps, (at) => { known.push(at, o.asked.length); });
    expect(known).toEqual([{ path: "src/Hero.jsx", line: 7, column: 7, text: "" }, 0]);
    expect(found?.sure).toBe(true);
    expect(found?.drawn.map((d) => `${d.path}:${d.line}`)).toEqual(["src/Hero.jsx:7"]);
    expect(found?.styled.map((s) => `${s.path}:${s.line}`)).toEqual(["src/site.css:3", "src/site.css:8"]);
  });
  it("finds it by its names and words when the page says no file, and never in a build, a test or prose", async () => {
    const found = await findPart(part({ tag: "button", classes: ["hero-cta"], text: "Start with a bag" }), over(SHOP).deps);
    expect(found?.sure).toBe(false);
    expect(found?.drawn[0]).toMatchObject({ path: "src/Hero.jsx" });
    expect(found?.drawn.some((d) => /dist|README/.test(d.path))).toBe(false);
  });
  it("follows words that stand in a list of texts to the line that names them", async () => {
    const files = { ...SHOP, "src/Hero.jsx": HERO.replace(' className="hero-title"', "") };
    const found = await findPart(part({ tag: "h1", text: "Coffee worth getting up for" }), over(files).deps);
    expect(found?.words.map((w) => `${w.path}:${w.line}`)).toEqual(["src/words.json:2"]);
    expect(found?.drawn.map((d) => `${d.path}:${d.line}`)).toEqual(["src/Hero.jsx:6"]);
  });
  it.each([
    ["a plain page", { "index.html": `<main>\n  <p class="address">Pier 4</p>\n  <button class="send">Tell me</button>\n</main>\n` }, { tag: "button", classes: ["send"], text: "Tell me" }, "index.html:3"],
    ["a template", { "app/views/orders/index.html.erb": `<table>\n  <% @orders.each do |o| %>\n    <tr class="order-row"><td><%= o.name %></td></tr>\n  <% end %>\n</table>\n`, "app/views/home.html.erb": "<p>Hello</p>\n" }, { tag: "td", text: "Two bags", up: [{ tag: "tr", classes: ["order-row"] }] }, "app/views/orders/index.html.erb:3"],
    ["a test id", { "a.tsx": `<Button testId="save" />\n`, "b.tsx": `<button data-testid="save-order">{t("save")}</button>\n` }, { tag: "button", attrs: { "data-testid": "save-order" }, text: "Speichern" }, "b.tsx:1"],
    ["Python", { "app.py": `def page():\n    return Div(H1("Open until six"), id="top")\n` }, { tag: "h1", text: "Open until six" }, "app.py:2"],
  ])("finds it in %s", async (_, files, p, at) => { expect(await first(files as unknown as Record<string, string>, p)).toBe(at); });
  it("prefers the place where more of its names stand together", async () => {
    const files = { "Footer.jsx": `<a href="/visit">Visit us</a>\n`, "Nav.jsx": `<nav>\n  <a\n    className="nav-link"\n    href="/visit"\n  >\n    Visit us\n  </a>\n</nav>\n` };
    expect(await first(files, { tag: "a", classes: ["nav-link"], text: "Visit us", attrs: { href: "/visit" } })).toMatch(/^Nav\.jsx/);
  });
  it("takes the project its words are in when two have a file of that name", async () => {
    const files = { "shop/src/App.jsx": `<b>Bags</b>\n`, "admin/src/App.jsx": `<b>Orders</b>\n` };
    const found = await findPart(part({ tag: "b", text: "Orders", file: { path: "/src/App.jsx", line: 1 } }), over(files).deps);
    expect(found?.sure).toBe(true);
    expect(found?.drawn[0]).toMatchObject({ path: "admin/src/App.jsx", line: 1 });
  });
  it("answers no place rather than a poor one, and stops when it is overtaken", async () => {
    expect((await findPart(part({ tag: "div", classes: ["flex", "p-4"] }), over(SHOP).deps))?.drawn).toEqual([]);
    expect(await findPart(part({ tag: "p", text: "Pier 4 it is" }), { files: async () => [], search: async () => null })).toBeNull();
  });
  it("does not say that what it stands in styles it", async () => {
    const found = await findPart(part({ tag: "p", text: "Two bags", up: [{ tag: "section", classes: ["hero"] }] }), over(SHOP).deps);
    expect(found?.styled).toEqual([]);
  });
});

describe("the file a build names", () => {
  it("is the one whose path ends with it", () => {
    expect(builtFiles("/home/me/shop/src/Hero.jsx", ["src/Hero.jsx", "src/Hero.css"])).toEqual(["src/Hero.jsx"]);
    expect(builtFiles("src/Hero.jsx", ["web/src/Hero.jsx", "web/src/ui/Hero.jsx"])).toEqual(["web/src/Hero.jsx"]);
    expect(builtFiles("admin/src/Hero.jsx", ["shop/src/Hero.jsx"])).toEqual([]);
    expect(builtFiles("/etc/passwd", ["src/a.ts"])).toEqual([]);
  });
});

describe("what is looked for", () => {
  it("leaves out names nobody wrote", () => {
    expect(["Hero_title__a8Fz2", "_card_1x2ab_12", "css-1x2y3z", "svelte-1tky8bj", "plan-card", "aB3dE9fG2h"].map(writtenClass)).toEqual(["title", "card", "", "", "plan-card", ""]);
    expect(cluesOf(part({ tag: "div", id: ":r1:", classes: ["flex", "md:p-4", "mt-2", "text-sm", "css-1x2y3z"] }))).toEqual([]);
    expect(cluesOf(part({ tag: "li", id: "item-42" }))).toEqual([]);
  });
  it("knows a framework's own names from a person's", () => {
    const own = (c: string) => cluesOf(part({ tag: "div", classes: [c] })).length === 1;
    for (const c of ["mt-4", "-ml-1", "text-sm", "bg-red-500", "md:flex", "w-[32px]", "grid-cols-3", "items-center", "rounded-t-lg", "text-muted-foreground", "space-y-2", "col-md-6", "border-b-2"]) expect(own(c), c).toBe(false);
    for (const c of ["order-row", "content-wrap", "top-bar", "text-block", "plan-card", "list-item", "grid-cards", "border-box"]) expect(own(c), c).toBe(true);
  });
  it("cuts long words at a word", () => {
    expect(cluesOf(part({ tag: "p", text: "Roasted on Tuesday and at your door by Friday, wherever you happen to be" }))[0]?.find).toBe("Roasted on Tuesday and at your door by Friday, wherever you");
  });
  it("refuses what is not a part", () => {
    for (const raw of [null, 1, {}, { tag: "b" }, { tag: "b", url: "javascript:1" }, { tag: "<b>", url: URL_ }]) expect(parsePart(raw)).toBeNull();
  });
});

describe("the lines of an element", () => {
  const lines = HERO.split("\n"), button = part({ tag: "button" });
  it("open at its tag and end at its closing one", () => {
    expect(openingLine(lines, 11, button)).toBe(7);
    expect(openingLine(lines, 9, button)).toBe(7);
    expect(closingLine(lines, 7)).toBe(12);
    expect(closingLine(lines, 6)).toBe(6);
    expect(closingLine(["<p>", "one", "two"], 1)).toBe(1);
  });
  it("do not reach past another element", () => { expect(openingLine(["<button>A</button>", "Words"], 2, button)).toBe(2); });
  it("of a style rule end at its brace", () => { expect(ruleEnd(SHOP["src/site.css"].split("\n"), 3)).toBe(6); });
});

it("says the part in words", () => {
  expect(partName(part({ tag: "button", text: "Start with a bag" }))).toEqual({ kind: "Button", name: "Start with a bag" });
  expect(partName(part({ tag: "div", classes: ["flex", "plan-card"] }))).toEqual({ kind: "Part", name: ".plan-card" });
  expect(keyOf(`  "hero.title": "Coffee",`)).toBe("hero.title");
});

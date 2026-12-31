import { describe, expect, it } from "vitest";
import { changeInFiles } from "./change";
import { changeWords, findWords } from "./words";

const swap = (path: string, text: string, was: string, now: string): string => {
  const spots = findWords(text, was, path), [spot] = spots;
  if (!spot || spots.length !== 1) throw new Error(`${spots.length} places`);
  return changeWords(text, spot, was, now, path);
};

describe("words of a page in its code", () => {
  it.each([
    ["between tags", "Hero.jsx", "<h1>Start with a bag</h1>", "Start with a bag", "Start with two bags", "<h1>Start with two bags</h1>"],
    ["over two lines, which stay two", "Hero.tsx", "<p>\n  Roasted on Tuesday, at your\n  door by Friday.\n</p>", "Roasted on Tuesday, at your door by Friday.", "Roasted on Monday, at your door by Friday.", "<p>\n  Roasted on Monday, at your\n  door by Friday.\n</p>"],
    ["beside something put in", "Cart.jsx", "<b>{n} bags in it</b>", "bags in it", "bags inside", "<b>{n} bags inside</b>"],
    ["a string", "plans.ts", `const plans = [{ name: "One bag", price: "$14" }];`, "$14", "$15", `const plans = [{ name: "One bag", price: "$15" }];`],
    ["a string with a quote in it", "a.js", `const a = 'It\\'s here';`, "It's here", "It's Ann's", `const a = 'It\\'s Ann\\'s';`],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the text of a file
    ["a template string", "a.ts", "const a = `Hello there`;", "Hello there", "Pay ${5} `now`", "const a = `Pay \\${5} \\`now\\``;"],
    ["JSON", "words.json", `{\n  "hero.title": "Coffee worth it"\n}`, "Coffee worth it", 'Coffee "worth" it', `{\n  "hero.title": "Coffee \\"worth\\" it"\n}`],
    ["a property of a component", "App.jsx", `<Button label="Save it" />`, "Save it", 'Save "it"', `<Button label="Save &quot;it&quot;" />`],
    ["a string inside a property", "a.vue", `<Tile :label="'Save it'" />`, "Save it", 'Save "it"', `<Tile :label="'Save &quot;it&quot;'" />`],
    ["a string of its own beside a property", "a.vue", `<Tile a="b" /><script>const c = 'Save it';</script>`, "Save it", 'Save "it"', `<Tile a="b" /><script>const c = 'Save "it"';</script>`],
    ["between tags in a template string", "a.ts", "el.innerHTML = `<b>Save it</b>`;", "Save it", "Save `it`", "el.innerHTML = `<b>Save &#96;it&#96;</b>`;"],
    ["between tags in a string", "a.js", `el.innerHTML = "<b>Save it</b>";`, "Save it", `Save "it", it's`, `el.innerHTML = "<b>Save &quot;it&quot;, it's</b>";`],
    ["between tags beside a string", "a.jsx", `<a href="x"><b>Save it</b></a>`, "Save it", 'Save "it"', `<a href="x"><b>Save "it"</b></a>`],
    ["and back again", "a.ts", "el.innerHTML = `<b>Save &#96;it&#96;</b>`;", "Save `it`", "Save it", "el.innerHTML = `<b>Save it</b>`;"],
    ["marks written as names", "a.html", "<p>Tea &amp; cake&nbsp;here</p>", "Tea & cake here", "Tea & cakes here", "<p>Tea &amp; cakes&nbsp;here</p>"],
    ["marks that would be code", "a.vue", "<p>Hi you</p>", "Hi you", "Hi {{you}} <b>", "<p>Hi &#123;&#123;you&#125;&#125; &lt;b&gt;</p>"],
    ["YAML without quotes", "en.yml", "hero:\n  title: Start here\n", "Start here", "Start: here", 'hero:\n  title: "Start: here"\n'],
    ["a properties file, which knows no quotes", "messages.properties", "hero.title = Start here\n", "Start here", "Start: here", "hero.title = Start: here\n"],
    ["a heading", "index.md", "# Good coffee\n\nGood coffee is good.\n", "Good coffee", "Better coffee", "# Better coffee\n\nGood coffee is good.\n"],
    ["letters of any language", "a.jsx", "<p>Größe wählen</p>", "Größe wählen", "Größe ändern", "<p>Größe ändern</p>"],
  ])("%s", (_, path, text, was, now, next) => { expect(swap(path, text, was, now)).toBe(next); });

  it("words put in or taken out keep the spaces right", () => {
    const text = "<p>One\n  two three</p>";
    expect(swap("a.jsx", text, "One two three", "One and two three")).toBe("<p>One and\n  two three</p>");
    expect(swap("a.jsx", text, "One two three", "So One two three")).toBe("<p>So One\n  two three</p>");
    expect(swap("a.jsx", text, "One two three", "One two three four")).toBe("<p>One\n  two three four</p>");
    expect(swap("a.jsx", text, "One two three", "two three")).toBe("<p>two three</p>");
    expect(swap("a.jsx", text, "One two three", "One two")).toBe("<p>One\n  two</p>");
    expect(swap("a.jsx", text, "One two three", "One three")).toBe("<p>One\n  three</p>");
  });

  it("only a whole piece counts, and only one that a page draws", () => {
    const none = (path: string, text: string, was = "Bag") => { expect(findWords(text, was, path)).toEqual([]); };
    none("a.jsx", "<p>Bag of beans</p>"); none("a.jsx", "<p>Baggage</p>"); none("a.jsx", "<Bag />"); none("a.ts", "const Bag = 1;");
    none("a.jsx", `<button aria-label="Bag" />`); none("a.html", `<img alt="Bag">`); none("a.ts", `const x = { "Bag": 1 };`); none("a.ts", "const f = () => Bag < 3;");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the text of a file
    none("a.ts", "const a = `Hello ${name}`;", "Hello Ann");
  });
});

describe("changing them in the files", () => {
  const HERO = `export function Hero() {\n  return (\n    <section>\n      <h1>\n        Start here\n      </h1>\n    </section>\n  );\n}\n`;
  function disk(files: Record<string, string>) {
    const searched: string[] = [];
    return { files, searched, search: async (q: string) => { searched.push(q); return Object.keys(files).filter((f) => files[f]?.includes(q)); }, read: async (p: string) => files[p] ?? "", write: async (p: string, c: string) => { files[p] = c; } };
  }

  it("the one place there is, and back again", async () => {
    const d = disk({ "src/Hero.jsx": HERO, "src/Hero.test.jsx": "expect('Start here')", "node_modules/a/b.js": "'Start here'" });
    expect(await changeInFiles({ was: "Start  here", now: "Begin here" }, d)).toEqual({ state: "changed", path: "src/Hero.jsx", line: 5 });
    expect(d.files["src/Hero.jsx"]).toBe(HERO.replace("Start", "Begin"));
    expect(await changeInFiles({ was: "Begin here", now: "Start here", file: "src/Hero.jsx", line: 5, exact: true }, d)).toMatchObject({ state: "changed" });
    expect(d.files["src/Hero.jsx"]).toBe(HERO);
  });

  it("of several, the one under the line the page named; and nothing when it is not sure", async () => {
    const two = `<h1>Start here</h1>\n<h2>\n  Start here\n</h2>\n`, d = disk({ "src/Hero.jsx": two, "src/Foot.jsx": HERO });
    expect(await changeInFiles({ was: "Start here", now: "Go" }, d)).toMatchObject({ state: "several", count: 3, places: [{ path: "src/Hero.jsx", line: 1 }, { path: "src/Hero.jsx", line: 3 }, { path: "src/Foot.jsx", line: 5 }] });
    expect(d.files["src/Hero.jsx"]).toBe(two);
    expect(await changeInFiles({ was: "Start here", now: "Go", file: "/home/me/shop/src/Hero.jsx", line: 2 }, d)).toEqual({ state: "changed", path: "src/Hero.jsx", line: 3 });
    expect(d.files["src/Hero.jsx"]).toBe("<h1>Start here</h1>\n<h2>\n  Go\n</h2>\n");
  });

  it("finds words the code breaks over a line, and says when no file has them", async () => {
    const d = disk({ "a.jsx": "<p>Good coffee,\n  on time</p>" });
    expect(await changeInFiles({ was: "Good coffee, on time", now: "Good coffee, on Monday" }, d)).toMatchObject({ state: "changed" });
    expect(d.searched).toEqual(["Good coffee, on time", "coffee"]); expect(d.files["a.jsx"]).toBe("<p>Good coffee,\n  on Monday</p>");
    expect(await changeInFiles({ was: "Ann's order", now: "Bo's order" }, d)).toEqual({ state: "none" });
    await expect(changeInFiles({ was: "", now: "x" }, d)).rejects.toThrow();
  });

  it("leaves a file alone that somebody wrote meanwhile", async () => {
    const d = disk({ "a.jsx": "<p>Good coffee</p>" }); let n = 0;
    await expect(changeInFiles({ was: "Good coffee", now: "Tea" }, { ...d, read: async (p) => (n++ ? "<p>other</p>" : d.read(p)) })).rejects.toMatchObject({ code: "conflict" });
    expect(d.files["a.jsx"]).toBe("<p>Good coffee</p>");
  });
});

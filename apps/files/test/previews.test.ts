import { expect, it } from "vitest";
import { type Block, linkTarget, parseInline, parsePage, plain, resolveFrom, slug, tickLine } from "../src/previews/markdown";
import { formatWord, makeQueue, pictureLine, pictureMime, scrollTo, splitName, svgSaysSize } from "../src/previews/pictures";

const kinds = (src: string) => parsePage(src).blocks.map((b) => b.t);

it("reads headings, lists, boxes, tables, quotes, rules and code, and makes an outline of the real headings only", () => {
  const src = "# Plan #\n\nWords\nmore\n\n- [x] done\n- [ ] open\n  - inner\n\n| A | B |\n|:-:|--:|\n| 1 | a \\| b |\n\n> # quoted\n\n```sh\n# comment\n```\n\nUnder\n---\n\n---\n    indented";
  const { blocks, outline } = parsePage(src);
  expect(blocks.map((b) => b.t)).toEqual(["heading", "para", "list", "table", "quote", "code", "heading", "rule", "code"]);
  expect(outline).toEqual([{ id: "plan", text: "Plan", level: 1, line: 0 }, { id: "under", text: "Under", level: 2, line: 19 }]);
  const list = blocks[2], table = blocks[3];
  if (list.t !== "list" || table.t !== "table") throw new Error("kinds");
  expect(list.items.map((i) => i.checked)).toEqual([true, false]);
  expect(list.items[1].children.map((b) => b.t)).toEqual(["para", "list"]);
  expect(table.align).toEqual(["center", "right"]);
  expect(table.rows[0].map(plain)).toEqual(["1", "a | b"]);
});

it("numbers headings with the same words, keeps settings at the top as they are, and hides comments", () => {
  expect(parsePage("## Notes\n\n## Notes\n\n## Notes").outline.map((e) => e.id)).toEqual(["notes", "notes-1", "notes-2"]);
  const front = parsePage("---\ntitle: Plan\ntags: a\n---\n\n# Hi");
  expect(front.blocks[0]).toEqual({ t: "code", lang: "", text: "title: Plan\ntags: a" });
  expect(front.outline).toEqual([{ id: "hi", text: "Hi", level: 1, line: 5 }]);
  expect(kinds("<!-- for editors\nonly -->\nWords")).toEqual(["para"]);
  expect(kinds("---\n\nWords")).toEqual(["rule", "para"]);
  expect(slug("What's next, again?")).toBe("whats-next-again");
});

it("follows only safe places and leaves raw HTML as text", () => {
  expect(linkTarget("https://example.com/a")).toEqual({ web: "https://example.com/a" });
  expect(linkTarget("mailto:team@example.com")).toEqual({ web: "mailto:team@example.com" });
  expect(linkTarget("#later")).toEqual({ heading: "later" });
  expect(linkTarget("docs/a%20b.md#top")).toEqual({ file: "docs/a b.md" });
  for (const bad of ["javascript:alert(1)", "JAVASCRIPT:x.md", "data:text/html,x.md", "file:///etc/a.txt", "/etc/a.txt", "\\\\server\\a.txt", "docs/", "vbscript:x.y", "#", ""]) expect(linkTarget(bad)).toBeNull();
  expect(parseInline("[x](javascript:alert(1))")).toEqual(["x"]);
  expect(parseInline("<img src=x onerror=alert(1)>")).toEqual(["<img src=x onerror=alert(1)>"]);
  expect(resolveFrom("docs/plan", "../a.md")).toBe("docs/a.md");
  expect(resolveFrom("docs", "../../a.md")).toBeNull();
});

it("reads marks, breaks, bare addresses and pictures", () => {
  expect(parseInline("**bold** and *it* and ~~old~~ `a*b*`")).toEqual([{ t: "strong", children: ["bold"] }, " and ", { t: "em", children: ["it"] }, " and ", { t: "del", children: ["old"] }, " ", { t: "code", text: "a*b*" }]);
  expect(parseInline("snake_case_name 2 * 3 * 4")).toEqual(["snake_case_name 2 * 3 * 4"]);
  expect(parsePage("one  \ntwo").blocks[0]).toEqual({ t: "para", children: ["one", { t: "br" }, "two"] });
  expect(parseInline("(see https://example.com/a_(b)).")).toEqual(["(see ", { t: "link", to: { web: "https://example.com/a_(b)" }, children: ["https://example.com/a_(b)"] }, ")."]);
  expect(parseInline("![Home](shots/home.png)")).toEqual([{ t: "image", path: "shots/home.png", alt: "Home" }]);
  expect(parseInline("![Home](https://example.com/h.png)")).toEqual([{ t: "link", to: { web: "https://example.com/h.png" }, children: ["Home"] }]);
  expect(parseInline("[![b](https://example.com/b.svg)](https://example.com)")).toMatchObject([{ t: "link", to: { web: "https://example.com" } }]);
});

it("stays quick on text made to be slow", () => {
  const at = performance.now();
  parsePage("*a ".repeat(60_000));
  parsePage(`[${"[a](b)".repeat(2_000)}`);
  parsePage(`# ${" ".repeat(200_000)}x`);
  parsePage(`${"> ".repeat(500)}deep`);
  parsePage("`".repeat(3000).split("").map((c, i) => c.repeat(1 + (i % 7))).join(" "));
  expect(performance.now() - at).toBeLessThan(4000);
});

it("says a picture's size plainly and shortens a name in the middle", () => {
  expect(pictureLine("a/b.jpg", "50.0 KB", { w: 2400, h: 1600 })).toBe("2,400 × 1,600 · JPEG · 50.0 KB");
  expect(pictureLine("logo.svg", "1.0 KB")).toBe("SVG · 1.0 KB");
  expect(formatWord("x.WEBP")).toBe("WebP");
  expect(pictureMime("a.SVG")).toBe("image/svg+xml");
  expect(pictureMime("a.txt")).toBeUndefined();
  expect(splitName("harbour-evening-from-the-pier.jpeg")).toEqual(["harbour-evening-from-the-p", "ier.jpeg"]);
  expect(splitName("short.png")).toEqual(["short.png", ""]);
  expect(svgSaysSize('<svg width="10" height="20px" viewBox="0 0 1 1">')).toBe(true);
  expect(svgSaysSize('<svg width="100%" height="100%">')).toBe(false);
  expect(svgSaysSize('<svg stroke-width="2" viewBox="0 0 1 1">')).toBe(false);
  expect([scrollTo(0.5, 1000, 400), scrollTo(0, 1000, 400), scrollTo(1, 1000, 400)]).toEqual([300, 0, 600]);
});

it("runs a few reads at a time, goes on after one fails, and forgets those taken back", async () => {
  const queue = makeQueue(2), ran: number[] = [], finish: (() => void)[] = [];
  const job = (n: number) => () => { ran.push(n); return new Promise<void>((ok, no) => { finish.push(n === 0 ? () => no(new Error("x")) : ok); }); };
  const back = [0, 1, 2, 3].map((n) => queue.add(job(n)));
  expect(ran).toEqual([0, 1]);
  back[2]();
  finish[0]();
  await new Promise((r) => setTimeout(r));
  expect(ran).toEqual([0, 1, 3]);
  expect(queue.waiting).toBe(0);
});

/** A list as its items' words, each with the lists inside it. */
const nested = (b: Block): unknown => b.t === "list" ? b.items.map((item) => item.children.map(nested)) : b.t === "para" ? plain(b.children) : b.t === "code" ? { code: b.text } : b.t;
it("nests a list that is indented with tabs as deep as one indented with spaces", () => {
  const want = [["a", [["b", [["c"]]], ["d"]]], ["e"]];
  expect(parsePage("- a\n    - b\n        - c\n    - d\n- e").blocks.map(nested)).toEqual([want]);
  expect(parsePage("- a\n\t- b\n\t\t- c\n\t- d\n- e").blocks.map(nested)).toEqual([want]);
  expect(parsePage("1. a\n\t- b\n\t\t- c\n\t- d\n2. e").blocks.map(nested)).toEqual([want]);
  expect(parsePage("-\ta\n\t-\tb\n\t\t-\tc\n\t-\td\n-\te").blocks.map(nested)).toEqual([want]);
  // A second paragraph belongs to its item, and code in an item keeps its own tabs.
  expect(parsePage("- a\n\n\tmore\n- b").blocks.map(nested)).toEqual([[["a", "more"], ["b"]]]);
  expect(parsePage("- a\n\t```\n\tif x:\n\t\tgo()\n\t```\n- b").blocks.map(nested)).toEqual([[["a", { code: "if x:\n\tgo()" }], ["b"]]]);
  expect(parsePage("\tif x:\n\t\tgo()").blocks.map(nested)).toEqual([{ code: "if x:\n\tgo()" }]);
  expect(tickLine("- [ ] a\n\t- [ ] b\n\t\t- [ ] c", 2, true)).toBe("- [ ] a\n\t- [ ] b\n\t\t- [x] c");
});

import { describe, expect, it } from "vitest";
import { listOf, plain, rulesFor, rulesOf, setDecl } from "./css";

const CSS = `/* .hero { color: blue; } */
.hero, .top > a:hover {
  color: #222; /* ink */
  background: url("a;b}.png") no-repeat;
}
@media (max-width: 600px) {
  .hero-cta { padding: 4px 8px }
}
.hero-cta { padding: 10px 20px; background: var(--rust); font-size: 1rem !important }
.empty {}
`;
const set = (css: string, selector: string, prop: string, value: string | null, media: string[] = [], sass = false) => {
  const [r, more] = rulesFor(rulesOf(css, sass), selector, media);
  if (!r || more) throw new Error("not one rule");
  return setDecl(css, r, prop, value);
};

describe("reading a style sheet", () => {
  it("finds rules, their conditions and declarations, and nothing in remarks or strings", () => {
    expect(rulesOf(CSS).map((r) => [r.selectors, r.at, r.line, r.decls.map((d) => `${d.prop}=${d.value}`)])).toEqual([
      [[".hero", ".top > a:hover"], [], 2, ["color=#222", 'background=url("a;b}.png") no-repeat']],
      [[".hero-cta"], ["@media (max-width: 600px)"], 7, ["padding=4px 8px"]],
      [[".hero-cta"], [], 9, ["padding=10px 20px", "background=var(--rust)", "font-size=1rem"]],
      [[".empty"], [], 10, []],
    ]);
  });
  it("reads nested rules as the browser gets them", () => {
    const s = `.card {\n  color: red; // ink\n  &:hover { color: blue; }\n  .name, .price { font-size: 12px; }\n  @media (max-width: 9px) { .name { color: green; } }\n  &-big { a: b }\n}`;
    expect(rulesOf(s, true).map((r) => [r.selectors.join(), r.at.join()])).toEqual([[".card", ""], [".card:hover", ""], [".card .name,.card .price", ""], [".card .name", "@media (max-width: 9px)"], [".card-big", ""]]);
  });
  it("knows a selector again after a build and a browser had it", () => {
    expect(plain(".top>a:hover")).toBe(plain(".top > a:hover"));
    expect(plain("._card_1x9ab_12 h2")).toBe(".card h2"); expect(plain(".Hero_title__aB3x_")).toBe(".title"); expect(plain(".block__element")).toBe(".block__element");
    expect(plain(".card[data-v-7ba5bd90]")).toBe(".card"); expect(plain('a[href="x"]:before')).toBe(plain("a[href=x]::before"));
    expect(listOf(":is(a, b) c, d")).toEqual([":is(a, b) c", "d"]);
  });
});

describe("changing one value", () => {
  it("where it is said, and only there", () => {
    expect(set(CSS, ".hero-cta", "padding", "12px 24px")).toBe(CSS.replace("10px 20px", "12px 24px"));
    expect(set(CSS, ".hero-cta", "padding", "6px", ["(max-width: 600px)"])).toBe(CSS.replace("4px 8px", "6px"));
    expect(set(CSS, ".hero-cta", "font-size", "2rem")).toBe(CSS.replace("1rem !important", "2rem !important"));
    expect(set(CSS, ".hero,.top>a:hover", "color", "red")).toBe(CSS.replace("#222", "red"));
  });
  it("in a shorthand that says nothing else, and beside one that does", () => {
    expect(set(CSS, ".hero-cta", "background-color", "#111")).toBe(CSS.replace("var(--rust)", "#111"));
    expect(set(CSS, ".hero, .top > a:hover", "background-color", "#111")).toBe(CSS.replace("no-repeat;\n", "no-repeat;\n  background-color: #111;\n"));
  });
  it("put in the way the rule is written", () => {
    expect(set(CSS, ".hero-cta", "border-radius", "8px", ["(max-width: 600px)"])).toBe(CSS.replace("4px 8px }", "4px 8px; border-radius: 8px }"));
    expect(set(CSS, ".empty", "color", "red")).toBe(CSS.replace(".empty {}", ".empty {\n  color: red;\n}"));
    expect(set("a {\n\tcolor: red /* x */\n}", "a", "gap", "2px")).toBe("a {\n\tcolor: red; /* x */\n\tgap: 2px;\n}");
    expect(set("a{color:red;}", "a", "gap", "2px")).toBe("a{color:red; gap: 2px;}");
  });
  it("taken out again", () => {
    const more = set(CSS, ".hero-cta", "border-radius", "8px"), two = set(CSS, ".hero, .top > a:hover", "gap", "2px");
    expect(set(more, ".hero-cta", "border-radius", null)).toBe(CSS.replace("!important }", "!important; }"));
    expect(set(two, ".hero, .top > a:hover", "gap", null)).toBe(CSS);
  });
  it("a value that begins with the property's own name goes whole", () => {
    expect(set("a {\n  color: color-mix(in srgb, red, blue);\n  gap: 2px;\n}", "a", "color", null)).toBe("a {\n  gap: 2px;\n}");
  });
  it("keeps Windows line breaks in a rule that was empty", () => {
    expect(set("b {\r\n}\r\n.empty {}\r\n", ".empty", "color", "red")).toBe("b {\r\n}\r\n.empty {\r\n  color: red;\r\n}\r\n");
    expect(set(".empty {\r\n}\r\n", ".empty", "color", "red")).toBe(".empty {\r\n  color: red;\r\n}\r\n");
  });
});

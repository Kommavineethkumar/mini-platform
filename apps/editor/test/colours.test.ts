// Colours in code: which words are colours, reading and writing them the way the file does, and the pair a contrast is read from.
import { expect, it } from "vitest";
import { formFor, fromHsv, habitsOf, hexOf, readColour, toHsv, writeColour } from "../src/colours/colour";
import { against, coloursIn } from "../src/colours/find";
import type { Lang } from "../src/langs/names";

const said = (text: string, lang: Lang) => coloursIn(text, lang).map((c) => c.text);
const again = (text: string, to = readColour(text)?.colour) => { const r = readColour(text); return r && to ? writeColour(to, r.form) : null; };

it("finds colours in a style sheet's values, and not in its selectors, comments, addresses and names", () => {
  expect(said("#add { color: #fff; background: url(#abc) red; }\na:hover #bad .red { border: 1px solid rgb(1 2 3 / 50%) }\n/* #123456 */\n.x { font-family: Tan; content: \"red\"; --brand: teal; margin: 0 }", "css"))
    .toEqual(["#fff", "red", "rgb(1 2 3 / 50%)", "teal"]);
  expect(said("$ink: #222;\n// #333\n.a {\n  &:hover { color: darken(#abcdef, 5%); }\n  .red-box { fill: var(--red) }\n  background: linear-gradient(\n    #fff,\n    hsl(200, 50%, 40%)\n  );\n}", "scss")).toEqual(["#222", "#abcdef", "#fff", "hsl(200, 50%, 40%)"]);
  expect(said("a\n  color: #fff\n  &:hover #abc\n    fill: navy", "sass")).toEqual(["#fff", "navy"]);
});

it("in a page only where a colour goes", () => {
  const page = `<a href="#add" id="fff">#123 red</a><p style="color: red; background:#eee">x</p><path fill="#abc" stroke='navy' d="M0"/>\n<style>\n#bad { color: tomato }\n</style>\n<script>go("#abc"); const c = "#ff8800";</script>`;
  expect(said(page, "html")).toEqual(["red", "#eee", "#abc", "navy", "tomato", "#ff8800"]);
});

it("in code only in strings that are a colour, not numbers, places and parts", () => {
  const js = `const a = "#1e90ff", b = ["#fff", '#000'], c = { color: "#123", hash: "#abc" };\nel.querySelector("#add"); note("fixes #123 and #456"); n("#123");\n// "#ffffff"\nconst s = \`border: 1px solid #ddd; color: rgba(0,0,0,.5)\`;\nrgb(1,2,3);`;
  expect(said(js, "typescript")).toEqual(["#1e90ff", "#fff", "#000", "#123", "#ddd", "rgba(0,0,0,.5)"]);
  expect(said(`{ "accent": "#8b7cf6", "issue": "#abc", "id": "123" }`, "json")).toEqual(["#8b7cf6"]);
  expect(said("color: #fff", "python")).toEqual([]);
});

it("writes a colour back exactly as it stood", () => {
  for (const c of ["#fff", "#FFF8", "#1e90ff", "#1E90FF80", "rgb(1, 2, 3)", "rgba(1,2,3,0.5)", "rgba(1, 2, 3, 1)", "rgb(1 2 3 / 50%)", "rgb(10% 20% 30%)", "hsl(210, 50%, 40%)", "hsl(210deg 50% 40% / 0.25)", "HSLA(12, 100%, 50%, 0.4)", "oklch(62.5% 0.15 250)", "oklch(0.7 0.1 150deg / 30%)"]) expect(again(c), c).toBe(c);
});

it("keeps the file's way of writing when the colour is another one", () => {
  const blue = { r: 0, g: 0.4, b: 1, a: 1 }, see = { ...blue, a: 0.5 };
  expect([again("#FFF", blue), again("#abcdef", blue), again("#abc", { ...blue, g: 0.5 }), again("#ABC", see)]).toEqual(["#06F", "#0066ff", "#0080ff", "#0066FF80"]);
  expect([again("rgb(1,2,3)", see), again("rgb(1 2 3)", see), again("rgb(1 2 3 / 10%)", see), again("rgba(1, 2, 3, 0.2)", blue)]).toEqual(["rgba(0,102,255,0.5)", "rgb(0 102 255 / 0.5)", "rgb(0 102 255 / 50%)", "rgba(0, 102, 255, 1)"]);
  expect(again("tomato", blue)).toBe("#0066ff");
});

it("turns one way of writing into another without another colour", () => {
  const css = habitsOf("a { color: #FFAA00; fill: rgb(1, 2, 3) }", true), plain = habitsOf("", true);
  expect(css).toEqual({ upper: true, commas: true });
  expect(habitsOf("", false).commas).toBe(true);
  for (const c of ["#1e90ff", "#8b7cf6", "#c0ffee", "#123456", "#ff000080"]) for (const kind of ["rgb", "hsl", "oklch"] as const) for (const h of [css, plain]) {
    const { colour, form } = readColour(c) ?? {}, text = colour && form ? writeColour(colour, formFor(kind, form, h)) : "", back = readColour(text);
    expect(back?.form.kind).toBe(kind);
    const near = back && colour ? Math.max(...(["r", "g", "b", "a"] as const).map((k) => Math.abs(back.colour[k] - colour[k]))) : 1;
    expect(near, `${c} as ${text}`).toBeLessThan(0.012);
  }
  expect(writeColour({ r: 1, g: 1, b: 1, a: 1 }, formFor("hex", { kind: "rgb" }, css))).toBe("#FFFFFF");
});

it("reads what CSS allows, and nothing that needs more than itself", () => {
  const hex = (t: string) => { const r = readColour(t); return r && hexOf(r.colour); };
  expect([hex("oklch(0.6279 0.2577 29.23)"), hex("hsl(0.5turn 100% 50%)"), hex("rgb(none 255 0)"), hex("RebeccaPurple"), hex("hsla(0, 0%, 0%, 0)")]).toEqual(["#ff0000", "#00ffff", "#00ff00", "#663399", "#00000000"]);
  for (const t of ["rgb(var(--x))", "rgb(1,2)", "#12345", "hsl(from red h s l)", "oklcha(1 1 1)", "reddish", "rgb(1 2 3 4)"]) expect(readColour(t), t).toBeNull();
});

it("a grey keeps the hue it had, and the field gives back the colour it was given", () => {
  expect(toHsv({ r: 0.5, g: 0.5, b: 0.5, a: 1 }, 210)).toEqual({ h: 210, s: 0, v: 0.5, a: 1 });
  for (const c of ["#1e90ff", "#ff0000", "#00ff7f", "#8b008b", "#fafad2"]) expect(hexOf(fromHsv(toHsv(readColour(c)?.colour ?? { r: 0, g: 0, b: 0, a: 1 })))).toBe(c);
});

it("finds what a colour is read on in its own rule", () => {
  const css = ".a { background: #000; .b { background: #fff } color: red; }\n.c { color: blue; background-color: var(--paper) }", at = (w: string) => ({ from: css.indexOf(w), to: css.indexOf(w) + w.length });
  expect(against(css, at("red"))).toMatchObject({ role: "text", prop: "background", colour: { r: 0 } });
  expect(against(css, at("#000"))).toMatchObject({ role: "ground", prop: "color", colour: { r: 1, g: 0 } });
  expect(against(css, at("#fff"))).toBeNull();
  expect(against(css, at("blue"))).toBeNull();
  expect(against(css, at("blue"), (n) => (n === "--paper" ? { r: 1, g: 1, b: 1, a: 1 } : undefined))).toMatchObject({ prop: "background-color" });
  const js = `const s = { color: "#fff", backgroundColor: "#222" };`;
  expect(against(js, { from: js.indexOf("#fff"), to: js.indexOf("#fff") + 4 })).toMatchObject({ prop: "backgroundColor" });
});

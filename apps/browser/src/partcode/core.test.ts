import { describe, expect, it } from "vitest";
import { onThisComputer } from "../core/onThisComputer";
import { builtFrom, readPart } from "./core";

const URL_ = "http://localhost:5173/pricing?token=abc#x";
const answer = (more: Record<string, unknown> = {}) => ({ tag: "button", id: "", classes: "hero-cta big", text: "Start  with\na bag", attrs: {}, up: [], parts: [], file: "", rect: { x: 10, y: 20, w: 100, h: 40 }, view: { w: 800, h: 600 }, ...more });

describe("a page on this computer", () => {
  it.each(["http://localhost:5173/", "https://localhost/", "http://shop.localhost:3000/", "http://127.0.0.1:8080/a", "http://[::1]:4000/", "http://0.0.0.0:8000/"])("%s is one", (u) => { expect(onThisComputer(u)).toBe(true); });
  it.each(["https://example.com/", "http://localhost.example.com/", "http://192.168.1.4:3000/", "http://127.0.0.1.example.com/", "file:///a/index.html", "mini://newtab", "", undefined])("%s is not", (u) => { expect(onThisComputer(u)).toBe(false); });
});

describe("what a build calls a file", () => {
  it.each([
    ["Hero.tsx", "/src/Hero.tsx", "/src/Hero.tsx"],
    ["../ui/Card.tsx", "/src/pages/Home.tsx", "/src/ui/Card.tsx"],
    ["/@fs/Users/me/app/src/Hero.tsx", "", "/Users/me/app/src/Hero.tsx"],
    ["webpack://shop/./src/Hero.jsx", "", "src/Hero.jsx"],
    ["webpack:///(app-pages-browser)/./app/page.tsx", "", "app/page.tsx"],
    ["turbopack:///[project]/app/page.tsx", "", "app/page.tsx"],
    ["file:///home/me/shop/src/Hero.jsx", "", "/home/me/shop/src/Hero.jsx"],
    ["file:///C:/shop/src/Hero.jsx", "", "C:/shop/src/Hero.jsx"],
    ["C:\\shop\\src\\Hero.jsx", "", "C:/shop/src/Hero.jsx"],
    ["http://localhost:5173/src/My%20Hero.jsx?t=12", "", "/src/My Hero.jsx"],
  ])("%s beside %s is %s", (file, base, path) => { expect(builtFrom(file, base)).toBe(path); });
});

describe("reading a part", () => {
  it("keeps the names and the words, on one line, and the page without its query", () => {
    expect(readPart(answer(), URL_)).toEqual({ v: 1, url: "http://localhost:5173/pricing", tag: "button", classes: ["hero-cta", "big"], text: "Start with a bag", rect: { x: 10, y: 20, w: 100, h: 40 }, view: { w: 800, h: 600 } });
  });
  it("takes the file and the line a build names, and never one of a package", () => {
    expect(readPart(answer({ file: "/home/me/shop/src/Hero.jsx:9:7" }), URL_)?.file).toEqual({ path: "/home/me/shop/src/Hero.jsx", line: 9, column: 7 });
    expect(readPart(answer({ file: "src/App.vue" }), URL_)?.file).toEqual({ path: "src/App.vue" });
    expect(readPart(answer({ mapped: { file: "Hero.jsx", base: "/src/Hero.jsx", line: 9, col: 7 } }), URL_)?.file).toEqual({ path: "/src/Hero.jsx", line: 9, column: 7 });
    expect(readPart(answer({ file: "/a/node_modules/kit/Button.js:4" }), URL_)?.file).toBeUndefined();
    expect(readPart(answer({ mapped: { file: "../node_modules/kit/b.js", base: "/src/a.js", line: 1, col: 1 } }), URL_)?.file).toBeUndefined();
  });
  it("answers nothing for a page from somewhere else, or an answer that is not one", () => {
    expect(readPart(answer(), "https://example.com/")).toBeNull();
    for (const raw of [null, 3, "x", [], {}, { tag: "<b>" }]) expect(readPart(raw, URL_)).toBeNull();
  });
  it("does not trust the page with sizes, control characters or secrets", () => {
    const p = readPart(answer({ text: `a\u202eb${"x".repeat(9000)}`, classes: Array.from({ length: 90 }, (_, i) => `c${i}`).join(" "), attrs: { href: "/a?token=1", src: "data:image/png;base64,AAAA", title: "api_key=1", value: "typed" }, up: Array(50).fill({ tag: "div", id: "x" }), rect: { x: Number.NaN }, parts: ["Hero", "not a name", 4] }), URL_);
    expect(p?.text).toHaveLength(160);
    expect(p?.text?.startsWith("ab")).toBe(true);
    expect(p?.classes).toHaveLength(16);
    expect(p?.attrs).toEqual({ href: "/a" });
    expect(p?.up).toHaveLength(4);
    expect(p?.parts).toEqual(["Hero"]);
    expect(p?.rect).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import { addressOf, errorsOf, placeInWords, plainWords, saidSince } from "./core";

const O = "http://localhost:5173";
const err = (text: string, more: { source?: string; line?: number; ts?: number; level?: string } = {}) => ({ seq: 1, level: "error", text, ts: 100, ...more });

describe("the words of an error", () => {
  it("leaves out what the log puts around them", () => {
    expect(plainWords("Uncaught TypeError: plans.mapp is not a function")).toBe("TypeError: plans.mapp is not a function");
    expect(plainWords("Uncaught Error: No beans")).toBe("No beans");
    expect(plainWords("Unhandled promise rejection: TypeError: Load failed")).toBe("TypeError: Load failed");
    expect(plainWords('Each child in a list should have a unique "key" prop.%s%s See https://react.dev/link\n    at li (<anonymous>)\n    at Plans (http://localhost:5173/src/Plans.jsx:3:1)')).toBe('Each child in a list should have a unique "key" prop. See https://react.dev/link');
    expect(plainWords("Uncaught TypeError: plans.mapp is not a function. (In 'plans.mapp((plan) => x)', 'plans.mapp' is undefined)")).toBe("TypeError: plans.mapp is not a function");
    expect(plainWords("Error: Boom\nload@http://localhost:5173/src/a.js:3:9\n@http://localhost:5173/src/a.js:9:1")).toBe("Boom");
  });
  it("covers what looks like a secret", () => {
    expect(plainWords("Uncaught Error: bad token=ghp_abcdefghijklmnopqrstuvwxyz0123456789")).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });
  it("finds the place a build names in them", () => {
    expect(placeInWords("/w/shop/src/App.tsx: Unexpected token (12:5)")).toEqual({ path: "/w/shop/src/App.tsx", line: 12, column: 5 });
    expect(placeInWords("ERROR in ./src/App.js:7:3")).toEqual({ path: "./src/App.js", line: 7, column: 3 });
    expect(placeInWords("/w/shop/app/(home)/[id]/page.tsx:4")).toEqual({ path: "/w/shop/app/(home)/[id]/page.tsx", line: 4 });
    for (const none of ["TypeError: x is undefined", "at http://localhost:5173/src/App.tsx:3:1", "/w/node_modules/react/index.js:3:1", "It took 12:30"]) expect(placeInWords(none), none).toBeNull();
  });
});

describe("what a page said", () => {
  it("only since it last loaded or took in new code, and each thing once", () => {
    const at = { source: `${O}/src/Plans.jsx?t=1`, line: 9 };
    expect(saidSince([err("Uncaught Error: old", { ts: 40 }), err("Uncaught Error: new", at), err("Uncaught Error: new", at), err("fine", { level: "warning" })], 50, null, O))
      .toEqual([{ words: "new", from: { url: at.source, line: 9 }, times: 2 }]);
  });
  it("does not point into a library, another site or a bare page", () => {
    for (const source of [`${O}/node_modules/.vite/deps/react-dom.js`, "https://cdn.example.com/a.js", "chrome-extension://x/a.js"]) expect(saidSince([err("x failed", { source, line: 3 })], 0, null, O)[0]?.from).toBeUndefined();
    expect(saidSince([err("x failed", { source: `${O}/`, line: 0 })], 0, null, O)[0]?.from).toBeUndefined();
  });
  it("puts what the build shows over the page first, and does not repeat it", () => {
    const said = saidSince([err("[vite] Internal Server Error\n/w/src/App.jsx: Unexpected token (12:5)"), err("[vite] Failed to reload /src/App.jsx."), err("Uncaught Error: other")], 0, { words: "/w/src/App.jsx: Unexpected token (12:5)\n\n  10 |", place: "/w/src/App.jsx:12:5" }, O);
    expect(said).toEqual([{ words: "Unexpected token", path: "/w/src/App.jsx", line: 12, column: 5, times: 1 }, { words: "other", times: 1 }]);
  });
  it("reads the newer build's words, with a drawing of the place in them", () => {
    const words = "Transform failed with 1 error:\n\n[PARSE_ERROR] Expected corresponding JSX closing tag for 'h2'.\n    ╭─[ src/Plans.jsx:12:28 ]\n    │\n 12 │ <h2>";
    expect(saidSince([], 0, { words, place: "/w/shop/src/Plans.jsx" }, O)).toEqual([{ words: "Expected corresponding JSX closing tag for 'h2'.", path: "src/Plans.jsx", line: 12, column: 28, times: 1 }]);
  });
  it("names the file it was built from, and none when nobody says", () => {
    const said = [{ words: "a", times: 1, from: { url: `${O}/src/App.jsx`, line: 30 } }, { words: "b", times: 3, from: { url: `${O}/x.js`, line: 1 } }, { words: "c", times: 1, from: { url: `${O}/y.js`, line: 1 } }];
    expect(errorsOf(said, [{ file: "App.jsx", base: "/src/App.jsx", line: 12 }, null, { file: "/node_modules/lib/a.js", line: 2 }])).toEqual([{ words: "a", path: "/src/App.jsx", line: 12 }, { words: "b", times: 3 }, { words: "c" }]);
  });
  it("gives an address without what may be private in it", () => {
    expect(addressOf(`${O}/pricing?token=abc#x`)).toBe("localhost:5173/pricing");
    expect(addressOf(`${O}/`)).toBe("localhost:5173");
    expect(addressOf("nonsense")).toBe("");
  });
});

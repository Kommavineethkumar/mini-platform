import { describe, expect, it } from "vitest";
import { placesInText } from "@mini/kit/src/places";
import { noneWords, notes, placesHere, type Where } from "../src/pasted/here";

const FILES = ["index.ts", "src/cart.ts", "src/price.ts", "apps/web/src/main.ts", "apps/api/src/main.ts", "apps/api/src/Only.ts"];
const here = (text: string, where?: Where, files = FILES) => placesHere(placesInText(text), files, where);
const rows = (text: string, where?: Where, files?: string[]) => here(text, where, files).list.map((p) => `${p.file}:${p.line}`);

describe("which files a pasted text names", () => {
  it("lists places file by file, in the order the text names the files", () => {
    expect(rows("src/price.ts:9:1\nsrc/cart.ts:11:2\nsrc/price.ts:3:1")).toEqual(["src/price.ts:9", "src/price.ts:3", "src/cart.ts:11"]);
  });
  it("finds files of a log from another computer by the end of their path, and says so", () => {
    for (const text of ["/home/runner/work/shop/shop/src/cart.ts:11:9", "C:\\build\\src\\cart.ts(11,9): error TS1: x", "D:\\B\\SRC\\Cart.ts:11:1", "/x/other/src/cart.ts:11"]) {
      expect(rows(text)).toEqual(["src/cart.ts:11"]);
      expect(notes(here(text)).join()).toContain("matched by the end of their path");
    }
    expect(rows("webpack:///./src/cart.ts:11:9")).toEqual(["src/cart.ts:11"]);
    expect(notes(here("src/cart.ts:11"))).toEqual([]);
  });
  it("does not take a file elsewhere for one here by its name alone", () => {
    expect(rows("/ci/shop/src/cart.ts:1:1\n/ci/lib/index.ts:2:1\n/ci/shop/index.ts:3:1")).toEqual(["src/cart.ts:1", "index.ts:3"]);
    expect(rows("/ci/shop/index.ts:3:1")).toEqual(["index.ts:3"]);
    expect(rows("lib/price.ts:3")).toEqual([]);
    expect(notes(here("lib/price.ts:3"))).toEqual(["1 place names a file that is not in this folder."]);
  });
  it("in this folder's own full path nothing is guessed", () => {
    expect(rows("/home/pat/shop/src/cart.ts:1\n/home/pat/shop/gone/src/price.ts:2", { root: "/home/pat/shop/" })).toEqual(["src/cart.ts:1"]);
    expect(here("/home/pat/shop/src/cart.ts:1", { root: "/home/pat/shop/" }).elsewhere).toBe(false);
  });
  it("uses the folder it was printed in, and tells when a name could be several files", () => {
    expect(rows("src/main.ts:4", { folder: "apps/web" })).toEqual(["apps/web/src/main.ts:4"]);
    const h = here("src/main.ts:4");
    expect([h.list[0]?.file, h.others.get("apps/api/src/main.ts")]).toEqual(["apps/api/src/main.ts", 1]);
    expect(rows("ONLY.TS:4")).toEqual(["apps/api/src/Only.ts:4"]);
    expect(rows("Only.ts:4")).toEqual(["apps/api/src/Only.ts:4"]);
  });
  it("in a folder with several projects: the package it was printed in, else the same path in each, to choose from", () => {
    const files = ["web/package.json", "web/src/cart.ts", "web/test/a.test.ts", "api/package.json", "api/src/cart.ts", "docs/package.json"];
    expect(rows("src/cart.ts:4", { folder: "web/test" }, files)).toEqual(["web/src/cart.ts:4"]);
    expect(rows("cart.ts:4", { folder: "web" }, files)).toEqual(["web/src/cart.ts:4"]);
    const h = here("src/cart.ts:4", undefined, files);
    expect(h.list.map((p) => p.file)).toEqual(["api/src/cart.ts", "web/src/cart.ts"]);
    expect([h.others.size, notes(h)]).toEqual([0, ["More than one project here has a file with this path, so each is listed."]]);
    // One project with the same name twice: the nearest to the top, as ever.
    expect(rows("cart.ts:4", undefined, ["package.json", "src/cart.ts", "lib/x/cart.ts"])).toEqual(["src/cart.ts:4"]);
  });
  it("counts packages and says when nothing is here", () => {
    expect(notes(here("Error: x\n    at a (/w/src/cart.ts:1:1)\n    at b (/w/node_modules/z/i.js:1:1)"))[0]).toBe("1 more in packages.");
    expect(noneWords(here("nope.py:3"))).toBe("None of the files it names is in this folder.");
    expect(noneWords(here("hello\nthere"))).toBe("It names no file and line.");
  });
});

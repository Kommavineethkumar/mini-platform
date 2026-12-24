// `go test ./...` over a module with packages in folders, as Go printed it (fixtures/testruns/go-packages.txt, go in /w/shop): each
// failed test gets the file it is in, by go.mod, and only where one file fits.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { moduleName, placeGoTests, workUses } from "../src/goPackages";
import { findTests } from "../src/testResults";

const OUT = readFileSync(new URL("./fixtures/testruns/go-packages.txt", import.meta.url), "utf8").split("\n");
const MOD = "module example.com/shop // the shop\n\ngo 1.21\n";
const TESTS = ["/w/shop/cart/cart_test.go", "/w/shop/price/price_test.go", "/w/shop/top_test.go"];
const placed = async (files: Record<string, string>, cwd = "/w/shop", command = "go test ./...") => {
  const run = findTests(OUT, { command, cwd });
  await placeGoTests(run, { command, cwd }, { read: async (p) => files[p] ?? Promise.reject(new Error("no")), exists: async (p) => p in files });
  return run?.tests.map((t) => t.path);
};
const all = (...paths: string[]) => Object.fromEntries(paths.map((p) => [p, ""]));

describe("the file of a failed Go test", () => {
  it("comes from the package it printed and the module's name", async () => {
    expect(findTests(OUT, { command: "go test ./...", cwd: "/w/shop" })?.tests.map((t) => t.path)).toEqual([null, null, null]);
    expect((await placed({ "/w/shop/go.mod": MOD, ...all(...TESTS) }))?.sort()).toEqual(TESTS);
  });
  it("also from a folder further down, and after a cd", async () => {
    expect((await placed({ "/w/shop/go.mod": MOD, ...all(...TESTS) }, "/w", "cd shop && go test ./..."))?.sort()).toEqual(TESTS);
    expect((await placed({ "/w/shop/go.mod": MOD, ...all(...TESTS) }, "/w/shop/cart", "go test example.com/shop/..."))?.sort()).toEqual(TESTS);
  });
  it("from a go.work that uses the module, and never when two files fit", async () => {
    const work = { "/w/go.work": "go 1.21\n\nuse (\n\t./tools\n\t./shop // here\n)\n", "/w/shop/go.mod": MOD, "/w/tools/go.mod": "module example.com/tools\n", ...all(...TESTS) };
    expect((await placed(work, "/w"))?.sort()).toEqual(TESTS);
    const twice = await placed({ ...work, "/w/tools/go.mod": "module example.com/shop/cart\n", "/w/tools/cart_test.go": "" }, "/w");
    expect(twice).toContain(null); expect(twice?.filter(Boolean)).toHaveLength(2);
  });
  it("is left open without a go.mod, without the file, or when the folder may not be read", async () => {
    expect(await placed(all(...TESTS))).toEqual([null, null, null]);
    expect(await placed({ "/w/shop/go.mod": MOD })).toEqual([null, null, null]);
  });
  it("reads the two files as Go writes them", () => {
    expect(moduleName('// x\nmodule "example.com/a"\n')).toBe("example.com/a"); expect(moduleName("go 1.21\n")).toBeNull();
    expect(workUses("use ./a\nuse (\n  ./b\n)\n")).toEqual(["./a", "./b"]);
  });
});

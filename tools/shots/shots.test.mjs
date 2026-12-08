import { test } from "node:test";
import assert from "node:assert/strict";
import { matrix, PAGES } from "./lib.mjs";

test("quick matrix is light and dark, comfortable, classic", () => {
  assert.deepEqual(matrix("quick").map((v) => v.name), ["light-comfortable-classic", "dark-comfortable-classic"]);
});
test("full matrix is 2 x 2 x 2 with unique names", () => {
  const m = matrix("full");
  assert.equal(m.length, 8);
  assert.equal(new Set(m.map((v) => v.name)).size, 8);
});
test("every page has an id, a path and a fixed viewport", () => {
  for (const p of PAGES) assert.ok(p.id && p.path.startsWith("/lab/") && p.width > 0 && p.height > 0);
});

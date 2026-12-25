// Run with: node --test tools/sorted-lines.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { files, outOfOrder, sorted } from "./sorted-lines.mjs";

const list = (...lines) => ["before", "  // sorted:begin", ...lines, "  // sorted:end", "after"].join("\n");

test("the lines between the marks are in order, a shorter name first, and nothing else moves", () => {
  assert.equal(sorted(list('  tide: "b",', '  tidesnooze: "a",', '  bar: "c",', '  tide: "b",')), list('  bar: "c",', '  tide: "b",', '  tidesnooze: "a",'));
  assert.equal(sorted("z\na"), "z\na");
});

test("a mark without its other half is an error", () => {
  assert.throws(() => sorted("// sorted:begin\na"), /without sorted:end/);
  assert.throws(() => sorted("// sorted:end"), /without sorted:begin/);
});

test("every marked list is in order: node tools/sorted-lines.mjs --write", () => {
  assert.ok(files().includes("ui/shell/src/state/labWords.ts"));
  assert.deepEqual(outOfOrder(), []);
});

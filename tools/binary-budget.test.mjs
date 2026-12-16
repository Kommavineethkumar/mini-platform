import assert from "node:assert/strict";
import test from "node:test";
import { parseArgs, parseSize } from "./binary-budget.mjs";

test("parseSize reads plain bytes and decimal and binary units", () => {
  assert.equal(parseSize("26214400"), 26214400);
  assert.equal(parseSize("25MiB"), 25 * 1024 ** 2);
  assert.equal(parseSize("25 MB"), 25e6);
  assert.equal(parseSize("1.5GiB"), 1.5 * 1024 ** 3);
  assert.equal(parseSize("26,214,400"), 26214400);
});

test("parseSize rejects a unit that is only an inherited object key", () => {
  // These are properties of every object, not units: the size used to come back as NaN, and a NaN budget never fails.
  for (const unit of ["constructor", "toString", "valueOf", "hasOwnProperty"]) {
    assert.throws(() => parseSize(`25${unit}`), /cannot read/);
    assert.throws(() => parseArgs(["--budget", `25${unit}`]), /cannot read/);
  }
  assert.throws(() => parseSize("25xyz"), /cannot read/);
});

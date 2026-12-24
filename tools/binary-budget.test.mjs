import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zipSync } from "../sdk/js/node_modules/fflate/esm/index.mjs";
import { cutPackage, embeddedShare, parseArgs, parseSize } from "./binary-budget.mjs";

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

test("packages are measured by their pieces, and what two of them share counts once", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mini-budget-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const text = (n, seed) => Uint8Array.from({ length: n }, (_, i) => (i * seed + (i >> 3)) % 251);
  const pack = (files) => Buffer.from(zipSync(files, { mtime: new Date("2020-01-01T00:00:00Z"), level: 9 }));
  const a = pack({ "chunk.js": text(9000, 7), "a.js": text(3000, 11) }), b = pack({ "chunk.js": text(9000, 7), "b.js": text(3000, 13) }), c = pack({ "c.js": text(3000, 17) });
  for (const p of [a, b, c]) assert.ok(Buffer.concat(cutPackage(p)).equals(p));
  assert.deepEqual(cutPackage(Buffer.from("not a zip")), [Buffer.from("not a zip")]);

  const pieces = [...new Map([...cutPackage(a), ...cutPackage(b)].map((p) => [p.toString("latin1"), p])).values()];
  writeFileSync(join(dir, "mini"), Buffer.concat([Buffer.alloc(500, 1), ...pieces, Buffer.alloc(500, 2)]));
  const files = Object.entries({ "a.minipkg": a, "b.minipkg": b, "c.minipkg": c }).map(([name, bytes]) => { writeFileSync(join(dir, name), bytes); return { name, bytes: bytes.length }; });
  const share = embeddedShare(join(dir, "mini"), dir, { present: true, files });
  assert.deepEqual(share.names, ["a.minipkg", "b.minipkg"]);
  assert.equal(share.bytes, pieces.reduce((sum, p) => sum + p.length, 0));
  assert.ok(share.bytes < a.length + b.length);
});

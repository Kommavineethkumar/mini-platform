import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULTS } from "../../binary-budget.mjs";
import { TOLERANCE, checkBinaryClaim, readBinaryClaim, readSizeRecord } from "./size-claims.mjs";

const here = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const page = readFileSync(here("../public/index.html"), "utf8");
const record = readSizeRecord(here("../../.."));

const stat = (bytes, limit) => `<div class="stat"><p class="stat-v">${bytes}<small> bytes</small></p><p class="stat-k">Binary size</p><p class="stat-s">Limit ${limit} bytes</p></div>`;
const overStat = (bytes, limit, over) => `<div class="stat"><p class="stat-v">${bytes}<small> bytes</small></p><p class="stat-k">Binary size</p><p class="stat-s">Over the ${limit}-byte limit by ${over} bytes</p></div>`;
const rec = (bytes) => ({ binary: { bytes } });

test("the homepage's binary size agrees with the record and the budget", () => {
  assert.ok(readBinaryClaim(page), "the stat is readable");
  assert.deepEqual(checkBinaryClaim(page, record), []);
});

test("a limit that differs from the enforced budget is reported", () => {
  const problems = checkBinaryClaim(stat("1,000", "20,000,000"), rec(1000));
  assert.equal(problems.length, 1);
  assert.match(problems[0], new RegExp(DEFAULTS.budget.toLocaleString("en-US")));
});

test("a size that differs from the record, or sits over the limit, is reported", () => {
  assert.match(checkBinaryClaim(stat("1,000", "26,214,400"), rec(2000)).join("\n"), /performance record/);
  assert.match(checkBinaryClaim(stat("30,000,000", "26,214,400"), rec(30000000)).join("\n"), /over its own limit/);
});

test("a size over the limit is allowed only when the page says so and gets the difference right", () => {
  assert.deepEqual(readBinaryClaim(overStat("31,218,944", "26,214,400", "5,004,544")), { bytes: 31218944, limit: 26214400, over: 5004544 });
  assert.deepEqual(checkBinaryClaim(overStat("31,218,944", "26,214,400", "5,004,544"), rec(31218944)), []);
  assert.match(checkBinaryClaim(overStat("31,218,944", "26,214,400", "1"), rec(31218944)).join("\n"), /over the limit by 1 bytes but/);
  assert.match(checkBinaryClaim(overStat("1,000", "26,214,400", "5"), rec(1000)).join("\n"), /over the limit by 5 bytes but/);
});

test("the homepage states the size of the newest record, over the limit or not", () => {
  const claim = readBinaryClaim(page);
  assert.equal(claim.over === null, claim.bytes <= claim.limit);
});

test("a binary that has come back within the limit makes an over-budget page stale", () => {
  const html = overStat("31,218,944", "26,214,400", "5,004,544");
  assert.match(checkBinaryClaim(html, rec(31218944), 25000000).join("\n"), /within 26,214,400/);
});

test("a missing stat is a problem, not a pass", () => {
  assert.equal(checkBinaryClaim("<p>nothing</p>", record).length, 1);
});

test("a release binary far from the claim marks the page stale, one near it does not", () => {
  const claim = record.binary.bytes;
  assert.deepEqual(checkBinaryClaim(page, record, Math.round(claim * (1 + TOLERANCE / 2))), []);
  assert.match(checkBinaryClaim(page, record, Math.round(claim * 1.2)).join("\n"), /update the Numbers section/);
});

test("a release binary over the promised limit is reported", () => {
  assert.match(checkBinaryClaim(stat("26,000,000", "26,214,400"), rec(26000000), DEFAULTS.budget + 1).join("\n"), /over the 26,214,400-byte limit/);
});

test("the newest dated record is the one the page is checked against", () => {
  const root = mkdtempSync(join(tmpdir(), "size-record-"));
  for (const [day, bytes] of [["2026-01-01", 1], ["2026-12-05", 2], ["notes", 3]]) {
    mkdirSync(join(root, "docs", "performance", day), { recursive: true });
    writeFileSync(join(root, "docs", "performance", day, "size-budget.json"), JSON.stringify({ binary: { bytes } }));
  }
  assert.equal(readSizeRecord(root).binary.bytes, 2);
});

test("a record whose own limit differs from the page's limit is reported", () => {
  assert.match(checkBinaryClaim(stat("1,000", "26,214,400"), { binary: { bytes: 1000 }, budgetBytes: 1 }).join("\n"), /performance record it cites says 1$/);
});

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { handle, open } from "./app.ts";

const fresh = () => open(mkdtempSync(join(tmpdir(), "app-")));

test("added items are found again", () => {
  const db = fresh();
  assert.equal(handle(db, "POST", "/items", { name: "Tea" })[0], 200);
  assert.deepEqual((handle(db, "GET", "/items?q=te")[1] as { items: { name: string }[] }).items.map((i) => i.name), ["Tea"]);
});

test("a missing name is explained", () => {
  assert.deepEqual(handle(fresh(), "POST", "/items", {}), [400, { error: "Give the item a name." }]);
});

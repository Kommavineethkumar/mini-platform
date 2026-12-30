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

test("a list that is cut says how many there are", () => {
  const db = fresh();
  for (let n = 0; n < 205; n++) handle(db, "POST", "/items", { name: `Box ${n}` });
  const out = handle(db, "GET", "/items")[1] as { items: unknown[]; total: number };
  assert.deepEqual([out.items.length, out.total], [200, 205]);
});

test("a missing name is explained", () => {
  assert.deepEqual(handle(fresh(), "POST", "/items", {}), [400, { error: "Give the item a name." }]);
});

// Your own tests: what must not go wrong in this app. They run on the same tables, with no Mini and no screen.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Store } from "./db/engine.ts";
import { open } from "./db/schema.ts";

const nowhere: Store = { get: async () => ({}), put: async () => {}, swap: async () => true, list: async () => [], remove: async () => {} };

test("added items are found again", async () => {
  const db = await open(nowhere);
  db.write("Add", (t) => { t.items.insert({ name: "Green tea", note: "", changed: 1 }); t.items.insert({ name: "Coffee", note: "", changed: 2 }); });
  assert.deepEqual(db.tables.items.find({ words: "TEA" }).rows.map((i) => i.name), ["Green tea"]);
});

test("a missing name is explained", async () => {
  const db = await open(nowhere);
  assert.throws(() => db.write("Add", (t) => t.items.insert({ name: "", note: "", changed: 1 })), /Fill in the name/);
  assert.equal(db.tables.items.count, 0);
});

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scaffold } from "./create-app.mjs";

const make = (t, extra) => {
  const parent = mkdtempSync(join(tmpdir(), "mini-new-"));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  return scaffold({ name: "books", id: "dev.acme.books", title: "Books", publisherId: "acme", publisherName: "Acme", parent, ...extra });
};
const manifestOf = ({ target }) => JSON.parse(readFileSync(join(target, "manifest.json"), "utf8"));

test("--start list writes a whole app with every name filled in, and says what to change", (t) => {
  const r = make(t, { start: "list" });
  for (const f of ["src/items.ts", "src/store.ts", "src/main.tsx", "src/worker.ts", "test/worker.test.ts", "README.md"]) assert.ok(r.files.includes(f), f);
  for (const f of r.files) assert.doesNotMatch(readFileSync(join(r.target, f), "utf8"), /__[A-Z]/, f);
  const m = manifestOf(r);
  const worker = readFileSync(join(r.target, "src/worker.ts"), "utf8");
  for (const a of m.actions) assert.ok(worker.includes(`async "${a.id}"`), a.id);
  assert.deepEqual(m.launcher.commands.map((c) => c.id), ["search", "add"]);
  for (const c of m.launcher.commands) assert.ok(m.actions.some((a) => a.id === c.action), c.action);
});

test("a start brings its own widget once, and takes a surface it does not have", (t) => {
  const m = manifestOf(make(t, { start: "list", surfaces: ["widget", "status"] }));
  assert.equal(m.widgets.length, 1);
  assert.ok(m.actions.some((a) => a.id === "books.status.v1"));
  assert.ok(m.capabilities.some((c) => c.id === "notify"));
});

test("without --start the small app stays as it was", (t) => {
  const r = make(t, {});
  assert.deepEqual(manifestOf(r).actions.map((a) => a.id), ["books.greet.v1"]);
  assert.ok(!existsSync(join(r.target, ".gitignore")), "an app inside the repository uses the repository's");
});

test("an unknown start and a start of another kind are refused before anything is written", (t) => {
  const parent = mkdtempSync(join(tmpdir(), "mini-new-"));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  assert.throws(() => make(t, { start: "game" }), /unknown start "game": use list/);
  assert.throws(() => make(t, { kind: "service", start: "list", parent }), /--start only applies to an app/);
  assert.deepEqual(readdirSync(parent), []);
});

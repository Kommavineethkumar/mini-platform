// Run with: node --test tools/app-version.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { appVersion, builtInApps, changesOf, fold, raise, raised, withVersion } from "./app-version.mjs";
import { packAll } from "./pack-apps.mjs";

const manifest = { schema: "mini.app/v1", id: "dev.mini.shed", name: "Shed", version: "1.4.2", publisher: { id: "mini", name: "Mini" }, provides: [{ id: "shed.tools", version: "1.4.2" }] };
function repo(t) {
  const root = mkdtempSync(join(tmpdir(), "mini-version-")), dir = join(root, "apps/shed");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(dir, "dist"), { recursive: true });
  for (const at of [dir, join(dir, "dist")]) writeFileSync(join(at, "manifest.json"), JSON.stringify(manifest, null, 2));
  return { root, dir };
}
const parts = (v) => v.split(".").map(Number);
const above = (a, b) => { const [x, y] = [parts(a), parts(b)], i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i]; };

test("every change that is added gives a higher version, in any order", () => {
  assert.equal(raised("1.4.2", []), "1.4.2");
  assert.equal(raised("1.4.2", ["patch", "patch"]), "1.4.4");
  assert.equal(raised("1.4.2", ["patch", "minor", "minor"]), "1.6.1");
  assert.equal(raised("1.4.2", ["minor", "major"]), "2.1.0");
  const kinds = ["major", "minor", "patch"], all = [[]];
  for (let from = 0, n = 0; n < 4; n++) { const to = all.length; for (; from < to; from++) for (const k of kinds) all.push([...all[from], k]); }
  for (const had of all) for (const k of kinds) assert.ok(above(raised("1.4.2", [...had, k]), raised("1.4.2", had)), `${had} and ${k}`);
});

test("two branches that raise the same app merge without a clash, and it goes up for both", (t) => {
  const { root, dir } = repo(t);
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root, encoding: "utf8" });
  const commit = (branch, kind) => { git("checkout", "-q", "-b", branch, "main"); raise(dir, kind, "The same words"); git("add", "-A"); git("commit", "-qm", branch); };
  git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "start");
  commit("one", "minor"); commit("two", "minor"); commit("three", "patch");
  git("merge", "-q", "one", "two");
  assert.equal(appVersion(dir), "1.6.1");
});

test("a package carries the raised version, and only that changes in its manifest", (t) => {
  const { root, dir } = repo(t), pack = () => packAll({ appsDir: join(root, "apps"), outDir: join(root, "out"), quiet: true });
  const plain = pack();
  assert.deepEqual([plain.problems, plain.catalog[0].version], [[], "1.4.2"]);
  raise(dir, "minor", "Lend a tool");
  const { catalog } = pack();
  assert.equal(catalog[0].version, "1.5.0");
  assert.deepEqual(catalog[0].manifest, { ...manifest, version: "1.5.0" });
  assert.notEqual(catalog[0].sha256, plain.catalog[0].sha256);
});

test("folding keeps the version, and packs the same bytes", (t) => {
  const { root, dir } = repo(t), pack = () => packAll({ appsDir: join(root, "apps"), outDir: join(root, "out"), quiet: true }).catalog[0];
  raise(dir, "minor", "One"); raise(dir, "patch", "Two");
  const before = pack();
  assert.deepEqual(fold(root), [{ id: "dev.mini.shed", version: "1.5.1" }]);
  assert.ok(!existsSync(join(dir, "changes")));
  assert.equal(appVersion(dir), "1.5.1");
  cpSync(join(dir, "manifest.json"), join(dir, "dist/manifest.json"));
  assert.equal(pack().sha256, before.sha256);
  assert.deepEqual(fold(root), []);
});

test("a file that is not a change is named", (t) => {
  const { dir } = repo(t);
  assert.throws(() => raise(dir, "small", "Words"), /major, minor or patch/);
  assert.throws(() => raise(dir, "minor", " "), /what changed/);
  raise(dir, "minor", "Fine");
  writeFileSync(join(dir, "changes/notes.md"), "Some words\n");
  assert.throws(() => changesOf(dir), /notes\.md must be one line/);
});

test("only the app's own version is replaced", () => {
  const text = JSON.stringify(manifest, null, 2);
  assert.equal(withVersion(text, "2.0.0"), text.replace('"version": "1.4.2"', '"version": "2.0.0"'));
  assert.throws(() => withVersion('{"id":"x","provides":[{"version":"1.0.0"}],"version":"1.0.0"}', "2.0.0"), /must stand before/);
});

test("every built-in app has a version that can be raised and written", () => {
  for (const { dir, manifest: m } of builtInApps()) assert.equal(JSON.parse(withVersion(readFileSync(join(dir, "manifest.json"), "utf8"), raised(m.version, ["minor"]))).version, raised(m.version, ["minor"]), m.id);
});

test("the copy of the catalog that every branch changed is gone for good", () => {
  assert.ok(!readdirSync(new URL("../packages", import.meta.url)).includes("catalog.json"), "packages/catalog.json came back, most likely in a merge. Remove it: git rm -f packages/catalog.json (docs/dev/MERGING.md)");
});

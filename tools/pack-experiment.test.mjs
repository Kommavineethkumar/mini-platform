import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { packExperiment } from "./pack-experiment.mjs";

const { unzipSync } = createRequire(new URL("../sdk/js/package.json", import.meta.url))("fflate");

for (const source of ["agent-run-summary", "moving-day", "reader-quote"]) {
  test(`${source} packs independently, deterministically and without test data`, (t) => {
    const dir = mkdtempSync(join(tmpdir(), "pack-one-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const root = fileURLToPath(new URL(`../experiments/${source}/`, import.meta.url));
    const output = join(dir, "example.minipkg");
    const original = readFileSync(join(root, "manifest.json"), "utf8");
    const first = packExperiment(root, output);
    const zip = unzipSync(readFileSync(output));
    assert.equal(new TextDecoder().decode(zip["manifest.json"]), original);
    assert.ok(!Object.keys(zip).some((p) => p.startsWith("test/") || p.includes("node_modules")));
    assert.deepEqual(packExperiment(root, output), first);
    const next = packExperiment(root, output, "1.5.7");
    assert.notEqual(next.sha256, first.sha256);
    assert.equal(JSON.parse(new TextDecoder().decode(unzipSync(readFileSync(output))["manifest.json"])).version, "1.5.7");
    assert.equal(readFileSync(join(root, "manifest.json"), "utf8"), original);
    assert.throws(() => packExperiment(root, output, "01.5.7"), /release version/);
  });
}

test("independent packages cannot claim Mini's reserved publisher or package name", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pack-reserved-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [id, publisher] of [["dev.mini.widget", "com.example"], ["com.example.widget", " Dev.Mini "]]) {
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({ id, publisher: { id: publisher } }));
    assert.throws(() => packExperiment(dir, join(dir, "bad.minipkg")), /independent publisher/);
  }
});

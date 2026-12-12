// Opt-in extension of the signed Browser fixture. Run with the mini-host test executable and the exact unsigned Browser package.
// node tools/e2e/browser-release-draft.fixture.mjs /path/to/mini_host-test /path/to/dev.mini.browser.minipkg
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

assert(process.argv.length === 4, "Pass the targeted mini-host test executable and the exact Browser package.");
const [testBinary, browserPackage] = process.argv.slice(2).map(p => resolve(p));
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const req = createRequire(createRequire(join(root, "package.json")).resolve("vite"));
const scratch = mkdtempSync(join(tmpdir(), "mini-browser-release-draft-"));
const scope = { account: "fixture-account", author: "fixture-author", workspace: "fixture-account/fixture-workspace", projectId: "fixture-project", base: null };
const pages = [{ url: "https://example.org/one", note: "First private note" }, { url: "https://example.org/two", note: "Second private note" }];
const later = [{ ...pages[1], note: "Revised private note" }, pages[0]];
try {
  const source = await req("esbuild").build({
    entryPoints: [join(root, "apps/browser/src/packetDraftJournal.ts")],
    bundle: true, format: "esm", platform: "node", write: false, logLevel: "error",
  });
  const modulePath = join(scratch, "draft.mjs");
  writeFileSync(modulePath, source.outputFiles[0].text);
  const { makePacketDraft, replacePacketDraft, readPacketDraft, resolvePacketDraft } = await import(pathToFileURL(modulePath).href);
  const initial = await makePacketDraft(scope, "Private before the update", pages);
  const updated = await makePacketDraft(scope, "Private after the update", later);
  const map = new Map();
  const driver = {
    async get(key, workspace) { assert.equal(workspace, scope.workspace); return map.get(key); },
    async compareExchange(key, previous, value, workspace) {
      assert.equal(workspace, scope.workspace);
      assert.deepEqual(map.get(key), previous);
      map.set(key, value);
      return true;
    },
  };
  assert(await replacePacketDraft(driver, scope, undefined, initial));
  const [key] = map.keys();
  const input = join(scratch, "draft-input.json"), output = join(scratch, "draft-output.json");
  writeFileSync(input, JSON.stringify({ workspace: scope.workspace, key, initial, updated }));
  const cases = [
    "signed_browser_fixture_activates_and_rolls_back_without_losing_tab_data",
    "signed_browser_fixture_rolls_back_only_for_current_install_startup_failure",
  ];
  for (const test of cases) {
    const name = `apps::release_activation_fixture::${test}`;
    const result = spawnSync(testBinary, ["--exact", "--ignored", name], {
      cwd: scratch, timeout: 30000, encoding: "utf8",
      env: { PATH: "/usr/bin:/bin", HOME: scratch, MINI_HOME: scratch, TMPDIR: scratch, MINI_SHELL_ENV: "0",
        MINI_TEST_BROWSER_PACKAGE: browserPackage, MINI_TEST_BROWSER_DRAFT_INPUT: input, MINI_TEST_BROWSER_DRAFT_OUTPUT: output },
    });
    assert.equal(result.status, 0, `Targeted host fixture failed: ${test}\n${result.stderr ?? ""}${result.stdout ?? ""}`);
    assert(result.stdout.includes(`test ${name} ... ok`) && result.stdout.includes("1 passed; 0 failed"));
    const returned = JSON.parse(readFileSync(output, "utf8"));
    rmSync(output);
    assert.deepEqual(returned.beforeDigest, createHash("sha256").update(readFileSync(browserPackage)).digest("hex"));
    assert.notEqual(returned.afterDigest, returned.beforeDigest);
    assert.notEqual(returned.afterVersion, returned.beforeVersion);
    map.set(key, returned.draft);
    const restored = await readPacketDraft(driver, scope);
    assert.deepEqual(restored, updated);
    assert.deepEqual(await resolvePacketDraft(scope, restored, pages), later.map(page => ({
      page: pages.find(candidate => candidate.url === page.url), note: page.note,
    })));
    assert.equal(await readPacketDraft(driver, { ...scope, author: "different-fixture-author" }), undefined);
    console.log(JSON.stringify({ scenario: test, from: returned.beforeVersion, candidate: returned.afterVersion,
      restored: returned.beforeVersion, originalSHA256: returned.beforeDigest, candidateSHA256: returned.afterDigest,
      notesRecovered: true, portalConnected: false }));
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

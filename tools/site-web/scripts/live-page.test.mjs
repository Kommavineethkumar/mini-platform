import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// The whole homepage check (catalog versions, links, hero, clips, CSP, size and status copy) runs in `pnpm test:tools`,
// so CI fails when the real page drifts from the repo.
const check = fileURLToPath(new URL("./check.mjs", import.meta.url));

test("the real homepage passes the site check", () => {
  const run = spawnSync(process.execPath, [check], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("--binary without a path, or with a missing file, is a usage error and not a stack trace", () => {
  for (const args of [["--binary"], ["--binary", "/no/such/binary"]]) {
    const run = spawnSync(process.execPath, [check, ...args], { encoding: "utf8" });
    assert.equal(run.status, 2);
    assert.doesNotMatch(run.stderr, /\n\s+at /);
  }
});

test("a binary far from the stated size fails the check", () => {
  const run = spawnSync(process.execPath, [check, "--binary", check], { encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /release binary is/);
});
